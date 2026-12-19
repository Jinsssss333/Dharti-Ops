import QRCode from 'qrcode'
import { dueDate } from '../../lib/validate.js'
import { Router } from 'express'
import { z } from 'zod'
import type { FieldDependencies } from '../field-api.js'
import { ApiError, pathId, required } from '../validation.js'
import { payment, recordPayment } from './service.js'

export function financeRouter({ withTx, now }: FieldDependencies) {
  const router = Router()
  router.get('/upi-qr',async (_req,res) => {
    const address = process.env.UPI_ID?.trim()
    if (!address || !/^[\w.-]+@[\w.-]+$/.test(address)) {
      res.json({configured:false})
      return
    }
    const query = new URLSearchParams({pa:address,pn:process.env.UPI_NAME || 'Dharti Ops',cu:'INR'})
    res.json({configured:true,address,qr:await QRCode.toDataURL('upi://pay?'+query,{width:240})})
  })

  router.post('/invoices/:id/khata',async (req,res) => {
    const id = pathId.parse(req.params.id)
    const {due_on} = z.strictObject({due_on:dueDate}).parse(req.body)
    const result = await withTx(async tx=>{
      await tx.query('SELECT id FROM invoices WHERE id=$1 FOR UPDATE',[id])
      const updated = await tx.query(`UPDATE invoices SET khata=true,due_on=$2
        WHERE id=$1 AND $2::date >= ($3::timestamptz AT TIME ZONE 'Asia/Kolkata')::date
        AND EXISTS(SELECT 1 FROM invoice_balances WHERE id=$1 AND due_p>0)
        RETURNING id,due_on::text`,[id,due_on,now()])
      if (!updated.rowCount) throw new ApiError(409,'KHATA','Choose an outstanding invoice and a due date from today onwards.')
      return updated.rows[0]
    })
    res.json(result)
  })

  router.post('/invoices/:id/reminder',async (req,res) => {
    const id = pathId.parse(req.params.id)
    const result = await withTx(async tx=>{
      await tx.query('SELECT id FROM invoices WHERE id=$1 FOR UPDATE',[id])
      const updated = await tx.query(`UPDATE invoices SET reminders=reminders+1,last_reminded_at=$2
        WHERE id=$1 AND khata AND EXISTS(SELECT 1 FROM invoice_balances WHERE id=$1 AND due_p>0)
        RETURNING id,reminders`,[id,now()])
      if (!updated.rowCount) throw new ApiError(409,'REMINDER','Select an outstanding Khata invoice.')
      return updated.rows[0]
    })
    res.json(result)
  })

  router.get('/invoices', async (req, res) => {
    const filters = z
      .strictObject({ farmer_id: pathId.optional(), booking_id: pathId.optional() })
      .parse(req.query)
    const items = await withTx(
      async (tx) =>
        (
          await tx.query(
            `
      SELECT b.*, b.due_on::text AS due_on,i.khata,i.reminders,f.name AS farmer,v.name AS village FROM invoice_balances b JOIN invoices i USING(id) JOIN farmers f ON f.id=b.farmer_id JOIN villages v ON v.id=f.village_id
      WHERE ($1::int IS NULL OR b.farmer_id=$1) AND ($2::int IS NULL OR b.booking_id=$2)
      ORDER BY b.issued_at DESC, b.id DESC`,
            [filters.farmer_id, filters.booking_id],
          )
        ).rows,
    )
    res.json({ items })
  })

  router.get('/invoices/:id', async (req, res) => {
    const invoiceId = pathId.parse(req.params.id)
    const receipt = await withTx(async (tx) => {
      required(
        (await tx.query('SELECT id FROM invoices WHERE id=$1 FOR SHARE', [invoiceId])).rows[0],
        'Invoice',
      )
      const header = await tx.query(
        `
        SELECT i.*, inv.khata,inv.reminders,inv.last_reminded_at,i.due_on::text AS due_on, f.name AS farmer, b.ticket, b.agreed_acres
        FROM invoice_balances i JOIN invoices inv USING(id) JOIN farmers f ON f.id=i.farmer_id
        LEFT JOIN bookings b ON b.id=i.booking_id WHERE i.id=$1`,
        [invoiceId],
      )
      const lines = await tx.query(
        `
        SELECT l.*, a.code AS asset_code, s.meter_start, s.meter_end, s.stuck_min, s.acres,
               s.meter_end-s.meter_start AS engine_hours
        FROM invoice_lines l JOIN assets a ON a.id=l.asset_id
        LEFT JOIN segments s ON s.id=l.segment_id WHERE invoice_id=$1 ORDER BY l.id`,
        [invoiceId],
      )
      const receipts = await tx.query(
        `SELECT id,method,reference,amount_p,paid_at
        FROM payments WHERE invoice_id=$1 ORDER BY id`,
        [invoiceId],
      )
      return { ...header.rows[0], lines: lines.rows, payments: receipts.rows }
    })
    res.json(receipt)
  })

  router.post('/invoices/:id/payments', async (req, res) => {
    const invoiceId = pathId.parse(req.params.id)
    const input = payment.parse(req.body)
    const result = await withTx((tx) => recordPayment(tx, invoiceId, input, now()))
    res.status(result.replay ? 200 : 201).json(result.receipt)
  })

  router.patch('/invoices/:id/due', async (req, res) => {
    const invoiceId = pathId.parse(req.params.id)
    const { due_on } = z.strictObject({ due_on: dueDate }).parse(req.body)
    const updated = await withTx(async (tx) => {
      required(
        (await tx.query('SELECT id FROM invoices WHERE id=$1 FOR UPDATE', [invoiceId])).rows[0],
        'Invoice',
      )
      const result = await tx.query(
        `UPDATE invoices SET due_on=$2
        WHERE id=$1 AND due_on <= $2 AND EXISTS (
          SELECT 1 FROM invoice_balances WHERE id=$1 AND due_p>0
        ) RETURNING id,due_on::text`,
        [invoiceId, due_on],
      )
      if (!result.rowCount)
        throw new ApiError(409, 'DUE_DATE', 'Only extend due dates for outstanding invoices.')
      return result.rows[0]
    })
    res.json(updated)
  })

  router.get('/reports/dues', async (req, res) => {
    const { village_id, as_of } = z
      .strictObject({ village_id: pathId.optional(), as_of: z.iso.date() })
      .parse(req.query)
    const items = await withTx(
      async (tx) =>
        (
          await tx.query(
            `
      WITH charges AS (
        SELECT invoice_id,sum(amount_p) AS billed FROM invoice_lines GROUP BY invoice_id
      ), receipts AS (
        SELECT invoice_id,sum(amount_p) AS paid FROM payments
        WHERE paid_at < (($1::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata') GROUP BY invoice_id
      )
      SELECT f.village_id,f.id AS farmer_id,f.name,i.id AS invoice_id,i.number,
        i.due_on::text, greatest(0,$1::date-i.due_on) AS overdue_days,
        (c.billed+i.tax_p-coalesce(r.paid,0))::int AS due_p
      FROM invoices i JOIN farmers f ON f.id=i.farmer_id
      JOIN charges c ON c.invoice_id=i.id LEFT JOIN receipts r ON r.invoice_id=i.id
      WHERE i.issued_at < (($1::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata')
        AND ($2::int IS NULL OR f.village_id=$2) AND c.billed+i.tax_p>coalesce(r.paid,0)
      ORDER BY i.due_on,i.id`,
            [as_of, village_id],
          )
        ).rows,
    )
    res.json({ items })
  })
  return router
}
