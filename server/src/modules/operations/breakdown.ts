import { Router } from 'express'
import { isDeepStrictEqual } from 'node:util'
import type { FieldDependencies } from '../field-api.js'
import { ApiError, id, note, pathId, required } from '../validation.js'
import { lockWave } from '../dispatch/repo.js'
import { interruptCrew } from '../dispatch/service.js'
import { requireAssigned, checkPhoto, finishInput } from './service.js'

const report = finishInput.extend({ issue: note, part_id: id.optional(), photo_id: id.optional() })

export function breakdownRouter({ withTx, now, lockCalendar }: FieldDependencies) {
  const router = Router()
  router.post('/segments/:id/breakdown', async (req, res) => {
    const segmentId = pathId.parse(req.params.id)
    const input = report.parse(req.body)
    const result = await withTx(async (tx) => {
      await lockCalendar(tx)
      const current = required(
        (
          await tx.query(
            `SELECT a.*,s.breakdown_input,s.meter_start,b.unit,
    ($2::numeric-s.meter_start)*60-$3::int AS billable_minutes
    FROM assignments a JOIN segments s ON a.id=s.assignment_id JOIN bookings b ON b.id=a.booking_id
    WHERE s.id=$1`,
            [segmentId, input.meter_end, input.stuck_min],
          )
        ).rows[0],
        'Segment',
      )
      requireAssigned(current.operator_id)
      if (current.breakdown_input) {
        if (!isDeepStrictEqual(input, current.breakdown_input))
          throw new ApiError(409, 'REPORT_CHANGED', 'The fault was already recorded.')
        return (
          await tx.query(
            `SELECT id AS repair_id,affected_count,remaining_acres,$2::int AS booking_id
      FROM repairs WHERE assignment_id=$1`,
            [current.id, current.booking_id],
          )
        ).rows[0]
      }
      if (current.state !== 'ACTIVE')
        throw new ApiError(409, 'INACTIVE', 'Report faults on an active job.')
      if (Number(input.meter_end)-Number(current.meter_start)>18 && !input.supervisor_note)
        throw new ApiError(422,'LONG_SHIFT','A supervisor note is required for shifts longer than 18 meter hours.')
      if (Number(current.billable_minutes) < 0)
        throw new ApiError(422, 'INVALID_METER', 'Check the readings and downtime.')
      const productive =
        Number(input.acres) > 0 || (current.unit === 'HOUR' && Number(current.billable_minutes) > 0)
      if (productive && !input.photo_id)
        throw new ApiError(422, 'PHOTO_REQUIRED', 'Attach evidence of completed work.')
      if (input.photo_id) await checkPhoto(tx,input.photo_id)

      const affected = (
        await tx.query(`SELECT * FROM assignments WHERE power_id=$1 AND state='RESERVED' ORDER BY id`, [
          current.power_id,
        ])
      ).rows
      const wave = [current, ...affected]
      await lockWave(
        tx,
        wave.map((a) => a.booking_id),
        wave,
      )
      if (input.part_id) {
        const part = await tx.query(
          'SELECT p.id FROM parts p JOIN assets a ON p.asset_kind=a.kind WHERE p.id=$1 AND a.id=$2',
          [input.part_id, current.power_id],
        )
        required(part.rows[0], 'Compatible part')
      }
      const at = now()
      const changed = await tx.query(
        `UPDATE assets SET meter=$2,condition='BROKEN' WHERE id=$1 AND meter=$3`,
        [current.power_id, input.meter_end, current.meter_start],
      )
      if (!changed.rowCount) throw new ApiError(409, 'METER_CHANGED', 'Refresh the meter reading.')
      await tx.query(
        `UPDATE segments SET ended_at=$2,meter_end=$3,stuck_min=$4,acres=$5,photo_id=$6,
    decision=$7,note=$8,acknowledged_at=$9,breakdown_input=$10,supervisor_note=$11,signature=$12 WHERE id=$1`,
        [
          segmentId,
          at,
          input.meter_end,
          input.stuck_min,
          input.acres,
          input.photo_id,
          input.decision,
          input.note,
          input.decision === 'ACCEPTED' ? at : null,
          input,input.supervisor_note,input.signature,
        ],
      )
      const repair = (
        await tx.query(
          `INSERT INTO repairs(asset_id,assignment_id,issue,part_id,opened_at,state,affected_count,remaining_acres)
    SELECT $1,$2,$3,$4,$5,'OPEN',$6,greatest(0,b.agreed_acres-sum(s.acres))
    FROM bookings b JOIN assignments a ON b.id=a.booking_id JOIN segments s ON s.assignment_id=a.id
    WHERE b.id=$7 GROUP BY b.id RETURNING id AS repair_id,affected_count,remaining_acres`,
          [
            current.power_id,
            current.id,
            input.issue,
            input.part_id,
            at,
            affected.length,
            current.booking_id,
          ],
        )
      ).rows[0]
      await interruptCrew(tx, current.id, repair.repair_id)
      return { ...repair, booking_id: current.booking_id }
    })
    res.json(result)
  })

  return router
}
