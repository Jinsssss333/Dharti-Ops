import { z } from 'zod'
import { futureTime, id, text, timestamp } from '../../lib/validate.js'

export const ids = z
  .array(id)
  .min(1)
  .max(100)
  .refine((values) => new Set(values).size === values.length)
export const reason = text.min(1).max(500)
export const preview = z
  .strictObject({
    booking_ids: ids,
    minutes: z.int().positive().max(720),
    earliest_at: timestamp,
    override_actor: reason.optional(),
    override_reason: reason.min(10).optional(),
  })
  .refine(
    (v) => Boolean(v.override_actor) === Boolean(v.override_reason),
    'Supply both override actor and reason.',
  )
export type RequestPlan = z.infer<typeof preview>
const proposal = z.strictObject({
  booking_id: id,
  power_id: id,
  implement_id: id.nullable(),
  operator_id: id,
  start_at: timestamp,
  end_at: timestamp,
  travel_min: z.int().nonnegative(),
  allocation_reason: reason,
})
export type Proposal = z.infer<typeof proposal>
export const confirm = preview.safeExtend({
  preview_token: z.string().length(64),
  proposals: z.array(proposal).min(1).max(100),
})

export const rainInput = z.strictObject({
  assignment_ids: ids,
  window_start_at: futureTime,
  window_end_at: timestamp,
  preview_token: z.string().length(64).optional(),
})
export type Rain = z.infer<typeof rainInput>
