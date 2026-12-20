import { ownerSession } from '../session.js'
let authenticated: Awaited<ReturnType<typeof ownerSession>>
import { once } from 'node:events'
import type { Server } from 'node:http'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { migrate } from '../../database/runner.js'
import { createApp } from '../../server/src/app.js'
import { pool, withTx } from '../../server/src/lib/db.js'
import { getBookingFields, insertBookings, insertNotices } from '../../server/src/modules/intake/repo.js'

let server: Server
let baseUrl: string

beforeAll(async () => {
  server = createApp().listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Expected a TCP address.')
  baseUrl = `http://127.0.0.1:${address.port}/api`
  authenticated = await ownerSession(baseUrl)
})

afterAll(async () => {
  if (server?.listening) await server[Symbol.asyncDispose]()
})

async function request(path: string, body?: unknown, method = 'POST') {
  const response = await authenticated(baseUrl + path, body === undefined ? undefined : {
    method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })
  return { status: response.status, body: await response.json() }
}

test('visitors start on About and signed-in staff keep the dashboard at the root', async () => {
  const root = new URL('/', baseUrl).href
  const visitor = await fetch(root)
  expect(visitor.url).toBe(root + 'about')
  expect(await visitor.text()).toContain('href="/login"')
  const staff = await authenticated(root)
  expect(staff.url).toBe(root)
  expect(await staff.text()).toContain('src="/app.js"')
  expect((await fetch(baseUrl + '/farmers')).status).toBe(401)
})

test('the health endpoint checks PostgreSQL and uses the system clock', async () => {
  const before = Date.now()
  const health = await request('/health')
  expect(health.status).toBe(200)
  expect(health.body).toMatchObject({ ok: true, db: true, mode: 'live' })
  const time = Date.parse(health.body.now)
  expect(time).toBeGreaterThanOrEqual(before)
  expect(time).toBeLessThanOrEqual(Date.now())
})

test('migrations can be repeated without populating the intake tables', async () => {
  expect(await withTx(migrate)).toEqual([])
  const results = await pool.query(`
    SELECT (SELECT count(*) FROM villages) + (SELECT count(*) FROM farmers)
         + (SELECT count(*) FROM fields) + (SELECT count(*) FROM requests)
         + (SELECT count(*) FROM bookings) + (SELECT count(*) FROM outbox) AS records
  `)
  expect(results.rows[0].records).toBe('0')
})

test('health distinguishes an incomplete schema from a failed connection', async () => {
  await pool.query('ALTER TABLE requests RENAME TO unavailable_requests')
  try {
    const health = await request('/health')
    expect(health.status).toBe(503)
    expect(health.body).toMatchObject({ ok: false, db: true })
  } finally {
    await pool.query('ALTER TABLE unavailable_requests RENAME TO requests')
  }
})

test('the batch queries execute against the real schema without manufacturing rows', async () => {
  await withTx(async (tx) => {
    expect((await getBookingFields(tx, [])).size).toBe(0)
    expect(await insertBookings(tx, [])).toEqual([])
    await insertNotices(tx, [])
    expect((await tx.query('SELECT id FROM bookings')).rowCount).toBe(0)
    expect((await tx.query('SELECT id FROM outbox')).rowCount).toBe(0)
  })
})

test.each([
  '/villages', '/farmers', '/requests', '/requests?state=OPEN', '/requests?state=LINKED', '/outbox',
])('GET %s returns an empty list on a fresh database', async (path) => {
  expect(await request(path)).toEqual({ status: 200, body: { items: [] } })
})

test.each(['/requests', '/villages', '/farmers', '/fields'])('POST %s rejects missing fields', async (path) => {
  const result = await request(path, {})
  expect(result.status).toBe(400)
  expect(result.body.code).toBe('INVALID_INPUT')
  expect(Object.keys(result.body.fields).length).toBeGreaterThan(0)
})

test('malformed URLs and invalid text return client errors', async () => {
  const malformed = await request('/requests/%XX/bookings', {})
  expect(malformed.status).toBe(400)
  expect(malformed.body.code).toBe('INVALID_URL')
  expect((await request('/farmers?q=%00')).status).toBe(400)
  expect((await request('/outbox?booking_id=0')).status).toBe(400)
  expect((await request('/requests?state=')).status).toBe(400)
  expect((await request('/requests?id=0')).status).toBe(400)
})

test('malformed JSON and unsupported character sets keep the API error format', async () => {
  const malformed = await authenticated(baseUrl + '/requests', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{',
  })
  expect(malformed.status).toBe(400)
  expect(await malformed.json()).toMatchObject({ code: 'INVALID_BODY', fields: {} })
  const unsupported = await authenticated(baseUrl + '/requests', {
    method: 'POST', headers: { 'Content-Type': 'application/json; charset=us-ascii' }, body: '{}',
  })
  expect(unsupported.status).toBe(415)
  expect(await unsupported.json()).toMatchObject({ code: 'INVALID_BODY' })
})

test('a failed transaction rolls back schema changes and returns the connection', async () => {
  const failure = withTx(async (tx) => {
    await tx.query('ALTER TABLE requests RENAME TO uncommitted_requests')
    await tx.query('SELECT id FROM requests')
  })
  await expect(failure).rejects.toMatchObject({ code: '42P01' })
  expect(await request('/requests')).toEqual({ status: 200, body: { items: [] } })
})

test('field and finance routes share the intake app and migrated schema', async () => {
  for (const path of ['/invoices', '/reports/dues?as_of=2026-12-19', '/jobs?operator_id=1&day=2026-12-19']) {
    expect(await request(path)).toEqual({ status: 200, body: { items: [] } })
  }
  const missing = await request('/assignments/1/start', { meter_start: '0' })
  expect(missing.status).toBe(404)
  expect(missing.body).toMatchObject({ code: 'NOT_FOUND', fields: {} })
  expect((await request('/invoices/1/payments', {})).status).toBe(400)
})

test('village pins use paired coordinates and can be added, corrected or removed', async () => {
  const village = { name: 'East', zone: 'SAN' }
  const point = { district: 'Indore', latitude: 22.72, longitude: 75.86 }
  expect((await request('/villages', { ...village, latitude: 22 })).status).toBe(400)
  const saved = await request('/villages', { ...village, ...point })
  expect(saved.status).toBe(201)
  expect(saved.body).toMatchObject(point)
  const path = '/villages/' + saved.body.id + '/location'
  expect((await request(path, { ...point, longitude: 181 }, 'PUT')).status).toBe(400)
  expect((await request('/villages')).body.items).toEqual([saved.body])
  const change = await request(path, { ...point, latitude: 0 }, 'PUT')
  expect(change.body).toMatchObject({ ...village, latitude: 0, longitude: 75.86 })
  const clear = await request(path, {}, 'PUT')
  expect(clear.body).toMatchObject({ ...village, latitude: null, longitude: null })
  await pool.query('DELETE FROM villages WHERE id=$1', [saved.body.id])
})
