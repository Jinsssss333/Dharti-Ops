import { z } from 'zod'

const label = z.string().trim().min(1).max(200)
const phone = z.string().trim().regex(/^\+?[0-9 ()-]{5,30}$/).refine((value) => /\d{5}/.test(value.replace(/[^\d]/g, '')))
export const id = z.number().int().positive().max(2147483647)
export const queryId = z.string().regex(/^\d+$/).transform(Number).pipe(id)
export const requestState = z.enum(['OPEN', 'LINKED', 'CLOSED'])

export const requestInput = z.object({
  source: z.enum(['CALL', 'MISSED', 'VOICE', 'GROUP']),
  phone,
  transcript: z.string().trim().max(4000).optional(),
  group_name: label.optional(),
  batch_key: label.refine((key) => !key.startsWith('demo:'), 'Keys beginning with demo: are reserved.').optional(),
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
  rows: z.array(z.object({
    farmer_id: id,
    field_id: id,
    service: z.enum(['ROTAVATOR', 'DRILL', 'HARVEST', 'REAPER']),
    window_start_at: z.iso.datetime({ offset: true }),
    window_end_at: z.iso.datetime({ offset: true }),
    agreed_rate_p: z.number().int().min(1).max(1000000000).optional(),
  })).min(1).max(20),
})

export type BookingInput = z.infer<typeof bookingInput>
