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
      if (req.user.role === 'STORE_MECHANIC') {
        return { assets:result.assets, free_counts:result.free_counts, unavailable_reasons:result.unavailable_reasons }
      }
      return result
    }),
  )
})

router.post('/dispatch/preview', async (req, res) => {
  const input = preview.parse(req.body)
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
