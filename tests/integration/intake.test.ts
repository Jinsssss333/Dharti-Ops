import { once } from 'node:events'
import type { Server } from 'node:http'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import { migrate, seed } from '../../database/runner.js'
import { createApp } from '../../server/src/app.js'
import { demoStart } from '../../server/src/lib/config.js'
import { pool, withTx } from '../../server/src/lib/db.js'
import { seedRush } from '../../server/src/modules/intake/service.js'

let server: Server
let baseUrl: string

beforeAll(async () => {
  server = createApp().listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Expected a TCP address.')
  baseUrl = `http://127.0.0.1:${address.port}/api`
})

afterAll(async () => {
  if (server?.listening) await server[Symbol.asyncDispose]()
})

async function request(path: string, body?: unknown) {
  const response = await fetch(baseUrl + path, body === undefined ? undefined : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })
  return { status: response.status, body: await response.json() }
}

const phone = '0000000001'
const windowTimes = {
  window_start_at: '2026-06-19T08:00:00+05:30',
  window_end_at: '2026-06-19T18:00:00+05:30',
}

async function rotavator() {
  const farmers = await request('/farmers?q=' + phone)
  const farmer = farmers.body.items[0]
  const field = farmer.fields[0]
  expect(field.acres).toBe('7.5000')
  return { farmer_id: farmer.id, field_id: field.id, service: 'ROTAVATOR', ...windowTimes }
}

test('health, seeds and API actions use the same demo clock', async () => {
  const health = await request('/health')
  expect(health.status).toBe(200)
  expect(health.body).toEqual({ ok: true, db: true, mode: 'demo', now: demoStart.toISOString() })
  const seeded = await pool.query('SELECT DISTINCT created_at FROM fields')
  expect(seeded.rows).toEqual([{ created_at: demoStart }])
  const { body } = await request('/requests', { source: 'VOICE', phone, transcript: 'Need a tractor' })
  const open = await request('/requests?state=OPEN')
  expect(open.body.items).toContainEqual(expect.objectContaining({ id: body.id, created_at: health.body.now }))
})

test('health reports a failed database check with a 503', async () => {
  const query = vi.spyOn(pool, 'query').mockRejectedValueOnce(new Error('Database unavailable'))
  try {
    const response = await request('/health')
    expect(response.status).toBe(503)
    expect(response.body).toMatchObject({ ok: false, db: false })
  } finally {
    query.mockRestore()
  }
})

test('malformed URLs, unsupported encodings and invalid text return client errors', async () => {
  const malformed = await request('/requests/%XX/bookings', {})
  expect(malformed.status).toBe(400)
  expect(malformed.body.code).toBe('INVALID_URL')
  expect((await request('/farmers?q=%00')).status).toBe(400)
  const badText = await request('/requests', { source: 'VOICE', phone, transcript: 'a\0b' })
  expect(badText.status).toBe(400)
  expect(badText.body.fields.transcript).toBeDefined()

  const unsupported = await fetch(baseUrl + '/requests', {
    method: 'POST', headers: { 'Content-Type': 'application/json; charset=us-ascii' }, body: '{}',
  })
  expect(unsupported.status).toBe(415)
  expect(await unsupported.json()).toMatchObject({ code: 'INVALID_BODY' })
})

test('invalid windows and unexpected price fields fail before the booking is saved', async () => {
  const { body } = await request('/requests', { source: 'CALL', phone })
  const path = `/requests/${body.id}/bookings`
  const row = await rotavator()
  for (const window_start_at of ['0000-01-01T00:00:00Z', '2026-06-19T08:00:00+21:45']) {
    const invalid = await request(path, { rows: [{ ...row, window_start_at }] })
    expect(invalid.status).toBe(400)
    expect(invalid.body.fields['rows.0.window_start_at']).toBeDefined()
  }
  expect((await request(path, { rows: [{ ...row, rate_p: 1 }] })).status).toBe(400)
  expect((await request(path, { rows: [{ ...row, agreed_rate_p: 85000 }] })).status).toBe(422)
  expect((await request(path, { rows: [{ ...row, window_end_at: row.window_start_at }] })).status).toBe(422)
  expect((await request(path, { rows: [row, row] })).status).toBe(422)
  expect((await request(path, { rows: [row] })).status).toBe(201)
})

