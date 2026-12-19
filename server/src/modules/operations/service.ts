import { actor } from '../../lib/db.js'
import type { PoolClient } from 'pg'
import { z } from 'zod'
import type { FieldDependencies } from '../field-api.js'
import { ApiError, decimal, id, note, required } from '../validation.js'
import { issueBooking } from '../finance/service.js'

export function requireAssigned(operatorId: number) {
  const current = actor.getStore()?.operator_id
  if (current && current !== operatorId) throw new ApiError(403,'OWN_JOBS','This assignment belongs to another operator.')
}

export async function checkPhoto(tx: PoolClient, photo: number) {
  const user = actor.getStore()
  const match = await tx.query('SELECT id FROM media WHERE id=$1 AND ($2::int IS NULL OR uploaded_by=$2)',
    [photo,user?.operator_id ? user.id : null])
  required(match.rows[0], 'Photo')
}

export const finishInput = z.strictObject({
  meter_end: decimal,
  supervisor_note: note.optional(),
  signature: z.string().max(64000).regex(/^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]+=*$/).optional(),
  stuck_min: z.int().nonnegative().max(2147483647),
  acres: decimal,
  photo_id: id,
  decision: z.enum(['ACCEPTED', 'DISPUTED']),
  variance_confirmed: z.boolean().default(false),
  note,
})

type Finish = z.infer<typeof finishInput>

async function lockJob(
  tx: PoolClient,
  deps: FieldDependencies,
  target: { assignmentId: number } | { segmentId: number },
) {
  await deps.lockCalendar(tx)
  const lookup =
    'assignmentId' in target
      ? await tx.query('SELECT * FROM assignments WHERE id=$1', [target.assignmentId])
      : await tx.query(
          'SELECT a.* FROM assignments a JOIN segments s ON s.assignment_id=a.id WHERE s.id=$1',
          [target.segmentId],
        )
  const assignment = required(lookup.rows[0], 'Assignment')
  requireAssigned(assignment.operator_id)
  const assets: number[] = [assignment.power_id]
  if (assignment.implement_id != null) assets.push(assignment.implement_id)
  assets.sort((a, b) => a - b)
  await deps.lockCrew(tx, assignment.booking_id, assets, [assignment.operator_id])
  const result = await tx.query(
    `
    SELECT a.*, b.status, b.service, b.unit, b.agreed_acres,
      p.meter, p.condition AS power_condition, m.condition AS implement_condition, o.available
    FROM assignments a JOIN bookings b ON b.id=a.booking_id
    JOIN assets p ON p.id=a.power_id LEFT JOIN assets m ON m.id=a.implement_id
    JOIN operators o ON o.id=a.operator_id WHERE a.id=$1 FOR UPDATE OF a`,
    [assignment.id],
  )
  return required(result.rows[0], 'Assignment')
}

