import { Router } from 'express'
import { z } from 'zod'
import type { FieldDependencies } from '../field-api.js'
import { amount, ApiError, id, pathId, required } from '../validation.js'

const range = z
  .strictObject({ from: z.iso.date(), to: z.iso.date() })
  .refine((d) => d.from <= d.to, 'Check report dates.')
const stages = ['APPLIED', 'INSPECTION', 'SANCTIONED', 'DISBURSED'] as const

export function reportsRouter({ withTx, now }: FieldDependencies) {
  const router = Router()
  router.get('/reports/owner', async (req, res) => {
    const { from, to } = range.parse(req.query)
    res.json(
      await withTx(async (tx) => {
        await tx.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY')
        // Apply local midnight boundaries even when the database runs in UTC.
        const { start, end, days } = (
          await tx.query(
            `SELECT $1::date::timestamp AT TIME ZONE 'Asia/Kolkata' AS start,
    ($2::date+1)::timestamp AT TIME ZONE 'Asia/Kolkata' AS "end", $2::date-$1::date+1 AS days`,
            [from, to],
          )
        ).rows[0]
        const period = [start, end]
        const totals = (
          await tx.query(
            `SELECT
     (SELECT coalesce(sum(total_p),0)::float8 FROM invoice_balances WHERE issued_at >= $1 AND issued_at < $2) AS billed_p,
     (SELECT coalesce(sum(amount_p),0)::float8 FROM payments WHERE paid_at >= $1 AND paid_at < $2) AS collected_p`,
            period,
          )
        ).rows[0]
        const villages = await tx.query(
          `WITH paid AS (
     SELECT invoice_id,sum(amount_p) AS amount FROM payments WHERE paid_at < $1 GROUP BY invoice_id
    ) SELECT v.id AS village_id,v.name,sum(i.total_p-coalesce(p.amount,0))::float8 AS due_p
    FROM invoice_balances i JOIN farmers f ON f.id=i.farmer_id JOIN villages v ON v.id=f.village_id
    LEFT JOIN paid p ON p.invoice_id=i.id WHERE i.issued_at<$1 GROUP BY v.id ORDER BY due_p DESC,v.id`,
          [end],
        )
        // Work spanning a boundary contributes only the elapsed portion inside this period.
        const work = `WITH work AS (
      SELECT a.power_id,a.operator_id,coalesce(s.wage_hour_p,o.wage_hour_p) AS wage,
      extract(epoch FROM least(s.ended_at,$2::timestamptz)-greatest(s.started_at,$1::timestamptz))/3600 AS hours
      FROM segments s JOIN assignments a ON a.id=s.assignment_id JOIN operators o ON o.id=a.operator_id
      WHERE s.ended_at>$1 AND s.started_at<$2
    )`
        const machines = await tx.query(
          work +
            `, revenue AS (
      SELECT l.asset_id,sum(l.amount_p) AS billed FROM invoice_lines l JOIN invoices i ON i.id=l.invoice_id
      WHERE i.issued_at >= $1 AND i.issued_at < $2 GROUP BY l.asset_id
    ), fuel AS (
      SELECT asset_id,sum(cost_p) AS diesel FROM diesel WHERE created_at >= $1 AND created_at < $2 GROUP BY asset_id
    ), maintenance AS (
      SELECT asset_id,sum(cost_p) AS repairs FROM repairs WHERE closed_at >= $1 AND closed_at < $2 GROUP BY asset_id
    ), usage AS (
      SELECT power_id,sum(hours) AS hours FROM work GROUP BY power_id
    )
    SELECT a.id AS asset_id,a.code,a.kind,coalesce(billed,0)::float8 AS revenue_p,
      coalesce(diesel,0)::float8 AS diesel_p,coalesce(repairs,0)::float8 AS repair_p,
      (coalesce(billed,0)-coalesce(diesel,0)-coalesce(repairs,0))::float8 AS revenue_less_diesel_repairs_p,
      round(coalesce(hours,0),2) AS worked_hours,
      CASE WHEN a.kind IN ('TRACTOR','COMBINE') THEN round(100*coalesce(hours,0)/(12*$3::int),2) END AS utilization_pct
    FROM assets a LEFT JOIN revenue r ON r.asset_id=a.id LEFT JOIN fuel f ON f.asset_id=a.id
    LEFT JOIN maintenance m ON m.asset_id=a.id LEFT JOIN usage u ON u.power_id=a.id ORDER BY a.code`,
          [start, end, days],
        )
        // Recognize accepted meter hours in the period of sign-off, using the
        // wage captured when work began. Excluded minutes do not count toward pay.
        const payroll = await tx.query(
            `WITH work AS (
        SELECT a.operator_id,coalesce(s.wage_hour_p,o.wage_hour_p) AS wage,
          s.meter_end-s.meter_start-s.stuck_min/60.0 AS hours
        FROM segments s JOIN assignments a ON a.id=s.assignment_id JOIN operators o ON o.id=a.operator_id
        WHERE s.decision='ACCEPTED' AND s.acknowledged_at >= $1 AND s.acknowledged_at < $2
      ) SELECT o.id AS operator_id,o.name,round(coalesce(sum(hours),0),2) AS worked_hours,
      round(coalesce(sum(hours*wage),0))::float8 AS estimated_pay_p
      FROM operators o LEFT JOIN work w ON w.operator_id=o.id GROUP BY o.id ORDER BY o.id`,
          period,
        )
        const emis = await tx.query(
          `SELECT id,asset_id,due_on::text,amount_p,paid_at FROM emis WHERE due_on BETWEEN $1 AND $2 ORDER BY due_on,id`,
          [from, to],
        )
        const claims = await tx.query(
          'SELECT *,round(basis_p::numeric*percent/100)::int AS claim_p FROM claims ORDER BY id',
        )
        return {
          ...totals,
          from,
          to,
          outstanding_p: villages.rows.reduce((sum, v) => sum + v.due_p, 0),
          by_machine: machines.rows,
          by_village: villages.rows,
          payroll: req.user.permissions.includes('payroll.view') ? payroll.rows : [],
          emis: emis.rows,
          claims: claims.rows,
        }
      }),
    )
  })
  router.post('/emis', async (req, res) => {
    const input = z
      .strictObject({ asset_id: id, due_on: z.iso.date(), amount_p: amount })
      .parse(req.body)
    res.status(201).json(
      await withTx(async (tx) =>
        required(
          (
            await tx.query(
              `INSERT INTO emis(asset_id,due_on,amount_p)
    SELECT id,$2,$3 FROM assets WHERE id=$1 AND kind='TRACTOR' RETURNING id,asset_id,due_on::text,amount_p,paid_at`,
              [input.asset_id, input.due_on, input.amount_p],
            )
          ).rows[0],
          'Tractor',
        ),
      ),
    )
  })
  router.post('/emis/:id/pay', async (req, res) => {
    const emiId = pathId.parse(req.params.id)
    res.json(
      await withTx(async (tx) =>
        required(
          (
            await tx.query(
              'UPDATE emis SET paid_at=coalesce(paid_at,$2) WHERE id=$1 RETURNING id,paid_at',
              [emiId, now()],
            )
          ).rows[0],
          'EMI',
        ),
      ),
    )
  })
  router.post('/claims', async (req, res) => {
    const input = z
      .strictObject({ asset_id: id, basis_p: amount, percent: z.int().min(1).max(100).default(40) })
      .parse(req.body)
    res.status(201).json(
      await withTx(async (tx) =>
        required(
          (
            await tx.query(
              `INSERT INTO claims(asset_id,basis_p,percent)
     SELECT id,$2,$3 FROM assets WHERE id=$1 AND kind='COMBINE' RETURNING *`,
              [input.asset_id, input.basis_p, input.percent],
            )
          ).rows[0],
          'Combine',
        ),
      ),
    )
  })
  router.patch('/claims/:id', async (req, res) => {
    const claimId = pathId.parse(req.params.id)
    const { stage } = z.strictObject({ stage: z.enum(stages) }).parse(req.body)
    res.json(
      await withTx(async (tx) => {
        const claim = required(
          (await tx.query('SELECT * FROM claims WHERE id=$1 FOR UPDATE', [claimId])).rows[0],
          'Claim',
        )
        if (claim.stage === stage) return claim
        if (stages.indexOf(stage) !== stages.indexOf(claim.stage) + 1)
          throw new ApiError(409, 'INVALID_STAGE', 'Advance one stage at a time.')
        return (await tx.query('UPDATE claims SET stage=$2 WHERE id=$1 RETURNING *', [claimId, stage]))
          .rows[0]
      }),
    )
  })
  return router
}
