import { once } from 'node:events'
import type { Server } from 'node:http'
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import { createApp } from '../../server/src/app.js'
import { pool } from '../../server/src/lib/db.js'

let server: Server
let url: string
beforeAll(async () => {
  server = createApp().listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw Error('Expected TCP address')
  url = 'http://127.0.0.1:' + address.port + '/api'
})
afterAll(async () => {
  if (server?.listening) await server[Symbol.asyncDispose]()
})

async function request(path: string, body?: unknown) {
  const response = await fetch(
    url + path,
    body === undefined
      ? undefined
      : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
  )
  return { status: response.status, body: await response.json() }
}
const day = '2090-01-02'
const input = { booking_ids: [1], minutes: 60, earliest_at: day + 'T06:00:00+05:30' }
beforeEach(async () => {
  await pool.query(`
    TRUNCATE villages,assets,operators,requests,travel RESTART IDENTITY CASCADE;
    INSERT INTO villages(name,zone) VALUES ('West','SAN');
    INSERT INTO farmers(name,phone,village_id) VALUES ('Farmer','123',1);
    INSERT INTO fields(farmer_id,village_id,label,input_qty,input_unit,applied_factor,acres,crop)
      VALUES (1,1,'North',5,'ACRE',1,5,'Rice');
    INSERT INTO requests(source,phone) SELECT 'CALL','123' FROM generate_series(1,3);
    INSERT INTO bookings(request_id,farmer_id,field_id,service,requested_at,window_start_at,window_end_at,crop,rate_p,unit,agreed_acres,status)
      SELECT id,1,1,'ROTAVATOR',now(),'2090-01-02 06:00+05:30','2090-01-02 18:00+05:30','Rice',100000,'HOUR',5,'QUEUED'
      FROM requests ORDER BY id;
    INSERT INTO assets(code,kind,home_zone) VALUES ('TR','TRACTOR','SAN'),('RV','ROTAVATOR','SAN');
    INSERT INTO operators(name,code,wage_hour_p,home_zone) VALUES ('Driver','OP',10000,'SAN');
    INSERT INTO travel VALUES ('SAN','SAN',15);
  `)
})
async function proposal(options: object = input) {
  const result = await request('/dispatch/preview', options)
  expect(result.status).toBe(200)
  const { proposals, preview_token } = result.body
  return { ...options, proposals, preview_token }
}

test('two desks competing for one crew commit exactly one assignment and notice', async () => {
  const a = await proposal()
  expect(a.proposals[0]).toMatchObject({
    power_id: 1,
    implement_id: 2,
    operator_id: 1,
    start_at: '2090-01-02T00:45:00.000Z',
  })
  const b = await proposal({ ...input, booking_ids: [2], override_actor: 'Desk', override_reason: 'Urgent' })
  const responses = await Promise.all([a, b].map((p) => request('/dispatch/confirm', p)))
  expect(responses.map((r) => r.status).sort()).toEqual([201, 409])
  expect(responses.find((r) => r.status === 409)?.body.code).toBe('SLOT_CONFLICT')
  const saved = responses.find((r) => r.status === 201)?.body
  expect(saved.remaining).toBe(2)
  const board = await request('/dispatch?day=' + day)
  expect(board.body.reservations).toMatchObject([{ id: saved.assignments[0].assignment_id }])
  expect((await pool.query('SELECT kind FROM outbox')).rows).toEqual([{ kind: 'CONFIRMED' }])
  expect((await proposal({ ...input, booking_ids: [1, 2, 3] })).proposals[0].start_at).toBe(
    '2090-01-02T02:00:00.000Z',
  )
})

test('FIFO, crew changes and invalid inputs cannot be bypassed', async () => {
  expect((await proposal({ ...input, booking_ids: [2] })).proposals).toEqual([])
  expect((await request('/dispatch/preview', { ...input, override_actor: 'Desk' })).status).toBe(400)
  const a = await proposal()
  a.proposals[0].power_id = 2
  expect((await request('/dispatch/confirm', a)).status).toBe(409)
  const b = await proposal()
  await pool.query('UPDATE operators SET available=false')
  expect((await request('/dispatch/confirm', b)).status).toBe(409)
  expect((await pool.query('SELECT * FROM assignments')).rows).toEqual([])
})

test('one simultaneous wave uses distinct crews and leaves excess tickets queued', async () => {
  await pool.query(`
    INSERT INTO assets(code,kind,home_zone) VALUES ('TR2','TRACTOR','SAN'),('RV2','ROTAVATOR','SAN');
    INSERT INTO operators(name,code,wage_hour_p,home_zone) VALUES ('Driver2','OP2',10000,'SAN')`)
  const wave = await proposal({ ...input, booking_ids: [3, 2, 1] })
  expect(wave.proposals).toMatchObject([
    { booking_id: 1, power_id: 1, implement_id: 2, operator_id: 1 },
    { booking_id: 2, power_id: 3, implement_id: 4, operator_id: 2 },
  ])
  expect((await request('/dispatch/confirm', wave)).body.remaining).toBe(1)
})