export async function startJob(
  tx: PoolClient,
  assignmentId: number,
  meterStart: string,
  deps: FieldDependencies,
) {
  const job = await lockJob(tx, deps, { assignmentId })
  const existing = await tx.query(
    `SELECT id AS segment_id,started_at,meter_start=$2 AS identical
    FROM segments WHERE assignment_id=$1`,
    [assignmentId, meterStart],
  )
  const previous = existing.rows[0]
  if (previous) {
    if (!previous.identical)
      throw new ApiError(409, 'START_CHANGED', 'This job already has a different start meter.')
    return { replay: true, segment_id: previous.segment_id, started_at: previous.started_at }
  }
  const now = deps.now()
  if (
    job.state !== 'RESERVED' ||
    job.status !== 'CONFIRMED' ||
    !job.available ||
    job.power_condition !== 'READY' ||
    (job.implement_id && job.implement_condition !== 'READY') ||
    now < job.start_at ||
    now >= job.end_at
  ) {
    throw new ApiError(
      409,
      'NOT_READY',
      'Check the reservation time, machine and operator availability.',
    )
  }
  if (job.meter == null || Number(job.meter) !== Number(meterStart)) {
    throw new ApiError(409, 'METER_CHANGED', 'Use the latest reading recorded for this machine.')
  }
  const conflict = await tx.query(
    `
    SELECT 1 FROM assignments a LEFT JOIN segments s ON s.assignment_id=a.id
    LEFT JOIN travel t ON t.from_zone=a.zone AND t.to_zone=$5
    WHERE a.id<>$1 AND (a.power_id=$2 OR a.implement_id=$3 OR a.operator_id=$4)
    AND (a.state='ACTIVE' OR (a.state IN ('INTERRUPTED','FINISHED')
      AND s.ended_at + make_interval(mins => coalesce(t.minutes,45)) > $6))
    LIMIT 1`,
    [assignmentId, job.power_id, job.implement_id, job.operator_id, job.zone, now],
  )
  if (conflict.rowCount)
    throw new ApiError(409, 'CREW_BUSY', 'Wait for the previous job and travel to finish.')
  const result = await tx.query(
    `INSERT INTO segments(assignment_id,started_at,meter_start,wage_hour_p)
    SELECT $1,$2,$3,wage_hour_p FROM operators WHERE id=$4 RETURNING id AS segment_id, started_at`,
    [assignmentId, now, meterStart, job.operator_id],
  )
  await tx.query("UPDATE assignments SET state='ACTIVE' WHERE id=$1", [assignmentId])
  await tx.query("UPDATE bookings SET status='ACTIVE' WHERE id=$1", [job.booking_id])
  return { replay: false, ...result.rows[0] }
}

async function finalise(tx: PoolClient, bookingId: number, now: Date) {
  const pending = await tx.query(
    `SELECT 1 FROM segments s JOIN assignments a ON a.id=s.assignment_id
    WHERE a.booking_id=$1 AND s.decision<>'ACCEPTED'`,
    [bookingId],
  )
  if (pending.rowCount) {
    await tx.query("UPDATE bookings SET status='DISPUTED' WHERE id=$1", [bookingId])
    return
  }
  await tx.query("UPDATE bookings SET status='COMPLETED' WHERE id=$1", [bookingId])
  await issueBooking(tx, bookingId, now)
  await tx.query(
    `INSERT INTO bookings(ticket,request_id,farmer_id,field_id,service,requested_at,
      window_start_at,window_end_at,crop,unit,agreed_acres,status,parent_id)
    SELECT 'REAP-'||b.id,b.request_id,b.farmer_id,b.field_id,'REAPER',$2,
      b.window_start_at,b.window_end_at,b.crop,'ACRE',b.agreed_acres,'OFFERED',b.id
    FROM bookings b WHERE b.id=$1 AND b.service='HARVEST'
    ON CONFLICT(request_id,field_id,service) DO UPDATE
      SET parent_id=excluded.parent_id WHERE bookings.parent_id IS NULL`,
    [bookingId, now],
  )
}

async function outcome(tx: PoolClient, bookingId: number) {
  return (
    await tx.query(
      `SELECT b.id AS booking_id,b.status,i.id AS invoice_id
    FROM bookings b LEFT JOIN invoices i ON i.booking_id=b.id WHERE b.id=$1`,
      [bookingId],
    )
  ).rows[0]
}

