import { breakdownRouter } from './operations/breakdown.js'
import { reportsRouter } from './finance/reports.js'
import { Router, type ErrorRequestHandler } from 'express'
import type { PoolClient } from 'pg'
import { ApiError } from './validation.js'
import { storeRouter } from './operations/store.js'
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
  router.use(
    operationsRouter(deps),
    breakdownRouter(deps),
    storeRouter(deps),
    financeRouter(deps),
    reportsRouter(deps),
  )
  router.use(handleError)
  return router
}

const handleError: ErrorRequestHandler = (err, _req, res, next) => {
  if (res.headersSent) return next(err)
  if (err.code === '23505')
    return next(new ApiError(409, 'DUPLICATE', 'This entry is already recorded.'))
  if (err.code === 'LIMIT_FILE_SIZE')
    return next(new ApiError(413, 'PHOTO_SIZE', 'Photo exceeds 5 MiB.'))
  if (err.name === 'MulterError')
    return next(new ApiError(400, 'BAD_UPLOAD', 'Select a single field photo.'))
  next(err)
}
