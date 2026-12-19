import type { Tx } from '../../lib/db.js'

export interface Booking {
  id: number
  ticket: string
  status: string
  service: string
  zone: string
  window_start_at: Date
  window_end_at: Date
}
interface Resource {
  id: number
  code: string
  home_zone: string
}
export interface Slot {
  id: number
  booking_id: number
  power_id: number
  implement_id: number | null
  operator_id: number
  state: string
  zone: string
  start_at: Date
  end_at: Date
}

export async function calendar(tx: Tx) {
  const queue = await tx.query<Booking>(`
    SELECT b.id,b.ticket,b.status,b.service,b.requested_at,b.window_start_at,b.window_end_at,
           b.agreed_acres,v.zone,f.label,farmer.name AS farmer
    FROM bookings b JOIN fields f ON f.id=b.field_id JOIN villages v ON v.id=f.village_id
    JOIN farmers farmer ON farmer.id=b.farmer_id
    WHERE b.status IN ('QUEUED','PAUSED') AND b.service <> 'REAPER'
      AND NOT EXISTS (SELECT 1 FROM assignments a WHERE a.booking_id=b.id AND a.state IN ('RESERVED','ACTIVE'))
    ORDER BY b.requested_at,b.id`)
  const assets = await tx.query<Resource & { kind: string; condition: string }>(`
    SELECT id,code,home_zone,kind,condition,meter,next_service FROM assets
    WHERE kind IN ('TRACTOR','DRILL','ROTAVATOR','COMBINE') ORDER BY code COLLATE "C"`)
  const operators = await tx.query<Resource & { available: boolean }>(`
    SELECT id,code,name,home_zone,available FROM operators ORDER BY code COLLATE "C"`)
  const slots = await tx.query<Slot>(`
    SELECT a.id,a.booking_id,a.power_id,a.implement_id,a.operator_id,a.state,a.zone,
           a.start_at,coalesce(s.ended_at,a.end_at) AS end_at,b.ticket,b.service,v.name AS village,v.id AS village_id
    FROM assignments a JOIN bookings b ON b.id=a.booking_id
    JOIN fields f ON f.id=b.field_id JOIN villages v ON v.id=f.village_id
    LEFT JOIN segments s ON s.assignment_id=a.id
    WHERE a.state <> 'RELEASED' ORDER BY a.start_at,a.id`)
  const travel = await tx.query<{ pair: string; minutes: number }>(
    "SELECT from_zone || ':' || to_zone AS pair, minutes FROM travel",
  )
  return {
    queue: queue.rows,
    assets: assets.rows,
    operators: operators.rows,
    slots: slots.rows,
    travel: new Map(travel.rows.map((row) => [row.pair, row.minutes])),
  }
}
export type Calendar = Awaited<ReturnType<typeof calendar>>

// Call after the calendar gate. Lock each category once for the entire wave.
export async function lockWave(
  tx: Tx,
  bookings: number[],
  crew: Pick<Slot, 'power_id' | 'implement_id' | 'operator_id'>[],
) {
  const assets = crew.flatMap((c) => (c.implement_id ? [c.power_id, c.implement_id] : [c.power_id]))
  await tx.query('SELECT id FROM bookings WHERE id=ANY($1::int[]) ORDER BY id FOR UPDATE', [bookings])
  await tx.query('SELECT id FROM assets WHERE id=ANY($1::int[]) ORDER BY id FOR UPDATE', [assets])
  await tx.query('SELECT id FROM operators WHERE id=ANY($1::int[]) ORDER BY id FOR UPDATE', [
    crew.map((c) => c.operator_id),
  ])
}
