import express, { Router } from 'express'
import { now } from './lib/clock.js'
import { demoMode } from './lib/config.js'
import { pool } from './lib/db.js'
import { ApiError, handleError } from './lib/errors.js'
import { router as intakeRouter } from './modules/intake/routes.js'

export function createApp() {
  const app = express()
  const api = Router()
  app.use(express.json())

  api.get('/health', async (_req, res) => {
    let db = true
    try {
      await pool.query('SELECT 1')
    } catch {
      db = false
    }
    res.status(db ? 200 : 503).json({ ok: db, db, now: now().toISOString(), mode: demoMode ? 'demo' : 'live' })
  })

  api.use(intakeRouter)
  app.use('/api', api)
  app.use((_req, _res, next) => next(new ApiError(404, 'NOT_FOUND', 'Route not found.')))
  app.use(handleError)
  return app
}
