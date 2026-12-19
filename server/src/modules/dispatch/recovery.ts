import { now } from '../../lib/clock.js'
import type { Tx } from '../../lib/db.js'
import { ApiError } from '../../lib/errors.js'
import { writeNotice } from '../intake/service.js'
import { lockCalendar } from './locks.js'
import { calendar, lockWave, type Slot } from './repo.js'
import { plan } from './planner.js'
import type { Rain } from './schemas.js'
import { token } from './token.js'

function conflict(message: string): never {
  throw new ApiError(409, 'SLOT_CONFLICT', message)
}

async function release(tx: Tx, slot: Slot, repairId?: number, window?: Rain) {
  await tx.query("UPDATE assignments SET state='RELEASED',release_repair_id=$2 WHERE id=$1", [
    slot.id,
    repairId,
  ])
  const result = await tx.query(
    `
    UPDATE bookings SET status=CASE WHEN EXISTS (
      SELECT 1 FROM assignments a JOIN segments s ON s.assignment_id=a.id WHERE a.booking_id=$1
    ) THEN 'PAUSED' ELSE 'QUEUED' END,
      window_start_at=coalesce($2,window_start_at),window_end_at=coalesce($3,window_end_at)
    WHERE id=$1 AND status='CONFIRMED' RETURNING id,ticket,status,window_start_at,window_end_at`,
    [slot.booking_id, window?.window_start_at, window?.window_end_at],
  )
  if (!result.rowCount) conflict('The booking changed. Refresh the calendar.')
  await writeNotice(tx, slot.booking_id, 'DELAYED', 'delayed:' + slot.id)
  return result.rows[0]
}

export async function rain(tx: Tx, input: Rain) {
  if (Date.parse(input.window_end_at) <= Date.parse(input.window_start_at))
    throw new ApiError(422, 'INVALID_WINDOW', 'The new window must end after it starts.')
  await lockCalendar(tx)
  const values = [input.assignment_ids]
  const selected = await tx.query<Slot>('SELECT * FROM assignments WHERE id=ANY($1::int[])', values)
  await lockWave(
    tx,
    selected.rows.map((s) => s.booking_id),
    selected.rows,
  )
  const { rows } = await tx.query<Slot & { status: string; started: boolean }>(
    `
    SELECT a.*,b.status,b.window_start_at,b.window_end_at,b.ticket,
      EXISTS (SELECT 1 FROM segments WHERE assignment_id=a.id) AS started
    FROM assignments a
    JOIN bookings b ON b.id=a.booking_id WHERE a.id=ANY($1::int[]) ORDER BY a.id FOR UPDATE OF a`,
    values,
  )
  const clock = now()
  if (
    rows.length !== input.assignment_ids.length ||
    rows.some((s) => s.state !== 'RESERVED' || s.status !== 'CONFIRMED' || s.started)
  )
    conflict('Only unstarted reservations can be delayed.')
  // Keep bulk rain moves future-only. An individual missed or blocked start
  // can be recovered without cancelling its booking or losing prior work.
  if (rows.some((s) => s.start_at <= clock)) {
    if (rows.length !== 1) conflict('Review each elapsed reservation separately.')
    const slot = rows[0]
    if (slot.end_at > clock && !(await crewBusy(tx, slot, clock)))
      conflict('The reservation is still available to start.')
  }
  if (Date.parse(input.window_end_at) <= +clock)
    throw new ApiError(422, 'INVALID_WINDOW', 'The new window has expired.')
  const preview_token = token([rows, input.window_start_at, input.window_end_at])
  if (!input.preview_token)
    return {
      assignments: rows,
      window_start_at: input.window_start_at,
      window_end_at: input.window_end_at,
      preview_token,
    }
  if (input.preview_token !== preview_token) conflict('The rain plan changed. Preview again.')
  const items = []
  for (const slot of rows) items.push(await release(tx, slot, undefined, input))
  return { items }
}

// Mirror Start under the same calendar gate, including actual travel after work.
async function crewBusy(tx: Tx, slot: Slot, clock: Date) {
  const result = await tx.query(
    `SELECT 1 FROM assignments a
     LEFT JOIN segments s ON s.assignment_id=a.id
     LEFT JOIN travel t ON t.from_zone=a.zone AND t.to_zone=$4
     WHERE (a.power_id=$1 OR a.implement_id=$2 OR a.operator_id=$3)
       AND (a.state='ACTIVE' OR (a.state IN ('FINISHED','INTERRUPTED')
         AND s.ended_at + make_interval(mins => coalesce(t.minutes,45)) > $5))
     LIMIT 1`,
    [slot.power_id, slot.implement_id, slot.operator_id, slot.zone, clock],
  )
  return Boolean(result.rowCount)
}

