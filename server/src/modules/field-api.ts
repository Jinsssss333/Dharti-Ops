import { Router, type ErrorRequestHandler } from 'express'
import type { PoolClient } from 'pg'
import { ApiError } from './validation.js'
import { z } from 'zod'
import { operationsRouter } from './operations/routes.js'
import { financeRouter } from './finance/routes.js'

export interface FieldDependencies {
  withTx<T>(work: (tx: PoolClient) => Promise<T>): Promise<T>
  now: () => Date
  uploadDir: string
  lockCalendar: (tx: PoolClient) => Promise<void>
  lockCrew: (tx: PoolClient, bookingId: number, assets: number[], operators: number[]) => Promise<void>
}

// Mount once under /api. The host supplies the same clock and locks as dispatch.
export function fieldApi(deps: FieldDependencies) {
  const router = Router()
  router.use(operationsRouter(deps), financeRouter(deps))
  router.use(handleError)
  return router
}

const handleError: ErrorRequestHandler = (err, _req, res, next) => {
  if (res.headersSent) return next(err)
  if (err instanceof z.ZodError) {
    return res
      .status(400)
      .json({
        code: 'INVALID_INPUT',
        message: 'Check request fields.',
        fields: z.flattenError(err).fieldErrors,
      })
  }
  if (err instanceof ApiError) {
    return res.status(err.status).json({ code: err.code, message: err.message })
  }
  if (err.code === '23505')
    return res.status(409).json({ code: 'DUPLICATE', message: 'This entry is already recorded.' })
  if (err.code === 'LIMIT_FILE_SIZE')
    return res.status(413).json({ code: 'PHOTO_SIZE', message: 'Photo exceeds 5 MiB.' })
  if (err.name === 'MulterError')
    return res.status(400).json({ code: 'BAD_UPLOAD', message: 'Select a single field photo.' })
  next(err)
}
