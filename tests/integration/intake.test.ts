import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import test from 'node:test'
import pg from 'pg'
import '../../server/src/lib/config.js'

const testUrl = process.env.TEST_DATABASE_URL
if (!testUrl) throw new Error('Set TEST_DATABASE_URL to a dedicated, migrated and seeded PostgreSQL database.')

const demo = new pg.Client({ connectionString: process.env.DATABASE_URL })
const scratch = new pg.Client({ connectionString: testUrl })
const identify = `SELECT current_database() AS name,
                         (SELECT oid::text FROM pg_database WHERE datname = current_database()) AS oid,
                         pg_postmaster_start_time() AS started_at`
try {
  await demo.connect()
  await scratch.connect()
  const [demoIdentity, testIdentity] = await Promise.all([demo.query(identify), scratch.query(identify)])
  assert.notDeepEqual(testIdentity.rows[0], demoIdentity.rows[0], 'The test and demo databases must be separate.')
} finally {
  await Promise.all([demo.end(), scratch.end()])
}

process.env.DATABASE_URL = testUrl
const { createApp } = await import('../../server/src/app.js')
const { pool, withTx } = await import('../../server/src/lib/db.js')
const { seedRush } = await import('../../server/src/modules/intake/service.js')

test('intake creates one queued rotavator booking and rolls back an invalid group', async () => {
  const server = createApp().listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address === 'object')

  async function request(path: string, body?: unknown) {
    const response = await fetch(`http://127.0.0.1:${address.port}/api${path}`, body === undefined ? undefined : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })
    return { status: response.status, body: await response.json() }
  }

  try {
    const health = await request('/health')
    assert.equal(health.status, 200)
    assert.equal(health.body.db, true)

    const farmers = await request('/farmers?q=0000000001')
    const farmer = farmers.body.items[0]
    const field = farmer.fields[0]
    assert.equal(field.acres, '7.5000')

    const batch_key = randomUUID()
    const missedCall = await request('/requests', { source: 'MISSED', phone: farmer.phone, batch_key })
    assert.equal(missedCall.status, 201)
    assert.equal(missedCall.body.state, 'OPEN')
    const replay = await request('/requests', { source: 'MISSED', phone: farmer.phone, batch_key })
    assert.equal(replay.status, 200)
    assert.equal(replay.body.id, missedCall.body.id)

    const row = {
      farmer_id: farmer.id, field_id: field.id, service: 'ROTAVATOR',
      window_start_at: '2026-06-19T08:00:00+05:30',
      window_end_at: '2026-06-19T18:00:00+05:30',
    }
    const path = `/requests/${missedCall.body.id}/bookings`
    const [first, second] = await Promise.all([request(path, { rows: [row] }), request(path, { rows: [row] })])
    assert.deepEqual([first.status, second.status].sort(), [201, 409])
    const created = first.status === 201 ? first : second
    const booking = created.body.items[0]
    assert.equal(booking.status, 'QUEUED')
    assert.equal(booking.rate_p, 100000)
    const outbox = await request(`/outbox?booking_id=${booking.id}`)
    assert.equal(outbox.body.items.length, 1)
    assert.equal(outbox.body.items[0].kind, 'RECEIVED')
    assert.match(outbox.body.items[0].body, /Your time is still pending/)
    const linked = await request('/requests?state=LINKED')
    assert.ok(linked.body.items.some((item: { id: number }) => item.id === missedCall.body.id))

    const group = await request('/requests', { source: 'GROUP', phone: farmer.phone })
    assert.equal(group.status, 201)
    const failed = await request(`/requests/${group.body.id}/bookings`, {
      rows: [row, { ...row, farmer_id: 2147483647, service: 'DRILL' }],
    })
    assert.equal(failed.status, 422)
    assert.ok(failed.body.fields['rows.1.field_id'])
    const saved = await pool.query(
      `SELECT r.state, count(b.id)::integer AS bookings
       FROM requests r LEFT JOIN bookings b ON b.request_id = r.id WHERE r.id = $1 GROUP BY r.id`,
      [group.body.id],
    )
    assert.deepEqual(saved.rows[0], { state: 'OPEN', bookings: 0 })

    const rush = await withTx((tx) => seedRush(tx, '2026-06-20'))
    assert.equal(new Set(rush).size, 20)
    assert.deepEqual(await withTx((tx) => seedRush(tx, '2026-06-20')), rush)
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve())
    })
    await pool.end()
  }
})