export async function cancel(tx: Tx, id: number, reason: string) {
  await lockCalendar(tx)
  const crew = await tx.query<Slot>(
    "SELECT * FROM assignments WHERE booking_id=$1 AND state IN ('RESERVED','ACTIVE')",
    [id],
  )
  await lockWave(tx, [id], crew.rows)
  const booking = await tx.query('SELECT status FROM bookings WHERE id=$1', [id])
  if (!booking.rowCount) throw new ApiError(404, 'NOT_FOUND', 'Booking not found.')
  const work = await tx.query(
    'SELECT 1 FROM assignments a JOIN segments s ON s.assignment_id=a.id WHERE a.booking_id=$1',
    [id],
  )
  if (
    work.rowCount ||
    crew.rows.some((s) => s.state === 'ACTIVE') ||
    !['QUEUED', 'CONFIRMED', 'OFFERED'].includes(booking.rows[0].status)
  )
    conflict('Only unstarted bookings can be cancelled.')
  await tx.query("UPDATE assignments SET state='RELEASED' WHERE booking_id=$1 AND state='RESERVED'", [id])
  return (
    await tx.query(
      "UPDATE bookings SET status='CANCELLED',cancellation_reason=$2 WHERE id=$1 RETURNING id,status,cancellation_reason",
      [id, reason],
    )
  ).rows[0]
}

// Operations holds the gate and locks all affected bookings before recording the repair.
// Keep the segment, repair, booking transitions and notices in the caller's transaction.
export async function interruptCrew(tx: Tx, assignmentId: number, repairId: number): Promise<number[]> {
  await lockCalendar(tx)
  const repair = await tx.query(
    `
    SELECT r.asset_id,a.booking_id FROM repairs r JOIN assignments a ON a.id=r.assignment_id
    JOIN assets m ON m.id=r.asset_id JOIN bookings b ON b.id=a.booking_id
    WHERE r.id=$2 AND a.id=$1 AND r.state='OPEN' AND m.condition='BROKEN'
    AND m.id IN (a.power_id,a.implement_id) AND a.state='ACTIVE' AND b.status='ACTIVE'`,
    [assignmentId, repairId],
  )
  if (!repair.rowCount) conflict('Expected an open repair for this active crew and broken asset.')
  const { asset_id, booking_id } = repair.rows[0]
  const affected = await tx.query<Slot>(
    `SELECT * FROM assignments WHERE id=$1 OR
    (state='RESERVED' AND $2 IN (power_id,implement_id)) ORDER BY id`,
    [assignmentId, asset_id],
  )
  await lockWave(
    tx,
    affected.rows.map((s) => s.booking_id),
    affected.rows,
  )
  await tx.query('SELECT id FROM assignments WHERE id=ANY($1::int[]) ORDER BY id FOR UPDATE', [
    affected.rows.map((s) => s.id),
  ])
  await tx.query("UPDATE assignments SET state='INTERRUPTED' WHERE id=$1", [assignmentId])
  await tx.query("UPDATE bookings SET status='PAUSED' WHERE id=$1", [booking_id])
  const released = []
  for (const slot of affected.rows) {
    if (slot.id === assignmentId) continue
    await release(tx, slot, repairId)
    released.push(slot.booking_id)
  }
  return released
}

export async function recovery(tx: Tx, repairId?: number) {
  const repairs = await tx.query(
    `SELECT r.*,a.code FROM repairs r JOIN assets a ON a.id=r.asset_id
    WHERE CASE WHEN $1::int IS NULL THEN r.state='OPEN' ELSE r.id=$1 END ORDER BY r.id`,
    [repairId],
  )
  if (repairId && !repairs.rowCount) throw new ApiError(404, 'NOT_FOUND', 'Repair not found.')
  const affected = await tx.query(
    `
    SELECT a.release_repair_id AS repair_id,a.booking_id,b.ticket,b.status,a.start_at,a.end_at
    FROM assignments a JOIN bookings b ON b.id=a.booking_id
    WHERE a.release_repair_id=ANY($1::int[]) ORDER BY a.start_at,a.id`,
    [repairs.rows.map((r) => r.id)],
  )
  const paused = await tx.query(
    `
    SELECT b.id AS booking_id,b.ticket,b.window_start_at,b.window_end_at,
      greatest(0,b.agreed_acres-coalesce(sum(s.acres),0)) AS remaining_acres,
      ceil(extract(epoch FROM (last_job.end_at-last_job.start_at))/60)::int AS minutes
    FROM bookings b JOIN assignments a ON a.booking_id=b.id LEFT JOIN segments s ON s.assignment_id=a.id
    JOIN LATERAL (SELECT start_at,end_at FROM assignments WHERE booking_id=b.id AND state='INTERRUPTED'
      ORDER BY id DESC LIMIT 1) last_job ON true
    WHERE b.status='PAUSED' AND ($1::int IS NULL OR EXISTS (
      SELECT 1 FROM assignments x LEFT JOIN repairs r ON r.assignment_id=x.id
      WHERE x.booking_id=b.id AND (r.id=$1 OR x.release_repair_id=$1)))
    GROUP BY b.id,last_job.start_at,last_job.end_at ORDER BY b.requested_at,b.id`,
    [repairId],
  )
  const data = await calendar(tx)
  const clock = +now()
  const alternatives = paused.rows.map((job) => ({
    booking_id: job.booking_id,
    minutes: job.minutes,
    ...plan(
      data,
      {
        booking_ids: [job.booking_id],
        minutes: job.minutes,
        earliest_at: new Date(Math.max(+job.window_start_at, clock)).toISOString(),
      },
      clock,
    ),
  }))
  return { repairs: repairs.rows, paused: paused.rows, affected: affected.rows, alternatives }
}
