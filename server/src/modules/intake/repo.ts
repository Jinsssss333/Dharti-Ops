import type { z } from 'zod'
import { now } from '../../lib/clock.js'
import { pool, withTx } from '../../lib/db.js'
import { ApiError } from '../../lib/errors.js'
import type { fieldInput, farmerInput, requestInput, villageInput } from './schemas.js'

export async function listVillages() {
  const result = await pool.query('SELECT id, name, zone, factor FROM villages ORDER BY name, id')
  return result.rows
}

export async function createVillage(input: z.infer<typeof villageInput>) {
  const result = await pool.query(
    `INSERT INTO villages (name, zone, factor, created_at) VALUES ($1, $2, $3, $4)
     ON CONFLICT (name) DO NOTHING RETURNING id, name, zone, factor`,
    [input.name, input.zone, input.factor, now()],
  )
  if (!result.rowCount) throw new ApiError(409, 'VILLAGE_EXISTS', 'A village with this name already exists.')
  return result.rows[0]
}

export async function listRequests(state?: string) {
  const result = await pool.query(
    `SELECT id, source, phone, transcript, farmer_id, state, group_name, batch_key, created_at
     FROM requests WHERE ($1::text IS NULL OR state = $1) ORDER BY created_at, id`,
    [state],
  )
  return result.rows
}

export async function createRequest(input: z.infer<typeof requestInput>) {
  return withTx(async (tx) => {
    const values = [input.source, input.phone, input.transcript ?? null, input.group_name ?? null, input.batch_key ?? null]
    const added = await tx.query(
      `INSERT INTO requests (source, phone, transcript, group_name, batch_key, created_at)
       VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (batch_key) DO NOTHING RETURNING id, state`,
      [...values, now()],
    )
    if (added.rows[0]) return { request: added.rows[0], replay: false }

    const existing = await tx.query(
      `SELECT id, state FROM requests WHERE batch_key = $5 AND source = $1 AND phone = $2
       AND transcript IS NOT DISTINCT FROM $3 AND group_name IS NOT DISTINCT FROM $4`,
      values,
    )
    if (!existing.rows[0]) throw new ApiError(409, 'BATCH_KEY_CONFLICT', 'This batch key already belongs to a different request.')
    return { request: existing.rows[0], replay: true }
  })
}

export async function listFarmers(search: string) {
  // Keep the entered formatting for display, but match phone digits across punctuation.
  const digits = /^[+\d ()-]+$/.test(search) ? search.replace(/\D/g, '') : ''
  const result = await pool.query(
    `SELECT f.id, f.name, f.phone, f.village_id, v.name AS village_name,
       COALESCE((
         SELECT jsonb_agg(to_jsonb(p) || jsonb_build_object(
           'input_qty', p.input_qty::text, 'applied_factor', p.applied_factor::text, 'acres', p.acres::text
         ) ORDER BY p.id)
         FROM fields p WHERE p.farmer_id = f.id
       ), '[]'::jsonb) AS fields
     FROM farmers f JOIN villages v ON v.id = f.village_id
     WHERE strpos(lower(f.name), lower($1)) > 0
        OR strpos(regexp_replace(f.phone, '[^0-9]', '', 'g'), $2) > 0
     ORDER BY f.name, f.id`,
    [search, digits || null],
  )
  return result.rows
}

export async function createFarmer(input: z.infer<typeof farmerInput>) {
  const result = await pool.query(
    `INSERT INTO farmers (name, phone, village_id, created_at)
     SELECT $1, $2, id, $4 FROM villages WHERE id = $3
     RETURNING id, name, phone, village_id`,
    [input.name, input.phone, input.village_id, now()],
  )
  if (!result.rows[0]) throw new ApiError(404, 'VILLAGE_NOT_FOUND', 'Village not found.')
  return result.rows[0]
}

export async function createField(input: z.infer<typeof fieldInput>) {
  return withTx(async (tx) => {
    const farmer = await tx.query('SELECT id FROM farmers WHERE id = $1', [input.farmer_id])
    if (!farmer.rowCount) throw new ApiError(404, 'FARMER_NOT_FOUND', 'Farmer not found.')

    const conversion = await tx.query<{ factor: string | null; acres: string | null }>(
      `SELECT factor, round($2::numeric * factor, 4) AS acres
       FROM (SELECT CASE WHEN $3 = 'ACRE' THEN 1 ELSE factor END AS factor FROM villages WHERE id = $1) v`,
      [input.village_id, input.input_qty, input.input_unit],
    )
    const measurement = conversion.rows[0]
    if (!measurement) throw new ApiError(404, 'VILLAGE_NOT_FOUND', 'Village not found.')
    if (measurement.factor === null || measurement.acres === null) {
      throw new ApiError(422, 'CONVERSION_UNAVAILABLE', 'Enter the field area directly in acres.', { input_unit: 'Use ACRE for this village.' })
    }
    if (Number(measurement.acres) <= 0 || Number(measurement.acres) >= 100000000) {
      throw new ApiError(422, 'AREA_OUT_OF_RANGE', 'The converted area is outside the supported range.')
    }

    const result = await tx.query(
      `INSERT INTO fields (farmer_id, village_id, label, input_qty, input_unit, applied_factor, acres, crop, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       RETURNING id, farmer_id, village_id, label, input_qty, input_unit, applied_factor, acres, crop`,
      [input.farmer_id, input.village_id, input.label, input.input_qty, input.input_unit, measurement.factor, measurement.acres, input.crop, now()],
    )
    return result.rows[0]
  })
}
