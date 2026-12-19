import { withTx, type Tx } from '../../lib/db.js'
import { ApiError } from '../../lib/errors.js'
import * as repo from './repo.js'
import type { BookingInput } from './schemas.js'

const rates = { ROTAVATOR: 100000, DRILL: 90000, HARVEST: 200000, REAPER: null }
const slotFormat = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})

function receipt({ ticket, status }: Pick<repo.Booking, 'ticket' | 'status'>) {
  return status === 'OFFERED'
    ? `Request ${ticket} received. We will follow up to agree on reaper service.`
    : `Request ${ticket} received. Your time is still pending.`
}

export async function writeNotice(tx: Tx, bookingId: number, kind: repo.NoticeKind, eventKey: string): Promise<void> {
  // A retry may arrive after the original reservation has already been released.
  if (await repo.noticeExists(tx, eventKey)) return
  const booking = await repo.getNoticeBooking(tx, bookingId)
  let body: string
  switch (kind) {
    case 'RECEIVED':
      body = receipt(booking)
      break
    case 'DELAYED':
      body = `${booking.ticket} delayed. We will confirm a new time.`
      break
    case 'CONFIRMED': {
      const start = await repo.getReservedStart(tx, bookingId)
      body = `${booking.ticket} confirmed for ${slotFormat.format(start)} IST.`
      break
    }
  }
  await repo.insertNotices(tx, [{ booking_id: bookingId, kind, body, event_key: eventKey }])
}

export async function createBookings(requestId: number, input: BookingInput): Promise<repo.Booking[]> {
  return withTx(async (tx) => {
    // Concurrent submissions must re-read the request after taking its row lock.
    const request = await repo.lockRequest(tx, requestId)
    if (request.state !== 'OPEN') {
      throw new ApiError(409, 'REQUEST_NOT_OPEN', 'This request has already been linked or closed.')
    }
    const group = request.source === 'GROUP'
    if (!group && input.rows.length !== 1) {
      throw new ApiError(422, 'INVALID_BOOKING_COUNT', 'A regular request needs exactly one booking.')
    }

    const fields = await repo.getBookingFields(tx, input.rows.map((row) => row.field_id))
    const errors: Record<string, string> = {}
    const submitted = new Set<string>()
    const drafts: repo.BookingDraft[] = []
    for (const [index, row] of input.rows.entries()) {
      const { farmer_id, field_id, service, agreed_rate_p, window_start_at, window_end_at } = row
      if (Date.parse(window_end_at) <= Date.parse(window_start_at)) {
        errors[`rows.${index}.window_end_at`] = 'The requested window must end after it starts.'
      }
      if (agreed_rate_p !== undefined && (!group || service === 'REAPER')) {
        errors[`rows.${index}.agreed_rate_p`] = 'Only group bookings for enabled services may set an agreed rate.'
      }
      const field = fields.get(field_id)
      if (!field || field.farmer_id !== farmer_id) {
        errors[`rows.${index}.field_id`] = 'Choose a saved field belonging to this farmer.'
        continue
      }
      const key = `${field_id}:${service}`
      if (submitted.has(key)) {
        errors[`rows.${index}.field_id`] = 'This field and service appear twice in the request.'
        continue
      }
      submitted.add(key)

      // Snapshot the agreement so later changes to a saved field cannot change the bill.
      drafts.push({
        request_id: request.id, requested_at: request.created_at, farmer_id, field_id, service,
        window_start_at, window_end_at, crop: field.crop, agreed_acres: field.acres,
        rate_p: agreed_rate_p ?? rates[service],
        unit: service === 'ROTAVATOR' ? 'HOUR' : 'ACRE',
        status: service === 'REAPER' ? 'OFFERED' : 'QUEUED',
      })
    }

    if (Object.keys(errors).length) {
      throw new ApiError(422, 'INVALID_BOOKING_ROW', 'Check the highlighted booking rows.', errors)
    }
    const bookings = await repo.insertBookings(tx, drafts)
    await repo.insertNotices(tx, bookings.map((booking) => ({
      booking_id: booking.id,
      kind: 'RECEIVED',
      body: receipt(booking),
      event_key: `booking:${booking.id}:received`,
    })))
    await repo.linkRequest(tx, request.id, group ? null : input.rows[0].farmer_id)
    return bookings
  })
}
