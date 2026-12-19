import { z } from 'zod'

import { ApiError } from '../lib/errors.js'
export { ApiError }

export function required<T>(row: T | undefined, label: string): T {
  if (!row) throw new ApiError(404, 'NOT_FOUND', label + ' was not found.')
  return row
}

export const id = z.int().positive().max(2147483647)
export const pathId = z
  .string()
  .regex(/^[1-9]\d*$/)
  .transform(Number)
  .pipe(id)
export const amount = z.int().positive().max(1_000_000_000)
export const entryKey = z.string().trim().min(1).max(160)
export const decimal = z.string().regex(/^\d{1,8}(?:\.\d{1,4})?$/)
export const note = z.string().trim().min(1).max(1000)
