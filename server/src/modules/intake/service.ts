import { now } from '../../lib/clock.js'
import { pool, withTx } from '../../lib/db.js'
import type { Tx } from '../../lib/db.js'
import { ApiError } from '../../lib/errors.js'
import type { BookingInput } from './schemas.js'

type BookingRow = BookingInput['rows'][number]
type Booking = { id: number; ticket: string; status: string; rate_p: number | null }
type NoticeKind = 'RECEIVED' | 'CONFIRMED' | 'DELAYED'
type IntakeRequest = { id: number; source: string; state: string; created_at: Date }

const rates = { ROTAVATOR: 100000, DRILL: 90000, HARVEST: 200000, REAPER: null }
const slotFormat = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})

export async function writeNotice(tx: Tx, bookingId: number, kind: NoticeKind, eventKey: string): Promise<void> {
  const existing = await tx.query('SELECT 1 FROM outbox WHERE event_key = $1', [eventKey])
  if (existing.rowCount) return

  const result = await tx.query<{ ticket: string; status: string }>(
    'SELECT ticket, status FROM bookings WHERE id = $1', [bookingId],
  )
  const booking = result.rows[0]
  if (!booking) throw new ApiError(404, 'BOOKING_NOT_FOUND', 'Booking not found.')

  const { ticket, status } = booking
  let body: string
  switch (kind) {
    case 'RECEIVED':
      body = status === 'OFFERED'
        ? `Request ${ticket} received. We will follow up to agree on reaper service.`
        : `Request ${ticket} received. Your time is still pending.`
      break
    case 'DELAYED':
      body = `${ticket} delayed. We will confirm a new time.`
      break
    case 'CONFIRMED': {
      // Dispatch inserts the reservation before creating its confirmation notice.
      const slot = await tx.query<{ start_at: Date }>(
        `SELECT start_at FROM assignments WHERE booking_id = $1 AND state IN ('RESERVED','ACTIVE')`,
        [bookingId],
      )
      if (!slot.rows[0]) throw new ApiError(409, 'NO_RESERVATION', 'The booking has no confirmed slot.')
      body = `${ticket} confirmed for ${slotFormat.format(slot.rows[0].start_at)} IST.`
      break
    }
  }

  await tx.query(
    `INSERT INTO outbox (booking_id, kind, body, event_key, created_at)
     VALUES ($1, $2, $3, $4, $5) ON CONFLICT (event_key) DO NOTHING`,
    [bookingId, kind, body, eventKey, now()],
  )
}

export async function listOutbox(bookingId?: number) {
  const result = await pool.query(
    `SELECT kind, body, created_at FROM outbox
     WHERE ($1::integer IS NULL OR booking_id = $1) ORDER BY id`,
    [bookingId],
  )
  return result.rows
}

async function lockRequest(tx: Tx, requestId: number): Promise<IntakeRequest> {
  const { rows } = await tx.query<IntakeRequest>(
    'SELECT id, source, state, created_at FROM requests WHERE id = $1 FOR UPDATE', [requestId],
  )
  if (!rows[0]) throw new ApiError(404, 'REQUEST_NOT_FOUND', 'Request not found.')
  return rows[0]
}

function invalidRow(index: number, field: keyof BookingRow, message: string): never {
  throw new ApiError(422, 'INVALID_BOOKING_ROW', message, { [`rows.${index}.${field}`]: message })
}

async function addBookings(tx: Tx, request: IntakeRequest, rows: BookingRow[]): Promise<Booking[]> {
  const group = request.source === 'GROUP'
  if (!group && rows.length !== 1) {
    throw new ApiError(422, 'INVALID_BOOKING_COUNT', 'A regular request needs exactly one booking.')
  }

  const bookings: Booking[] = []
  const submitted = new Set<string>()
  for (const [index, row] of rows.entries()) {
    const { farmer_id, field_id, service, agreed_rate_p, window_start_at, window_end_at } = row
    if (Date.parse(window_end_at) <= Date.parse(window_start_at)) {
      invalidRow(index, 'window_end_at', 'The requested window must end after it starts.')
    }
    if (agreed_rate_p !== undefined && (!group || service === 'REAPER')) {
      invalidRow(index, 'agreed_rate_p', 'Only group bookings for enabled services may set an agreed rate.')
    }
    const key = `${field_id}:${service}`
    if (submitted.has(key)) invalidRow(index, 'field_id', 'This field and service appear twice in the request.')
    submitted.add(key)

    const field = await tx.query<{ acres: string; crop: string }>(
      'SELECT acres, crop FROM fields WHERE id = $1 AND farmer_id = $2', [field_id, farmer_id],
    )
    if (!field.rows[0]) invalidRow(index, 'field_id', 'Choose a saved field belonging to this farmer.')

    const rate = agreed_rate_p ?? rates[service]
    const unit = service === 'ROTAVATOR' ? 'HOUR' : 'ACRE'
    const status = service === 'REAPER' ? 'OFFERED' : 'QUEUED'

    const inserted = await tx.query<Booking>(
      `INSERT INTO bookings (
         request_id, farmer_id, field_id, service, requested_at, window_start_at, window_end_at,
         crop, rate_p, unit, agreed_acres, status, created_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
       RETURNING id, ticket, status, rate_p`,
      [request.id, farmer_id, field_id, service, request.created_at, window_start_at, window_end_at,
        field.rows[0].crop, rate, unit, field.rows[0].acres, status, now()],
    )
    const booking = inserted.rows[0]
    await writeNotice(tx, booking.id, 'RECEIVED', `booking:${booking.id}:received`)
    bookings.push(booking)
  }

  await tx.query('UPDATE requests SET state = $2, farmer_id = $3 WHERE id = $1',
    [request.id, 'LINKED', group ? null : rows[0].farmer_id])
  return bookings
}

export async function createBookings(requestId: number, input: BookingInput): Promise<Booking[]> {
  return withTx(async (tx) => {
    // Concurrent submissions must re-read the request after taking its row lock.
    const request = await lockRequest(tx, requestId)
    if (request.state !== 'OPEN') {
      throw new ApiError(409, 'REQUEST_NOT_OPEN', 'This request has already been linked or closed.')
    }
    return addBookings(tx, request, input.rows)
  })
}
