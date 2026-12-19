import { z } from 'zod'
import { id, text, timestamp } from '../../lib/validate.js'

const label = text.min(1).max(200)
const phone = text.regex(/^\+?[0-9 ()-]{5,30}$/, 'Enter a phone number.')
  .refine((value) => value.replace(/\D/g, '').length >= 5, 'Include at least five digits.')
export const farmerSearch = text.max(200).default('')
export const requestState = z.enum(['OPEN', 'LINKED', 'CLOSED'])

export const requestInput = z.object({
  source: z.enum(['CALL', 'MISSED', 'VOICE', 'GROUP']),
  phone,
  transcript: text.max(4000).optional(),
  group_name: label.optional(),
  batch_key: label.optional(),
})

export const villageInput = z.strictObject({
  name: label,
  zone: z.enum(['SAN', 'DEP', 'MHO', 'HAT', 'RAU']),
  factor: z.string().regex(/^\d{1,4}(\.\d{1,8})?$/).refine((value) => Number(value) > 0).nullish(),
})

export const farmerInput = z.object({ name: label, phone, village_id: id })
export const fieldInput = z.object({
  farmer_id: id,
  village_id: id,
  label,
  input_qty: z.string().regex(/^\d{1,8}(\.\d{1,4})?$/).refine((value) => Number(value) > 0),
  input_unit: z.enum(['ACRE', 'BIGHA']),
  crop: label,
})

export const bookingInput = z.object({
  rows: z.array(z.strictObject({
    farmer_id: id,
    field_id: id,
    service: z.enum(['ROTAVATOR', 'DRILL', 'HARVEST', 'REAPER']),
    window_start_at: timestamp,
    window_end_at: timestamp,
    agreed_rate_p: z.number().int().min(1).max(1000000000).optional(),
  })).min(1).max(20),
})

export type BookingInput = z.infer<typeof bookingInput>
