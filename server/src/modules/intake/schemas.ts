import { z } from 'zod'
import { futureTime, id, text, timestamp, zone } from '../../lib/validate.js'

const label = text.min(1).max(200)
const phone = text.refine(value => /[1-9]/.test(value), 'Enter a phone number other than all zeros.').regex(/^\+?[0-9 ()-]{5,30}$/, 'Enter a phone number.')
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

const locationFields = {
  district: label.nullish(),
  latitude: z.number().min(-90).max(90).nullish(),
  longitude: z.number().min(-180).max(180).nullish(),
}
function pairedPin(value: { latitude?: number | null; longitude?: number | null }) {
  return (value.latitude == null) === (value.longitude == null)
}
const pinError = 'Provide both latitude and longitude.'
export const villageLocation = z.strictObject(locationFields).refine(pairedPin, pinError)
export const villageInput = z.strictObject({
  ...locationFields,
  name: label,
  zone,
  factor: z.string().regex(/^\d{1,4}(\.\d{1,8})?$/).refine((value) => Number(value) > 0).nullish(),
}).refine(pairedPin, pinError)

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
    window_start_at: futureTime,
    window_end_at: timestamp,
    agreed_rate_p: z.number().int().min(1).max(1000000000).optional(),
  })).min(1).max(20),
})

export type BookingInput = z.infer<typeof bookingInput>
