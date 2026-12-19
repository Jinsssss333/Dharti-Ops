import type { Tx } from '../../lib/db.js'

// Calendar writers must acquire this transaction lock before any crew row locks.
export async function lockCalendar(tx: Tx) {
  await tx.query('SELECT pg_advisory_xact_lock(42001)')
}

export async function lockCrew(tx: Tx, bookingId: number, assetIds: number[], operatorIds: number[]) {
  await tx.query('SELECT id FROM bookings WHERE id=$1 FOR UPDATE', [bookingId])
  await tx.query('SELECT id FROM assets WHERE id=ANY($1::int[]) ORDER BY id FOR UPDATE', [assetIds])
  await tx.query('SELECT id FROM operators WHERE id=ANY($1::int[]) ORDER BY id FOR UPDATE', [operatorIds])
}
