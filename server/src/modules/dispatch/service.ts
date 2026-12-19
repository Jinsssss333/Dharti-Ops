import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { now } from '../../lib/clock.js'
import type { Tx } from '../../lib/db.js'
import { ApiError } from '../../lib/errors.js'
import { writeNotice } from '../intake/service.js'
import { lockCalendar } from './locks.js'
import { calendar, lockWave } from './repo.js'
import { plan } from './planner.js'
import type { RequestPlan, Proposal } from './schemas.js'

export function token(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex')
}

export async function previewWave(tx: Tx, input: RequestPlan) {
  const data = await calendar(tx)
  const result = plan(data, input, +now())
  const { booking_ids, minutes, earliest_at, override_actor, override_reason } = input
  const selected = new Set(booking_ids)
  const bookings = data.queue.filter((b) => selected.has(b.id))
  return {
    ...result,
    preview_token: token([
      booking_ids,
      minutes,
      earliest_at,
      override_actor,
      override_reason,
      bookings,
      result,
    ]),
  }
}

export async function confirmWave(
  tx: Tx,
  input: RequestPlan & { proposals: Proposal[]; preview_token: string },
) {
  await lockCalendar(tx)
  await lockWave(tx, input.booking_ids, input.proposals)
  const current = await previewWave(tx, input)
  if (
    current.preview_token !== input.preview_token ||
    !isDeepStrictEqual(current.proposals, input.proposals)
  ) {
    throw new ApiError(
      409,
      'SLOT_CONFLICT',
      current.waiting[0]?.reason ?? 'The proposed crew or time changed. Preview again.',
      {},
      current.proposals[0]?.start_at,
    )
  }
  const assignments = []
  for (const p of current.proposals) {
    const { rows } = await tx.query(
      `
      INSERT INTO assignments(booking_id,power_id,implement_id,operator_id,start_at,end_at,zone,travel_min,reason,state)
      SELECT b.id,$2,$3,$4,$5,$6,v.zone,$7,$8,'RESERVED'
      FROM bookings b JOIN fields f ON f.id=b.field_id JOIN villages v ON v.id=f.village_id
      WHERE b.id=$1 RETURNING id AS assignment_id,booking_id,start_at,end_at`,
      [
        p.booking_id,
        p.power_id,
        p.implement_id,
        p.operator_id,
        p.start_at,
        p.end_at,
        p.travel_min,
        p.allocation_reason,
      ],
    )
    const saved = rows[0]
    await tx.query(
      `UPDATE bookings SET status='CONFIRMED',
      override_actor=coalesce($2,override_actor),override_reason=coalesce($3,override_reason) WHERE id=$1`,
      [p.booking_id, input.override_actor, input.override_reason],
    )
    await writeNotice(tx, p.booking_id, 'CONFIRMED', 'confirmed:' + saved.assignment_id)
    assignments.push(saved)
  }
  const count = await tx.query(
    "SELECT count(*)::int AS remaining FROM bookings WHERE status IN ('QUEUED','PAUSED')",
  )
  return { assignments, remaining: count.rows[0].remaining }
}
