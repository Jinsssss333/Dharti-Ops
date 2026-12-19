import type { PoolClient } from 'pg'
import { z } from 'zod'
import { amount, ApiError, entryKey, required } from '../validation.js'

export const payment = z.discriminatedUnion('method', [
  z.strictObject({ method: z.literal('CASH'), amount_p: amount, payment_key: entryKey }),
  z.strictObject({
    method: z.literal('UPI'),
    amount_p: amount,
    payment_key: entryKey,
    reference: z.string().regex(/^\d{12}$/, 'Enter the 12-digit UPI reference.'),
  }),
])

export async function issueBooking(
  tx: PoolClient,
  bookingId: number,
  now = new Date(),
): Promise<number> {
  const booking = required(
    (await tx.query('SELECT * FROM bookings WHERE id=$1 FOR UPDATE', [bookingId])).rows[0],
    'Booking',
  )
  const existing = await tx.query('SELECT id FROM invoices WHERE booking_id=$1', [bookingId])
  if (existing.rowCount) return existing.rows[0].id
  if (booking.status !== 'COMPLETED' || !booking.rate_p) {
    throw new ApiError(409, 'NOT_BILLABLE', 'Complete the booking and confirm its rate first.')
  }

  // Keep the original minute fraction through the calculation. Round only the line total.
  const lines = await tx.query(
    `
    WITH work AS (
      SELECT s.id, a.power_id, s.decision, a.state,
             CASE WHEN $2='HOUR' THEN (s.meter_end-s.meter_start)*60-s.stuck_min
                  ELSE s.acres END AS units,
             CASE WHEN $2='HOUR' THEN 60 ELSE 1 END AS divisor
      FROM assignments a JOIN segments s ON s.assignment_id=a.id
      WHERE a.booking_id=$1
    )
    SELECT *, units/divisor AS qty, round(units*$3::numeric/divisor) AS amount
    FROM work ORDER BY id`,
    [bookingId, booking.unit, booking.rate_p],
  )
  if (
    !lines.rows.some((line) => line.state === 'FINISHED') ||
    lines.rows.some(
      (line) => line.decision !== 'ACCEPTED' || !['FINISHED', 'INTERRUPTED'].includes(line.state),
    )
  ) {
    throw new ApiError(409, 'UNRESOLVED_WORK', 'Review all recorded work before billing.')
  }
  const total = lines.rows.reduce((sum, line) => sum + Number(line.amount), 0)
  if (total < 1 || total > 1_000_000_000)
    throw new ApiError(422, 'INVALID_TOTAL', 'Check the invoice total.')

  const invoice = await tx.query(
    `
    INSERT INTO invoices(number,farmer_id,booking_id,issued_at,due_on)
    VALUES ($1,$2,$3,$4,($4::timestamptz AT TIME ZONE 'Asia/Kolkata')::date)
    RETURNING id`,
    ['JOB-' + bookingId, booking.farmer_id, bookingId, now],
  )
  const invoiceId = invoice.rows[0].id
  for (const line of lines.rows) {
    if (Number(line.units) === 0) continue
    await tx.query(
      `INSERT INTO invoice_lines(invoice_id,segment_id,asset_id,label,qty,unit,rate_p,amount_p)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [
        invoiceId,
        line.id,
        line.power_id,
        booking.service,
        line.qty,
        booking.unit,
        booking.rate_p,
        line.amount,
      ],
    )
  }
  return invoiceId
}

export async function recordPayment(
  tx: PoolClient,
  invoiceId: number,
  input: z.infer<typeof payment>,
  now: Date,
) {
  required(
    (await tx.query('SELECT id FROM invoices WHERE id=$1 FOR UPDATE', [invoiceId])).rows[0],
    'Invoice',
  )
  const reference = input.method === 'UPI' ? input.reference : null
  const previous = (await tx.query('SELECT * FROM payments WHERE payment_key=$1', [input.payment_key]))
    .rows[0]
  if (previous) {
    if (
      previous.invoice_id !== invoiceId ||
      previous.amount_p !== input.amount_p ||
      previous.method !== input.method ||
      previous.reference !== reference
    ) {
      throw new ApiError(409, 'KEY_REUSED', 'This payment key belongs to a different transaction.')
    }
  } else {
    const balance = (await tx.query('SELECT due_p FROM invoice_balances WHERE id=$1', [invoiceId]))
      .rows[0]
    if (!balance || input.amount_p > balance.due_p) {
      throw new ApiError(422, 'OVERPAYMENT', 'Payment exceeds the outstanding amount.')
    }
  }

  const paymentId =
    previous?.id ??
    (
      await tx.query(
        `
    INSERT INTO payments(invoice_id,amount_p,method,reference,payment_key,paid_at)
    VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
        [invoiceId, input.amount_p, input.method, reference, input.payment_key, now],
      )
    ).rows[0].id

  // Replays return the balance as it stood immediately after this payment.
  const result = await tx.query(
    `
    WITH receipt AS (
      SELECT sum(amount_p)::int AS paid_p FROM payments WHERE invoice_id=$1 AND id <= $2
    )
    SELECT $2::int AS payment_id, receipt.paid_p, b.total_p-receipt.paid_p AS due_p,
      CASE WHEN receipt.paid_p=b.total_p THEN 'PAID' ELSE 'PARTIAL' END AS status
    FROM invoice_balances b CROSS JOIN receipt WHERE b.id=$1`,
    [invoiceId, paymentId],
  )
  return { replay: Boolean(previous), receipt: result.rows[0] }
}

// Deposits and damage deductions are settled separately from hire revenue.
export async function issueRental(tx: PoolClient, rentalId: number): Promise<number> {
  const rental = required(
    (
      await tx.query(
        `
    SELECT *, greatest(1,ceil(extract(epoch FROM due_at-issued_at)/86400))::int AS hire_days
    FROM rentals WHERE id=$1 FOR UPDATE`,
        [rentalId],
      )
    ).rows[0],
    'Rental',
  )
  if (rental.state !== 'RETURNED') throw new ApiError(409, 'RENTAL_OPEN', 'Record the return first.')
  const existing = await tx.query('SELECT id FROM invoices WHERE rental_id=$1', [rentalId])
  if (existing.rowCount) return existing.rows[0].id
  if ((rental.hire_days + rental.late_days) * 30000 > 1000000000)
    throw new ApiError(422, 'INVALID_TOTAL', 'Check the rental duration.')
  const invoice = await tx.query(
    `INSERT INTO invoices(number,farmer_id,rental_id,issued_at,due_on)
    VALUES ($1,$2,$3,$4,($4::timestamptz AT TIME ZONE 'Asia/Kolkata')::date) RETURNING id`,
    ['TOOL-' + rentalId, rental.farmer_id, rentalId, rental.returned_at],
  )
  const invoiceId = invoice.rows[0].id
  await tx.query(
    `INSERT INTO invoice_lines(invoice_id,asset_id,label,qty,unit,rate_p,amount_p)
    SELECT $1,$2,label,days,'DAY',30000,days*30000
    FROM (VALUES ('Tool hire',$3::int),('Late return',$4::int)) AS fees(label,days) WHERE days>0`,
    [invoiceId, rental.tool_id, rental.hire_days, rental.late_days],
  )
  return invoiceId
}
