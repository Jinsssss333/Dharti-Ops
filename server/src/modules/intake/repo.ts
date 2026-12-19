import type { z } from 'zod'
import { now } from '../../lib/clock.js'
import { pool, withTx, type Tx } from '../../lib/db.js'
import { ApiError } from '../../lib/errors.js'
import type { BookingInput, fieldInput, farmerInput, requestInput, villageInput, villageLocation } from './schemas.js'

export async function listVillages() {
  const result = await pool.query('SELECT id, name, zone, factor, district, latitude, longitude FROM villages ORDER BY name, id')
  return result.rows
}

export async function createVillage(input: z.infer<typeof villageInput>) {
  const result = await pool.query(
    `INSERT INTO villages (name, zone, factor, created_at, district, latitude, longitude)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (name) DO NOTHING RETURNING id, name, zone, factor, district, latitude, longitude`,
    [input.name, input.zone, input.factor, now(), input.district, input.latitude, input.longitude],
  )
  if (!result.rowCount) throw new ApiError(409, 'VILLAGE_EXISTS', 'A village with this name already exists.')
  return result.rows[0]
}

export async function setVillageLocation(id: number, input: z.infer<typeof villageLocation>) {
  const result = await pool.query(
    `UPDATE villages SET district=$2, latitude=$3, longitude=$4 WHERE id=$1
     RETURNING id, name, zone, factor, district, latitude, longitude`,
    [id, input.district, input.latitude, input.longitude],
  )
  if (!result.rowCount) throw new ApiError(404, 'VILLAGE_NOT_FOUND', 'Village not found.')
  return result.rows[0]
}

export async function listRequests(state?: string, requestId?: number) {
  const result = await pool.query(
    `SELECT r.id, r.source, r.phone, r.transcript, r.farmer_id, r.state, r.group_name, r.batch_key, r.created_at,
       COALESCE((
         SELECT jsonb_agg(jsonb_build_object(
           'id', b.id, 'ticket', b.ticket, 'status', b.status, 'service', b.service,
           'farmer_id', b.farmer_id, 'field_id', b.field_id, 'rate_p', b.rate_p, 'unit', b.unit,
           'window_start_at', b.window_start_at, 'window_end_at', b.window_end_at
         ) ORDER BY b.id)
         FROM bookings b WHERE b.request_id = r.id
       ), '[]'::jsonb) AS bookings
     FROM requests r
     WHERE ($1::text IS NULL OR r.state = $1) AND ($2::integer IS NULL OR r.id = $2)
     ORDER BY r.created_at, r.id`,
    [state, requestId],
  )
  return result.rows
}

export async function createRequest(input: z.infer<typeof requestInput>) {
  return withTx(async (tx) => {
    const values = [input.source, input.phone, input.transcript ?? null, input.group_name ?? null, input.batch_key ?? null]
    const added = await tx.query(
      `INSERT INTO requests (source, phone, transcript, group_name, batch_key, created_at)
       VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (batch_key) DO NOTHING RETURNING id, state`,
      [...values, now()],
    )
    if (added.rows[0]) return { request: added.rows[0], replay: false }

    const existing = await tx.query(
      `SELECT id, state FROM requests WHERE batch_key = $5 AND source = $1 AND phone = $2
       AND transcript IS NOT DISTINCT FROM $3 AND group_name IS NOT DISTINCT FROM $4`,
      values,
    )
    if (!existing.rows[0]) throw new ApiError(409, 'BATCH_KEY_CONFLICT', 'This batch key already belongs to a different request.')
    return { request: existing.rows[0], replay: true }
  })
}