test('phone lookup tolerates formatting and the field stores its original bigha conversion', async () => {
  const { body: { items: villages } } = await request('/villages')
  const village_id = villages[0].id
  const contact = { name: 'Sample Farm', phone: '+91 (000) 333-4444', village_id }
  const { body: farmer } = await request('/farmers', contact)
  const field = { farmer_id: farmer.id, village_id, label: 'West', input_qty: '12', input_unit: 'BIGHA', crop: 'Maize' }
  const created = await request('/fields', field)
  expect(created.status).toBe(201)
  expect(created.body).toMatchObject({ acres: '7.5000', applied_factor: '0.62500000' })
  const lookup = await request('/farmers?q=0003334444')
  expect(lookup.body.items).toHaveLength(1)
  expect(lookup.body.items[0]).toMatchObject({ ...contact, fields: [created.body] })

  const noFactor = { ...field, village_id: villages[1].id }
  expect((await request('/fields', noFactor)).status).toBe(422)
  const direct = await request('/fields', { ...noFactor, input_unit: 'ACRE' })
  expect(direct.body).toMatchObject({ acres: '12.0000', applied_factor: '1.00000000' })
})

test('repeating migrations and seeds preserves entered records and distinct shared-phone farmers', async () => {
  const before = await pool.query('SELECT id FROM fields ORDER BY id')
  const villages = await request('/villages')
  expect(villages.body.items).toHaveLength(40)
  const village_id = villages.body.items[0].id
  const created = await request('/farmers', { name: 'Demo Farmer 01', phone, village_id })
  expect(created.status).toBe(201)
  expect(await withTx(migrate)).toEqual([])
  await withTx(seed)
  const farmers = await request('/farmers?q=' + phone)
  expect(farmers.body.items).toHaveLength(2)
  expect(farmers.body.items[1]).toMatchObject({ id: created.body.id, fields: [] })
  const after = await pool.query('SELECT id FROM fields ORDER BY id')
  expect(after.rows).toEqual(before.rows)
})

test('a request key replays one missed call and rejects changed data', async () => {
  const input = { source: 'MISSED', phone, batch_key: 'desk-call-1' }
  const created = await request('/requests', input)
  expect(created.status).toBe(201)
  expect(created.body.state).toBe('OPEN')
  const replay = await request('/requests', input)
  expect(replay).toEqual({ status: 200, body: created.body })
  const conflict = await request('/requests', { ...input, source: 'VOICE' })
  expect(conflict.status).toBe(409)
  expect(conflict.body.code).toBe('BATCH_KEY_CONFLICT')
})

test('concurrent submissions link a missed call once and write one pending-time receipt', async () => {
  const missed = await request('/requests', { source: 'MISSED', phone })
  const path = `/requests/${missed.body.id}/bookings`
  const input = { rows: [await rotavator()] }
  const results = await Promise.all([request(path, input), request(path, input)])
  expect(results.map(({ status }) => status).sort()).toEqual([201, 409])
  const booking = results.find(({ status }) => status === 201)!.body.items[0]
  expect(booking).toMatchObject({ status: 'QUEUED', rate_p: 100000 })
  const outbox = await request(`/outbox?booking_id=${booking.id}`)
  expect(outbox.body.items).toHaveLength(1)
  expect(outbox.body.items[0]).toMatchObject({ kind: 'RECEIVED', body: expect.stringContaining('still pending') })
  const linked = await request('/requests?state=LINKED')
  expect(linked.body.items).toContainEqual(expect.objectContaining({ id: missed.body.id }))
})

test('an invalid group member leaves the request open with no bookings', async () => {
  const group = await request('/requests', { source: 'GROUP', phone })
  const row = await rotavator()
  const failed = await request(`/requests/${group.body.id}/bookings`, {
    rows: [row, { ...row, farmer_id: 2147483647, service: 'DRILL' }],
  })
  expect(failed.status).toBe(422)
  expect(failed.body.fields['rows.1.field_id']).toBeDefined()
  const saved = await pool.query(
    `SELECT r.state, count(b.id)::integer AS bookings
     FROM requests r LEFT JOIN bookings b ON b.request_id = r.id WHERE r.id = $1 GROUP BY r.id`,
    [group.body.id],
  )
  expect(saved.rows[0]).toEqual({ state: 'OPEN', bookings: 0 })
})

test('concurrent Rain Rush calls return the same 20 bookings', async () => {
  const load = () => withTx((tx) => seedRush(tx, '2026-06-20'))
  const [first, second] = await Promise.all([load(), load()])
  expect(new Set(first).size).toBe(20)
  expect(second).toEqual(first)
})
