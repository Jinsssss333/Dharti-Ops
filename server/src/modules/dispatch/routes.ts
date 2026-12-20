import { lockCalendar } from './locks.js'
import { ApiError } from '../../lib/errors.js'
import { ids } from './schemas.js'
import { id } from '../../lib/validate.js'
import { Router } from 'express'
import { z } from 'zod'
import { now } from '../../lib/clock.js'
import { withTx } from '../../lib/db.js'
import { calendar } from './repo.js'
import { board } from './planner.js'
import { confirm, preview } from './schemas.js'
import { confirmWave, previewWave } from './service.js'
import { queryId } from '../../lib/validate.js'
import { rainInput, reason } from './schemas.js'
import { cancel, rain, recovery } from './recovery.js'

export const router = Router()

router.post('/dispatch/rain', async (req, res) => {
  const input = rainInput.parse(req.body)
  res.json(await withTx((tx) => rain(tx, input)))
})

router.post('/bookings/:id/cancel', async (req, res) => {
  const id = queryId.parse(req.params.id)
  const body = z.strictObject({ reason }).parse(req.body)
  res.json(await withTx((tx) => cancel(tx, id, body.reason)))
})

router.get('/recovery', async (req, res) => {
  const id = queryId.optional().parse(req.query.repair_id)
  res.json(
    await withTx(async (tx) => {
      await tx.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY')
      return recovery(tx, id)
    }),
  )
})

router.get('/dispatch', async (req, res) => {
  const day = z.iso.date().parse(req.query.day)
  res.json(
    await withTx(async (tx) => {
      await tx.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY')
      const result = board(await calendar(tx), day, +now())
      // Reapers are inventory only. They must not enter automatic crew matching.
      const reapers = (await tx.query("SELECT code,condition,home_zone FROM assets WHERE kind='REAPER' ORDER BY code")).rows
      if (req.user.role === 'STORE_MECHANIC') {
        return { reapers, assets:result.assets, free_counts:result.free_counts, unavailable_reasons:result.unavailable_reasons }
      }
      if (req.user.role === 'OWNER') {
        const rates = await tx.query('SELECT id,wage_hour_p FROM operators')
        const wages = new Map(rates.rows.map(o=>[o.id,o.wage_hour_p]))
        return { ...result, reapers, operators:result.operators.map(o=>({...o,wage_hour_p:wages.get(o.id)})) }
      }
      return { ...result, reapers }
    }),
  )
})

router.post(['/dispatch/preview','/dispatch/auto-match'], async (req, res) => {
  const input = preview.parse(req.body)
  if (Date.parse(input.earliest_at) < +now())
    throw new ApiError(422, 'PAST_START', 'Choose a future dispatch time (IST).')
  res.json(
    await withTx(async (tx) => {
      await tx.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY')
      return previewWave(tx, input)
    }),
  )
})

router.post('/dispatch/confirm', async (req, res) => {
  const input = confirm.parse(req.body)
  res.status(201).json(await withTx((tx) => confirmWave(tx, input)))
})

// Shift the reviewed set atomically. Re-run the normal FIFO crew planner under the
// calendar lock so an unavailable replacement rolls back every release and notice.
router.post('/dispatch/rain-shift',async(req,res)=>{
  const {day,village_id,assignment_ids}=z.strictObject({day:z.iso.date(),village_id:id,assignment_ids:ids}).parse(req.body)
  const result=await withTx(async tx=>{
    await lockCalendar(tx)
    const {rows}=await tx.query(`SELECT a.id,a.booking_id,a.start_at,a.end_at,b.window_start_at,b.window_end_at
      FROM assignments a JOIN bookings b ON b.id=a.booking_id JOIN fields f ON f.id=b.field_id
      WHERE a.state='RESERVED' AND f.village_id=$1 AND (a.start_at AT TIME ZONE 'Asia/Kolkata')::date=$2
      ORDER BY b.requested_at,b.id`,[village_id,day])
    if(rows.length!==assignment_ids.length||rows.some(r=>!assignment_ids.includes(r.id)||r.start_at<=now()))
      throw new ApiError(409,'SHIFT_CHANGED','Only unchanged future reservations can shift together.')
    const tomorrow=(date:Date)=>new Date(+date+86400000).toISOString()
    const moved=[]
    for(const row of rows){
      const change={assignment_ids:[row.id],window_start_at:tomorrow(row.window_start_at),window_end_at:tomorrow(row.window_end_at)}
      const checked=await rain(tx,change)
      await rain(tx,{...change,preview_token:checked.preview_token})
      const plan={booking_ids:[row.booking_id],minutes:(+row.end_at- +row.start_at)/60000,earliest_at:tomorrow(row.start_at)}
      const preview=await previewWave(tx,plan)
      if(!preview.proposals.length)throw new ApiError(409,'NO_CREW',preview.waiting[0].reason)
      const saved=await confirmWave(tx,{...plan,...preview})
      moved.push(...saved.assignments)
    }
    return moved
  })
  res.json({items:result})
})