export async function listFarmers(search: string) {
  // Keep the entered formatting for display, but match phone digits across punctuation.
  const digits = /^[+\d ()-]+$/.test(search) ? search.replace(/\D/g, '') : ''
  const result = await pool.query(
    `SELECT f.id, f.name, f.phone, f.village_id, v.name AS village_name,
       (SELECT coalesce(sum(b.due_p),0) FROM invoice_balances b JOIN invoices i USING(id)
        WHERE b.farmer_id=f.id AND i.khata) AS khata_p,
       COALESCE((
         SELECT jsonb_agg(to_jsonb(p) || jsonb_build_object(
           'input_qty', p.input_qty::text, 'applied_factor', p.applied_factor::text, 'acres', p.acres::text
         ) ORDER BY p.id)
         FROM fields p WHERE p.farmer_id = f.id
       ), '[]'::jsonb) AS fields
     FROM farmers f JOIN villages v ON v.id = f.village_id
     WHERE strpos(lower(f.name), lower($1)) > 0
        OR strpos(regexp_replace(f.phone, '[^0-9]', '', 'g'), $2) > 0
     ORDER BY f.name, f.id`,
    [search, digits || null],
  )
  return result.rows
}

export async function createFarmer(input: z.infer<typeof farmerInput>) {
  const result = await pool.query(
    `INSERT INTO farmers (name, phone, village_id, created_at)
     SELECT $1, $2, id, $4 FROM villages WHERE id = $3
     RETURNING id, name, phone, village_id`,
    [input.name, input.phone, input.village_id, now()],
  )
  if (!result.rows[0]) throw new ApiError(404, 'VILLAGE_NOT_FOUND', 'Village not found.')
  return result.rows[0]
}

export async function createField(input: z.infer<typeof fieldInput>) {
  return withTx(async (tx) => {
    const farmer = await tx.query('SELECT id FROM farmers WHERE id = $1', [input.farmer_id])
    if (!farmer.rowCount) throw new ApiError(404, 'FARMER_NOT_FOUND', 'Farmer not found.')

    const conversion = await tx.query<{ factor: string | null; acres: string | null }>(
      `SELECT factor, round($2::numeric * factor, 4) AS acres
       FROM (SELECT CASE WHEN $3 = 'ACRE' THEN 1 ELSE factor END AS factor FROM villages WHERE id = $1) v`,
      [input.village_id, input.input_qty, input.input_unit],
    )
    const measurement = conversion.rows[0]
    if (!measurement) throw new ApiError(404, 'VILLAGE_NOT_FOUND', 'Village not found.')
    if (measurement.factor === null || measurement.acres === null) {
      throw new ApiError(422, 'CONVERSION_UNAVAILABLE', 'Enter the field area directly in acres.', { input_unit: 'Use ACRE for this village.' })
    }
    if (Number(measurement.acres) <= 0 || Number(measurement.acres) >= 100000000) {
      throw new ApiError(422, 'AREA_OUT_OF_RANGE', 'The converted area is outside the supported range.')
    }

    const result = await tx.query(
      `INSERT INTO fields (farmer_id, village_id, label, input_qty, input_unit, applied_factor, acres, crop, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       RETURNING id, farmer_id, village_id, label, input_qty, input_unit, applied_factor, acres, crop`,
      [input.farmer_id, input.village_id, input.label, input.input_qty, input.input_unit, measurement.factor, measurement.acres, input.crop, now()],
    )
    return result.rows[0]
  })
}

type RequestRow = { id: number; source: string; state: string; created_at: Date }
type FieldRow = { id: number; farmer_id: number; acres: string; crop: string }
export type Booking = { id: number; ticket: string; status: string; rate_p: number | null }
export type NoticeKind = 'RECEIVED' | 'CONFIRMED' | 'DELAYED'

export type BookingDraft = Omit<BookingInput['rows'][number], 'agreed_rate_p'> & {
  request_id: number
  requested_at: Date
  crop: string
  agreed_acres: string
  unit: 'ACRE' | 'HOUR'
  rate_p: number | null
  status: 'OFFERED' | 'QUEUED'
}

export async function lockRequest(tx: Tx, requestId: number) {
  const { rows } = await tx.query<RequestRow>(
    'SELECT id, source, state, created_at FROM requests WHERE id = $1 FOR UPDATE', [requestId],
  )
  if (!rows[0]) throw new ApiError(404, 'REQUEST_NOT_FOUND', 'Request not found.')
  return rows[0]
}

