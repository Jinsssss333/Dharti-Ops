import QRCode from 'qrcode'
import { Router } from 'express'
import { z } from 'zod'
import { timestamp, text, zone as home_zone } from '../../lib/validate.js'
import type { FieldDependencies } from '../field-api.js'
import { ApiError, decimal, id, note, pathId, required } from '../validation.js'
import { issueRental } from '../finance/service.js'

const checkout = z.strictObject({
  tool_id: id,
  farmer_id: id,
  due_at: timestamp,
  out_condition: note,
  deposit_p: z.literal(100000),
})
const inspect = z
  .strictObject({
    in_condition: note,
    damage_p: z.int().min(0).max(100000, 'Damage deduction cannot exceed the ₹1,000 deposit.'),
    damaged: z.boolean(),
  })
  .refine((v) => v.damaged || v.damage_p === 0, 'Damage deductions require a damaged return.')
const resolveRepair = z.strictObject({
  cost_p: z.int().min(0).max(1000000000),
  next_service: decimal.optional(),
})
const stock = z.int().min(0).max(2147483647)
const assetKind = z.enum(['TRACTOR', 'ROTAVATOR', 'DRILL', 'COMBINE', 'REAPER', 'SPRAYER', 'PUMP'])
const code = text.min(1).max(80)
const part = z.strictObject({
  code,
  name: note,
  asset_kind: assetKind,
  on_hand: stock,
  reorder_at: stock,
})
const day = 86400000

