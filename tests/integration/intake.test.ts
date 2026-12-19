import { once } from 'node:events'
import type { Server } from 'node:http'
import { afterAll, beforeAll, expect, test } from 'vitest'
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

test('repeating migrations and seeds preserves entered records and distinct shared-phone farmers', async () => {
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
  expect((await pool.query('SELECT id FROM fields')).rowCount).toBe(20)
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
