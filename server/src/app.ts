import { insights } from './modules/insights.js'
import { incoming } from './modules/intake/calls.js'
import cookieParser from 'cookie-parser'
import { accounts, authorize, publicAuth, requireAuth } from './auth.js'
import express, { Router } from 'express'
import { now } from './lib/clock.js'
import { pool, withTx } from './lib/db.js'
import { ApiError, handleError } from './lib/errors.js'
import { router as intakeRouter } from './modules/intake/routes.js'

import { fieldApi } from './modules/field-api.js'
import { lockCalendar, lockCrew } from './modules/dispatch/locks.js'
import { router as dispatchRouter } from './modules/dispatch/routes.js'

export function createApp() {
  const app = express()
  const api = Router()
  app.use(express.json())

  api.get('/health', async (_req, res) => {
    let ready: boolean
    try {
      // A fresh database can answer SELECT 1 before API routes can read it.
      const result = await pool.query<{ ready: boolean }>(`
        SELECT to_regclass('users') IS NOT NULL AND to_regclass('sessions') IS NOT NULL
           AND to_regclass('audit_logs') IS NOT NULL AND to_regclass('access_requests') IS NOT NULL AND to_regclass('villages') IS NOT NULL
           AND EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('invoices')
                       AND attname='khata' AND NOT attisdropped) AND to_regclass('farmers') IS NOT NULL
           AND to_regclass('fields') IS NOT NULL AND to_regclass('requests') IS NOT NULL
           AND to_regclass('bookings') IS NOT NULL AND to_regclass('outbox') IS NOT NULL
           AND to_regclass('assignments') IS NOT NULL AND to_regclass('segments') IS NOT NULL
           AND to_regclass('invoice_balances') IS NOT NULL
           AND to_regclass('emis') IS NOT NULL AND to_regclass('claims') IS NOT NULL
           AND EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('villages')
                       AND attname='longitude' AND NOT attisdropped)
           AND EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('segments')
                       AND attname='finish_variance_confirmed' AND NOT attisdropped) AS ready
      `)
      ready = result.rows[0].ready
    } catch {
      res.status(503).json({ ok: false, db: false, now: now().toISOString(), mode: 'live' })
      return
    }
    res.status(ready ? 200 : 503).json({ ok: ready, db: true, now: now().toISOString(), mode: 'live' })
  })

  api.use(incoming, cookieParser(), publicAuth, requireAuth, authorize, accounts)
  api.use(insights, intakeRouter)
  api.use(dispatchRouter)
  api.use(fieldApi({ withTx, now, lockCalendar, lockCrew, uploadDir: process.env.UPLOAD_DIR || 'uploads' }))
  app.use('/api', api)
  // Choose the landing page only. Protected API calls still verify the session.
  app.get('/', cookieParser(), (req,res,next) => {
    res.set('Cache-Control','no-store')
    if (req.cookies.dharti) return next()
    res.redirect('/about')
  })
  app.get('/about', (_req,res) => res.sendFile('about.html',{root:'client'}))
  app.get('/login', (_req,res) => res.sendFile('login.html',{root:'client'}))
  app.use(express.static('client'))
  app.use((_req, _res, next) => next(new ApiError(404, 'NOT_FOUND', 'Route not found.')))
  app.use(handleError)
  return app
}
