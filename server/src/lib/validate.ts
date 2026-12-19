import { z } from 'zod'

// PostgreSQL integer IDs and text columns have a narrower range than JS numbers and strings.
export const id = z.number().int().positive().max(2147483647)
export const queryId = z.string().regex(/^\d+$/).transform(Number).pipe(id)
export const text = z.string().trim().refine((value) => !value.includes('\0'), 'Remove the null character.')

export const localDate = z.iso.date().refine((date) => !date.startsWith('0000-'), 'Year must be positive.')
export const timestamp = z.iso.datetime({ offset: true }).refine((value) => {
  if (!Number.isFinite(Date.parse(value)) || value.startsWith('0000-')) return false
  // Zod accepts offsets such as +21:45, which PostgreSQL rejects.
  return /(?:Z|[+-](?:(?:0\d|1[0-3]):[0-5]\d|14:00))$/.test(value)
}, 'Use a valid timestamp with a UTC offset.')