export function storeRouter({ withTx, now, lockCalendar }: FieldDependencies) {
  const router = Router()
  router.get('/tools/:id/qr',async (req,res) => {
    const tool = await withTx(async tx=>required((await tx.query(
      "SELECT code FROM assets WHERE id=$1 AND kind IN ('PUMP','SPRAYER')",[pathId.parse(req.params.id)]
    )).rows[0],'Tool'))
    res.json({code:tool.code,qr:await QRCode.toDataURL(tool.code,{width:240})})
  })
  router.post('/assets', async (req, res) => {
    const input = z
      .strictObject({
        code,
        kind: assetKind,
        home_zone,
        meter: decimal.optional(),
        next_service: decimal.optional(),
      })
      .parse(req.body)
    if (['COMBINE', 'TRACTOR'].includes(input.kind) && !input.meter)
      throw new ApiError(422, 'METER_REQUIRED', 'Record the engine meter.')
    res.status(201).json(
      await withTx(async (tx) => {
        await lockCalendar(tx)
        return (
          await tx.query(
            `INSERT INTO assets(code,kind,home_zone,meter,next_service)
       VALUES ($1,$2,$3,$4,$5) RETURNING *`,
            [input.code, input.kind, input.home_zone, input.meter ?? '0', input.next_service],
          )
        ).rows[0]
      }),
    )
  })
  router.post('/operators', async (req, res) => {
    const input = z
      .strictObject({
        code,
        name: note,
        home_zone,
        wage_hour_p: stock,
        available: z.boolean().default(true),
      })
      .parse(req.body)
    res.status(201).json(
      await withTx(async (tx) => {
        await lockCalendar(tx)
        return (
          await tx.query(
            `INSERT INTO operators(code,name,home_zone,wage_hour_p,available)
       VALUES ($1,$2,$3,$4,$5) RETURNING *`,
            [input.code, input.name, input.home_zone, input.wage_hour_p, input.available],
          )
        ).rows[0]
      }),
    )
  })
  // This route is owner-only under the existing default-deny grants.
  router.patch('/operators/:id', async (req, res) => {
    const operatorId = pathId.parse(req.params.id)
    const input = z.strictObject({ name:note, wage_hour_p:stock, available:z.boolean(), home_zone }).parse(req.body)
    const saved = await withTx(async tx => {
      await lockCalendar(tx)
      const current = required((await tx.query(
        'SELECT available,home_zone FROM operators WHERE id=$1 FOR UPDATE',[operatorId],
      )).rows[0], 'Operator')
      if (current.available !== input.available || current.home_zone !== input.home_zone) {
        const busy = await tx.query(
          "SELECT 1 FROM assignments WHERE operator_id=$1 AND state IN ('RESERVED','ACTIVE') LIMIT 1",
          [operatorId],
        )
        if (busy.rowCount) throw new ApiError(409,'OPERATOR_BUSY','Finish or reschedule assigned jobs before changing availability or home zone.')
      }
      return (await tx.query(
        'UPDATE operators SET name=$2,wage_hour_p=$3,available=$4,home_zone=$5 WHERE id=$1 RETURNING id',
        [operatorId,input.name,input.wage_hour_p,input.available,input.home_zone],
      )).rows[0]
    })
    res.json(saved)
  })
  router.post('/repairs', async (req, res) => {
    const input = z.strictObject({ asset_id: id, issue: note, part_id: id.optional() }).parse(req.body)
    res.status(201).json(
      await withTx(async (tx) => {
        await lockCalendar(tx)
        const asset = required(
          (await tx.query('SELECT * FROM assets WHERE id=$1 FOR UPDATE', [input.asset_id])).rows[0],
          'Asset',
        )
        const busy = await tx.query(
          `SELECT 1 FROM assignments WHERE $1 IN (power_id,implement_id) AND state IN ('RESERVED','ACTIVE')
        UNION ALL SELECT 1 FROM rentals WHERE tool_id=$1 AND state='OUT'`,
          [asset.id],
        )
        if (asset.condition !== 'READY' || busy.rowCount)
          throw new ApiError(
            409,
            'ASSET_BUSY',
            'Clear existing commitments before servicing this asset.',
          )
        if (input.part_id)
          required(
            (
              await tx.query('SELECT id FROM parts WHERE id=$1 AND asset_kind=$2', [
                input.part_id,
                asset.kind,
              ])
            ).rows[0],
            'Compatible part',
          )
        await tx.query("UPDATE assets SET condition='SERVICE' WHERE id=$1", [asset.id])
        return (
          await tx.query(
            `INSERT INTO repairs(asset_id,issue,part_id,opened_at,state)
      VALUES ($1,$2,$3,$4,'OPEN') RETURNING *`,
            [asset.id, input.issue, input.part_id, now()],
          )
        ).rows[0]
      }),
    )
  })
  router.get('/store', async (req, res) => {
    res.json(
      await withTx(async (tx) => {
        await tx.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY')
        const assets = await tx.query('SELECT * FROM assets ORDER BY code')
        const tools =
          await tx.query(`SELECT a.*,r.id AS rental_id, (a.condition='READY' AND r.id IS NULL) AS available
      FROM assets a LEFT JOIN rentals r ON r.tool_id=a.id AND r.state='OUT'
      WHERE a.kind IN ('SPRAYER','PUMP') ORDER BY a.code`)
        const rentals = await tx.query(
          `SELECT r.*,a.code,f.name,f.phone,r.due_at<$1 AS overdue,
      greatest(0,ceil(extract(epoch FROM ($1::timestamptz-r.due_at))/86400))::int AS days_overdue
      FROM rentals r JOIN farmers f ON f.id=r.farmer_id JOIN assets a ON a.id=r.tool_id
      WHERE r.state='OUT' ORDER BY r.due_at`,
          [now()],
        )
        const parts = await tx.query('SELECT * FROM parts ORDER BY code')
        const service = await tx.query(
          'SELECT *,meter-next_service AS overdue_hours FROM assets WHERE meter>=next_service ORDER BY overdue_hours DESC',
        )
        const repairs = await tx.query(`SELECT r.*,a.code,p.on_hand,p.name AS part_name
      FROM repairs r JOIN assets a ON a.id=r.asset_id LEFT JOIN parts p ON p.id=r.part_id
      WHERE r.state='OPEN' ORDER BY r.opened_at`)
        const disputes = await tx.query(`SELECT s.*,a.booking_id,b.ticket,b.agreed_acres FROM segments s
      JOIN assignments a ON a.id=s.assignment_id JOIN bookings b ON b.id=a.booking_id
      WHERE s.decision='DISPUTED' ORDER BY s.ended_at`)
        return {
          assets: assets.rows,
          tools: tools.rows,
          rentals: rentals.rows,
          parts: parts.rows,
          low_stock: parts.rows.filter((p) => p.on_hand <= p.reorder_at),
          service_due: service.rows,
          open_repairs: repairs.rows,
          disputed_segments: req.user.role === 'OWNER' ? disputes.rows : [],
        }
      }),
    )
  })

  router.post('/parts', async (req, res) => {
    const p = part.parse(req.body)
    res.status(201).json(
      await withTx(
        async (tx) =>
          (
            await tx.query(
              `INSERT INTO parts(code,name,asset_kind,on_hand,reorder_at)
     VALUES ($1,$2,$3,$4,$5) RETURNING *`,
              [p.code, p.name, p.asset_kind, p.on_hand, p.reorder_at],
            )
          ).rows[0],
      ),
    )
  })
  router.patch('/parts/:id', async (req, res) => {
    const partId = pathId.parse(req.params.id)
    const input = z
      .strictObject({ on_hand: stock, expected_on_hand: stock, reorder_at: stock.optional() })
      .parse(req.body)
    const saved = await withTx(async (tx) => {
      const row = required(
        (await tx.query('SELECT on_hand FROM parts WHERE id=$1 FOR UPDATE', [partId])).rows[0],
        'Part',
      )
      if (row.on_hand !== input.expected_on_hand)
        throw new ApiError(409, 'STOCK_CHANGED', 'Refresh the current stock count.')
      return (
        await tx.query(
          'UPDATE parts SET on_hand=$2,reorder_at=coalesce($3,reorder_at) WHERE id=$1 RETURNING *',
          [partId, input.on_hand, input.reorder_at],
        )
      ).rows[0]
    })
    res.json(saved)
  })

  router.post('/rentals', async (req, res) => {
    const input = checkout.parse(req.body)
    const rental = await withTx(async (tx) => {
      await lockCalendar(tx)
      const tool = required(
        (await tx.query('SELECT * FROM assets WHERE id=$1 FOR UPDATE', [input.tool_id])).rows[0],
        'Tool',
      )
      if (!['SPRAYER', 'PUMP'].includes(tool.kind) || tool.condition !== 'READY')
        throw new ApiError(409, 'TOOL_UNAVAILABLE', 'Choose a ready sprayer or pump.')
      required(
        (await tx.query('SELECT id FROM farmers WHERE id=$1', [input.farmer_id])).rows[0],
        'Farmer',
      )
      const issued = now()
      const duration = Date.parse(input.due_at) - issued.getTime()
      if (duration <= 0 || Math.ceil(duration / day) * 30000 > 1000000000)
        throw new ApiError(422, 'INVALID_DURATION', 'Check the rental due time.')
      return (
        await tx.query(
          `INSERT INTO rentals(tool_id,farmer_id,due_at,out_condition,deposit_p,issued_at,state)
       VALUES ($1,$2,$3,$4,$5,$6,'OUT') RETURNING *`,
          [input.tool_id, input.farmer_id, input.due_at, input.out_condition, input.deposit_p, issued],
        )
      ).rows[0]
    })
    res.status(201).json(rental)
  })

  router.post('/rentals/:id/return', async (req, res) => {
    const rentalId = pathId.parse(req.params.id)
    const input = inspect.parse(req.body)
    const settlement = await withTx(async (tx) => {
      await lockCalendar(tx)
      const rental = required(
        (
          await tx.query(
            `SELECT r.* FROM rentals r JOIN assets a ON a.id=r.tool_id
       WHERE r.id=$1 FOR UPDATE OF a,r`,
            [rentalId],
          )
        ).rows[0],
        'Rental',
      )
      if (rental.state === 'RETURNED') {
        if (
          rental.in_condition !== input.in_condition ||
          rental.damage_p !== input.damage_p ||
          rental.damaged !== input.damaged
        )
          throw new ApiError(
            409,
            'RETURN_CHANGED',
            'The tool was already returned with different findings.',
          )
      } else {
        const returned = now()
        const lateDays = Math.max(0, Math.ceil((returned.getTime() - rental.due_at.getTime()) / day))
        await tx.query(
          `UPDATE rentals SET state='RETURNED',returned_at=$2,in_condition=$3,damage_p=$4,
         damaged=$5,refund_p=deposit_p-$4,late_days=$6 WHERE id=$1`,
          [rentalId, returned, input.in_condition, input.damage_p, input.damaged, lateDays],
        )
        if (input.damaged) {
          await tx.query("UPDATE assets SET condition='QUARANTINED' WHERE id=$1", [rental.tool_id])
          await tx.query(
            `INSERT INTO repairs(asset_id,rental_id,issue,opened_at,state)
          VALUES ($1,$2,$3,$4,'OPEN')`,
            [rental.tool_id, rentalId, input.in_condition, returned],
          )
        }
      }
      const invoiceId = await issueRental(tx, rentalId)
      return (
        await tx.query(
          `SELECT r.id,r.refund_p,r.damage_p,r.late_days,r.late_days*30000 AS late_fee_p,
       CASE WHEN r.damaged THEN 'QUARANTINED' ELSE 'READY' END AS condition,
       i.id AS invoice_id,i.total_p,p.id AS repair_id FROM rentals r JOIN invoice_balances i ON i.rental_id=r.id
       LEFT JOIN repairs p ON p.rental_id=r.id WHERE i.id=$1`,
          [invoiceId],
        )
      ).rows[0]
    })
    res.json(settlement)
  })

  router.post('/repairs/:id/resolve', async (req, res) => {
    const repairId = pathId.parse(req.params.id)
    const input = resolveRepair.parse(req.body)
    const result = await withTx(async (tx) => {
      await lockCalendar(tx)
      const repair = required(
        (
          await tx.query(
            `SELECT r.*,a.meter,a.condition FROM repairs r JOIN assets a ON a.id=r.asset_id
       WHERE r.id=$1 FOR UPDATE OF a,r`,
            [repairId],
          )
        ).rows[0],
        'Repair',
      )
      if (repair.state === 'RESOLVED') {
        if (
          repair.cost_p !== input.cost_p ||
          Number(repair.next_service) !== Number(input.next_service ?? 0)
        )
          throw new ApiError(409, 'REPAIR_CLOSED', 'The repair was already closed.')
        return { id: repairId, state: repair.state, condition: repair.condition }
      }
      if (input.next_service && Number(input.next_service) <= Number(repair.meter))
        throw new ApiError(422, 'SERVICE_HOURS', 'Next service must be after the current meter.')
      if (repair.part_id) {
        const consumed = await tx.query('UPDATE parts SET on_hand=on_hand-1 WHERE id=$1 AND on_hand>0', [
          repair.part_id,
        ])
        if (!consumed.rowCount)
          throw new ApiError(409, 'OUT_OF_STOCK', 'Restock the required part first.')
      }
      await tx.query(
        "UPDATE repairs SET state='RESOLVED',closed_at=$2,cost_p=$3,next_service=$4 WHERE id=$1",
        [repairId, now(), input.cost_p, input.next_service],
      )
      const asset = await tx.query(
        `UPDATE assets SET next_service=coalesce($2,next_service),
       condition=CASE WHEN EXISTS (SELECT 1 FROM repairs WHERE asset_id=$1 AND state='OPEN')
       THEN condition ELSE 'READY' END WHERE id=$1 RETURNING condition`,
        [repair.asset_id, input.next_service],
      )
      return { id: repairId, state: 'RESOLVED', condition: asset.rows[0].condition }
    })
    res.json(result)
  })
  return router
}