export async function getBookingFields(tx: Tx, fieldIds: number[]) {
  const result = await tx.query<FieldRow>(
    'SELECT id, farmer_id, acres, crop FROM fields WHERE id = ANY($1::integer[]) ORDER BY id FOR SHARE',
    [fieldIds],
  )
  return new Map(result.rows.map((field) => [field.id, field]))
}

export async function insertBookings(tx: Tx, drafts: BookingDraft[]): Promise<Booking[]> {
  // Match each returned ticket to the submitted row, even when a group has multiple services.
  const ordered = drafts.map((draft, position) => ({ ...draft, position }))
  const result = await tx.query<Booking>(
    `WITH input AS (
       SELECT * FROM jsonb_to_recordset($1::jsonb) AS row_data(
         position integer, request_id integer, farmer_id integer, field_id integer, service text,
         requested_at timestamptz, window_start_at timestamptz, window_end_at timestamptz,
         crop text, rate_p integer, unit text, agreed_acres numeric, status text
       )
     ), saved AS (
       INSERT INTO bookings (
         request_id, farmer_id, field_id, service, requested_at, window_start_at, window_end_at,
         crop, rate_p, unit, agreed_acres, status, created_at
       )
       SELECT request_id, farmer_id, field_id, service, requested_at, window_start_at, window_end_at,
              crop, rate_p, unit, agreed_acres, status, $2
       FROM input ORDER BY position
       RETURNING id, ticket, status, rate_p, request_id, field_id, service
     )
     SELECT saved.id, saved.ticket, saved.status, saved.rate_p
     FROM saved JOIN input USING (request_id, field_id, service) ORDER BY input.position`,
    [JSON.stringify(ordered), now()],
  )
  return result.rows
}

export async function linkRequest(tx: Tx, requestId: number, farmerId: number | null) {
  await tx.query("UPDATE requests SET state = 'LINKED', farmer_id = $2 WHERE id = $1", [requestId, farmerId])
}

export async function noticeExists(tx: Tx, eventKey: string) {
  const result = await tx.query('SELECT 1 FROM outbox WHERE event_key = $1', [eventKey])
  return Boolean(result.rowCount)
}

export async function getNoticeBooking(tx: Tx, bookingId: number) {
  const result = await tx.query<Pick<Booking, 'ticket' | 'status'>>(
    'SELECT ticket, status FROM bookings WHERE id = $1', [bookingId],
  )
  if (!result.rows[0]) throw new ApiError(404, 'BOOKING_NOT_FOUND', 'Booking not found.')
  return result.rows[0]
}

export async function getReservedStart(tx: Tx, bookingId: number) {
  const slot = await tx.query<{ start_at: Date }>(
    `SELECT start_at FROM assignments WHERE booking_id = $1 AND state IN ('RESERVED','ACTIVE')`,
    [bookingId],
  )
  if (!slot.rows[0]) throw new ApiError(409, 'NO_RESERVATION', 'The booking has no confirmed slot.')
  return slot.rows[0].start_at
}

type Notice = { booking_id: number; kind: NoticeKind; body: string; event_key: string }

export async function insertNotices(tx: Tx, notices: Notice[]) {
  await tx.query(
    `INSERT INTO outbox (booking_id, kind, body, event_key, created_at)
     SELECT booking_id, kind, body, event_key, $2
     FROM jsonb_to_recordset($1::jsonb) AS notice(booking_id integer, kind text, body text, event_key text)
     ON CONFLICT (event_key) DO NOTHING`,
    [JSON.stringify(notices), now()],
  )
}

export async function listOutbox(bookingId?: number) {
  const result = await pool.query(
    `SELECT booking_id, kind, body, created_at FROM outbox
     WHERE ($1::integer IS NULL OR booking_id = $1) ORDER BY id`,
    [bookingId],
  )
  return result.rows
}
