import { Router } from 'express'
import { z } from 'zod'
import { now } from '../../lib/clock.js'
import { withTx } from '../../lib/db.js'
import { calendar } from './repo.js'
import { board } from './planner.js'
import { confirm, preview } from './schemas.js'
import { confirmWave, previewWave } from './service.js'

export const router = Router()

router.get('/dispatch', async (req, res) => {
  const day = z.iso.date().parse(req.query.day)
  res.json(
    await withTx(async (tx) => {
      await tx.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY')
      return board(await calendar(tx), day, +now())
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
