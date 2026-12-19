import { once } from 'node:events'
import type { Server } from 'node:http'
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import { createApp } from '../../server/src/app.js'
import { pool } from '../../server/src/lib/db.js'
import type { Proposal } from '../../server/src/modules/dispatch/schemas.js'

let server: Server
let base: string
const day = '2090-01-02'
const at = (time: string) => day + 'T' + time + ':00+05:30'
const newWindow = { window_start_at: at('12:00'), window_end_at: at('17:00') }

beforeAll(async () => {
  server = createApp().listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw Error('Expected TCP address')
  base = 'http://127.0.0.1:' + address.port + '/api'
})
afterAll(async () => {
  if (server?.listening) await server[Symbol.asyncDispose]()
})
afterEach(() => {
  vi.useRealTimers()
})

async function api(path: string, body?: unknown, status = 200) {
  const response = await fetch(
    base + path,
    body === undefined
      ? undefined
      : {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
  )
  const result = await response.json()
  expect(response.status, JSON.stringify(result)).toBe(status)
  return result
}

beforeEach(async () => {
  await pool.query(`
    TRUNCATE villages,assets,operators,requests,travel,media RESTART IDENTITY CASCADE;
    INSERT INTO villages(name,zone) VALUES ('West','SAN');
    INSERT INTO farmers(name,phone,village_id) VALUES ('Farmer','1234567890',1);
    INSERT INTO fields(farmer_id,village_id,label,input_qty,input_unit,applied_factor,acres,crop)
      VALUES (1,1,'North',5,'ACRE',1,5,'Rice');
    INSERT INTO requests(source,phone) SELECT 'CALL','1234567890' FROM generate_series(1,3);
    INSERT INTO bookings(request_id,farmer_id,field_id,service,requested_at,window_start_at,window_end_at,crop,rate_p,unit,agreed_acres,status)
      SELECT id,1,1,'ROTAVATOR',now(),'2090-01-02 06:00+05:30','2090-01-02 18:00+05:30','Rice',100000,'HOUR',5,'QUEUED'
      FROM requests ORDER BY id;
    INSERT INTO assets(code,kind,home_zone) VALUES ('TR','TRACTOR','SAN'),('RV','ROTAVATOR','SAN');
    INSERT INTO operators(name,code,wage_hour_p,home_zone) VALUES ('Driver','OP',10000,'SAN');
    INSERT INTO travel VALUES ('SAN','SAN',15);
  `)
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(at('05:00')))
})

async function preview(booking_ids: number[], options: object = {}) {
  const input = { booking_ids, minutes: 60, earliest_at: at('06:00'), ...options }
  const { proposals, preview_token } = await api('/dispatch/preview', input)
  return { ...input, proposals: proposals as Proposal[], preview_token }
}

async function reserve(id: number, options: object = {}): Promise<number> {
  const saved = await api('/dispatch/confirm', await preview([id], options), 201)
  return saved.assignments[0].assignment_id
}

test('a blocked start requeues the same ticket exactly once and never releases the active crew', async () => {
  const first = await reserve(1)
  const second = await reserve(2)
  const original = (await pool.query('SELECT ticket,requested_at FROM bookings WHERE id=2')).rows[0]
  vi.setSystemTime(new Date(at('06:15')))
  await api('/assignments/' + first + '/start', { meter_start: '0' }, 201)
  vi.setSystemTime(new Date(at('07:30')))
  expect((await api('/assignments/' + second + '/start', { meter_start: '0' }, 409)).code).toBe('CREW_BUSY')
  await api('/dispatch/rain', { ...newWindow, assignment_ids: [first] }, 409)
  const move = { ...newWindow, assignment_ids: [second] }
  const { preview_token } = await api('/dispatch/rain', move)
  const committed = await api('/dispatch/rain', { ...move, preview_token })
  expect(committed.items).toMatchObject([{ id: 2, ticket: original.ticket, status: 'QUEUED' }])
  await api('/dispatch/rain', { ...move, preview_token }, 409)
  expect((await pool.query("SELECT booking_id FROM outbox WHERE kind='DELAYED'")).rows).toEqual([
    { booking_id: 2 },
  ])
  const board = await api('/dispatch?day=' + day)
  expect(board.reservations).toMatchObject([{ id: first, state: 'ACTIVE' }])
  expect(board.queue[0]).toMatchObject({
    id: 2,
    requested_at: original.requested_at.toISOString(),
    window_start_at: new Date(newWindow.window_start_at).toISOString(),
  })
})

test('travel blocking a replacement is rechecked at confirmation and prior work survives a missed slot', async () => {
  const old = await reserve(1)
  await pool.query(`
    UPDATE assignments SET state='INTERRUPTED';
    UPDATE bookings SET status='PAUSED' WHERE id=1;
    INSERT INTO segments(assignment_id,started_at,ended_at,meter_start,meter_end,acres,decision,acknowledged_at)
      SELECT id,start_at,end_at,0,1,2,'ACCEPTED',end_at FROM assignments`)
  const replacement = await reserve(1)
  const move = { ...newWindow, assignment_ids: [replacement] }
  vi.setSystemTime(new Date(at('07:30')))
  await api('/dispatch/rain', move, 409)
  await pool.query("UPDATE segments SET ended_at=ended_at+interval '10 minutes' WHERE assignment_id=$1", [
    old,
  ])
  const blocked = await api('/dispatch/rain', move)
  vi.setSystemTime(new Date(at('07:40')))
  await api('/dispatch/rain', { ...move, preview_token: blocked.preview_token }, 409)
  vi.setSystemTime(new Date(at('08:31')))
  const missed = await api('/dispatch/rain', move)
  const saved = await api('/dispatch/rain', { ...move, preview_token: missed.preview_token })
  expect(saved.items).toMatchObject([{ id: 1, status: 'PAUSED' }])
  expect((await api('/recovery')).paused[0].remaining_acres).toBe('3.0000')
})