export async function finishJob(
  tx: PoolClient,
  segmentId: number,
  input: Finish,
  deps: FieldDependencies,
) {
  const job = await lockJob(tx, deps, { segmentId })
  const result = await tx.query(
    `
    SELECT *, (meter_end=$2 AND stuck_min=$3 AND acres=$4 AND photo_id=$5
      AND CASE WHEN acceptance_note IS NULL THEN decision ELSE 'DISPUTED' END=$6
      AND (finish_variance_confirmed IS NULL OR finish_variance_confirmed=$7)
      AND note=$8 AND supervisor_note IS NOT DISTINCT FROM $9 AND signature IS NOT DISTINCT FROM $10) AS identical,
      ($2::numeric-meter_start)*60-$3::int AS minutes_left
    FROM segments WHERE id=$1 FOR UPDATE`,
    [
      segmentId,
      input.meter_end,
      input.stuck_min,
      input.acres,
      input.photo_id,
      input.decision,
      input.variance_confirmed,
      input.note,input.supervisor_note,input.signature,
    ],
  )
  const segment = result.rows[0]
  if (Number(input.meter_end)-Number(segment.meter_start)>18 && !input.supervisor_note)
    throw new ApiError(422,'LONG_SHIFT','A supervisor note is required for shifts longer than 18 meter hours.')
  if (segment.ended_at) {
    if (!segment.identical || job.state !== 'FINISHED')
      throw new ApiError(409, 'ALREADY_CLOSED', 'These readings are already finalized.')
    return outcome(tx, job.booking_id)
  }
  if (
    job.state !== 'ACTIVE' ||
    job.status !== 'ACTIVE' ||
    Number(job.meter) !== Number(segment.meter_start)
  ) {
    throw new ApiError(409, 'STALE_JOB', 'Refresh this job before finishing.')
  }
  if (
    Number(segment.minutes_left) < 0 ||
    (job.unit === 'HOUR' ? Number(segment.minutes_left) === 0 : Number(input.acres) === 0)
  ) {
    throw new ApiError(422, 'INVALID_WORK', 'Check the meter, excluded minutes and billable quantity.')
  }
  await checkPhoto(tx,input.photo_id)
  const now = deps.now()
  await tx.query(
    `UPDATE segments SET ended_at=$2, meter_end=$3, stuck_min=$4, acres=$5,
    photo_id=$6, decision=$7, variance_confirmed=$8, finish_variance_confirmed=$8,
    note=$9, acknowledged_at=$10, supervisor_note=$11, signature=$12 WHERE id=$1`,
    [
      segmentId,
      now,
      input.meter_end,
      input.stuck_min,
      input.acres,
      input.photo_id,
      input.decision,
      input.variance_confirmed,
      input.note,
      input.decision === 'ACCEPTED' ? now : null,input.supervisor_note,input.signature,
    ],
  )
  if (input.decision === 'ACCEPTED' && !input.variance_confirmed) await checkArea(tx, job.booking_id)
  await tx.query('UPDATE assets SET meter=$2 WHERE id=$1', [job.power_id, input.meter_end])
  await tx.query("UPDATE assignments SET state='FINISHED' WHERE id=$1", [job.id])
  await finalise(tx, job.booking_id, now)
  return outcome(tx, job.booking_id)
}

async function checkArea(tx: PoolClient, bookingId: number) {
  const variance = await tx.query(
    `SELECT b.id FROM bookings b
    JOIN assignments a ON a.booking_id=b.id JOIN segments s ON a.id=s.assignment_id
    WHERE b.id=$1 GROUP BY b.id HAVING sum(s.acres)<>b.agreed_acres`,
    [bookingId],
  )
  if (variance.rowCount)
    throw new ApiError(422, 'AREA_VARIANCE', 'Confirm the difference from the agreed field area.')
}

export async function acceptDispute(
  tx: PoolClient,
  segmentId: number,
  ack: string,
  confirmed: boolean,
  deps: FieldDependencies,
) {
  const job = await lockJob(tx, deps, { segmentId })
  const segment = (await tx.query('SELECT * FROM segments WHERE id=$1 FOR UPDATE', [segmentId])).rows[0]
  if (segment.decision !== 'DISPUTED') {
    if (segment.acceptance_note === ack)
      return { ...(await outcome(tx, job.booking_id)), decision: segment.decision }
    throw new ApiError(409, 'NO_DISPUTE', 'This segment is not awaiting review.')
  }
  if (job.state === 'FINISHED' && !confirmed && !segment.variance_confirmed)
    await checkArea(tx, job.booking_id)
  const now = deps.now()
  await tx.query(
    `UPDATE segments SET decision='ACCEPTED', acknowledged_at=$2,
    acceptance_note=$3,variance_confirmed=variance_confirmed OR $4 WHERE id=$1`,
    [segmentId, now, ack, confirmed],
  )
  if (job.status === 'DISPUTED') await finalise(tx, job.booking_id, now)
  return { ...(await outcome(tx, job.booking_id)), decision: 'ACCEPTED' }
}
