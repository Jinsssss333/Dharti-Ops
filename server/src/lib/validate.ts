import { now } from './clock.js'
import { z } from 'zod'

export const zone = z.enum(['SAN', 'DEP', 'MHO', 'HAT', 'RAU'])

// PostgreSQL integer IDs and text columns have a narrower range than JS numbers and strings.
export const id = z.number().int().positive().max(2147483647)
export const queryId = z.string().regex(/^\d+$/).transform(Number).pipe(id)
export const text = z.string().trim().refine((value) => !value.includes('\0'), 'Remove the null character.')

export const mobile = text.regex(/^(?:\+91)?[6-9]\d{9}$/, 'Enter a 10-digit Indian mobile number starting with 6, 7, 8 or 9, optionally prefixed with +91.')

export const timestamp = z.iso.datetime({ offset: true }).refine((value) => {
  if (!Number.isFinite(Date.parse(value)) || value.startsWith('0000-')) return false
  // Zod accepts offsets such as +21:45, which PostgreSQL rejects.
  return /(?:Z|[+-](?:(?:0\d|1[0-3]):[0-5]\d|14:00))$/.test(value)
}, 'Use a valid timestamp with a UTC offset.')

export const futureTime = timestamp.refine(
  value => Date.parse(value) > +now(), 'Choose a future date and time (IST).',
)

export const dueDate = z.iso.date().refine(
  value => value >= new Date(+now() + 330 * 60000).toISOString().slice(0, 10),
  'Choose today or a later date (IST).',
)
