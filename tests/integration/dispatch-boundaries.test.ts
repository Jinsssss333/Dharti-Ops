import { once } from 'node:events'
import type { Server } from 'node:http'
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import { createApp } from '../../server/src/app.js'
import { pool, withTx } from '../../server/src/lib/db.js'
import { migrate } from '../../database/runner.js'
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

test('free counts require travel and at least one minute of work before close', async () => {
  await reserve(1, { earliest_at: at('16:50') })
  const board = await api('/dispatch?day=' + day)
  expect(board.free_counts).toMatchObject({ TRACTOR: 0, ROTAVATOR: 0, operators: 0 })
  expect(board.unavailable_reasons).toHaveLength(3)
  expect((await preview([2], { minutes: 1 })).proposals).toEqual([])

  await pool.query("UPDATE assignments SET end_at=end_at-interval '6 minutes'")
  expect((await api('/dispatch?day=' + day)).free_counts).toMatchObject({
    TRACTOR: 1, ROTAVATOR: 1, operators: 1,
  })
  expect((await preview([2], { minutes: 1 })).proposals[0].end_at).toBe(new Date(at('18:00')).toISOString())
})

test('travel includes late work from the previous date and the next commitment', async () => {
  await reserve(1)
  await pool.query(`
    UPDATE assignments SET state='FINISHED',zone='DEP',
      start_at='2090-01-01 17:00+05:30',end_at='2090-01-01 18:00+05:30';
    INSERT INTO segments(assignment_id,started_at,ended_at,meter_start,meter_end,acres,decision,acknowledged_at)
      SELECT id,start_at,'2090-01-02 05:50+05:30',0,1,5,'ACCEPTED',end_at FROM assignments;
    UPDATE bookings SET status='COMPLETED' WHERE id=1`)
  // The unconfigured DEP → SAN trip takes 45 minutes, beyond the 06:15 home arrival.
  expect((await preview([2])).proposals[0].start_at).toBe(new Date(at('06:35')).toISOString())
  await reserve(2)
  await pool.query(`UPDATE assignments SET zone='DEP',start_at='2090-01-02 18:15+05:30',
    end_at='2090-01-02 19:15+05:30' WHERE booking_id=2`)
  expect((await preview([3], { earliest_at: at('16:31') })).proposals).toEqual([])
  expect((await preview([3], { earliest_at: at('16:30') })).proposals).toHaveLength(1)
})

test('the booking retains the override actor and reason through a delay', async () => {
  const override = { override_actor: 'Desk', override_reason: 'Urgent field work' }
  const assignment = await reserve(2, override)
  const move = { ...newWindow, assignment_ids: [assignment] }
  const { preview_token } = await api('/dispatch/rain', move)
  await api('/dispatch/rain', { ...move, preview_token })
  const saved = await pool.query('SELECT override_actor,override_reason FROM bookings WHERE id=2')
  expect(saved.rows).toEqual([override])
})

test('five drills serve five of twenty eligible requests and leave fifteen waiting', async () => {
  await pool.query(`
    INSERT INTO requests(source,phone) SELECT 'CALL','1234567890' FROM generate_series(1,17);
    INSERT INTO bookings(request_id,farmer_id,field_id,service,requested_at,window_start_at,
      window_end_at,crop,rate_p,unit,agreed_acres,status)
      SELECT r.id,1,1,'DRILL',b.requested_at,b.window_start_at,b.window_end_at,'Rice',90000,'ACRE',5,'QUEUED'
      FROM requests r JOIN bookings b ON b.id=1 WHERE r.id>3 ORDER BY r.id;
    UPDATE bookings SET service='DRILL',unit='ACRE',rate_p=90000 WHERE id<=3;
    INSERT INTO assets(code,kind,home_zone) SELECT 'TR'||n,'TRACTOR','SAN' FROM generate_series(2,8) n;
    INSERT INTO assets(code,kind,home_zone) SELECT 'DR'||n,'DRILL','SAN' FROM generate_series(1,5) n;
    INSERT INTO operators(name,code,wage_hour_p,home_zone)
      SELECT 'Driver'||n,'OP'||n,10000,'SAN' FROM generate_series(2,8) n`)
  const wave = await preview(Array.from({ length: 20 }, (_, i) => i + 1))
  expect(wave.proposals.map((p) => p.booking_id)).toEqual([1, 2, 3, 4, 5])
  const saved = await api('/dispatch/confirm', wave, 201)
  expect(saved.remaining).toBe(15)
  const crews = await pool.query(`
    SELECT count(DISTINCT a.power_id)::int AS tractors, count(DISTINCT a.implement_id)::int AS drills,
      count(DISTINCT a.operator_id)::int AS drivers, count(DISTINCT a.start_at)::int AS starts
    FROM assignments a JOIN assets m ON m.id=a.implement_id WHERE m.kind='DRILL'`)
  expect(crews.rows[0]).toEqual({ tractors: 5, drills: 5, drivers: 5, starts: 1 })
})

test('shared phone search distinguishes farmers and a bad group row leaves no tickets', async () => {
  const phone = '1234567890'
  const other = await api('/farmers', { name: 'Second farmer', phone, village_id: 1 }, 201)
  const matches = await api('/farmers?q=' + phone)
  expect(matches.items).toMatchObject([{ id: 1 }, { id: other.id }])
  const field = await api('/fields', {
    farmer_id: other.id, village_id: 1, label: 'South', input_qty: '3', input_unit: 'ACRE', crop: 'Rice',
  }, 201)
  const group = await api('/requests', { source: 'GROUP', phone }, 201)
  const path = '/requests/' + group.id + '/bookings'
  const row = { ...newWindow, farmer_id: 1, field_id: 1, service: 'DRILL' }
  const result = await api(path, { rows: [row, { ...row, field_id: field.id }] }, 422)
  expect(result.fields['rows.1.field_id']).toBeTruthy()
  expect((await api('/requests?id=' + group.id)).items).toMatchObject([{ state: 'OPEN', bookings: [] }])
  expect((await api('/outbox')).items).toEqual([])
  const saved = await api(path, { rows: [row, { ...row, farmer_id: other.id, field_id: field.id }] }, 201)
  expect(saved.items).toHaveLength(2)
  expect((await api('/outbox')).items).toHaveLength(2)
})

async function startFirstJob(laterBookings: number[] = []) {
  await pool.query("INSERT INTO media(storage_key,mime,bytes) VALUES ('proof','image/png',100)")
  const assignment = await reserve(1)
  for (const id of laterBookings) await reserve(id)
  vi.setSystemTime(new Date(at('06:15')))
  const job = await api('/assignments/' + assignment + '/start', { meter_start: '0' }, 201)
  vi.setSystemTime(new Date(at('07:15')))
  return '/segments/' + job.segment_id
}

const disputed = {
  meter_end: '1', stuck_min: 0, acres: '3', photo_id: 1, decision: 'DISPUTED', note: 'Check area',
}

test('accepting an area difference preserves the original finish and one paid balance', async () => {
  await pool.query('UPDATE bookings SET agreed_acres=7.5 WHERE id=1')
  const segment = await startFirstJob()
  const finish = segment + '/finish'
  expect(await api(finish, disputed)).toMatchObject({ status: 'DISPUTED', invoice_id: null })
  const accept = segment + '/accept'
  const ack = { note: 'Area checked', variance_confirmed: true }
  expect((await api(accept, { note: ack.note }, 422)).code).toBe('AREA_VARIANCE')
  const accepted = await api(accept, ack)
  expect(accepted).toMatchObject({ decision: 'ACCEPTED', status: 'COMPLETED', booking_id: 1 })
  expect(await api(accept, ack)).toEqual(accepted)
  const invoice = '/invoices/' + accepted.invoice_id
  await api(invoice + '/payments', { method: 'CASH', amount_p: 25000, payment_key: 'part' }, 201)
  // A later job has moved the meter. A retry must never write it back.
  await pool.query('UPDATE assets SET meter=2 WHERE id=1')
  expect(await api(finish, disputed)).toMatchObject({ status: 'COMPLETED', invoice_id: accepted.invoice_id })
  for (const change of [{ meter_end: '2' }, { acres: '4' }, { variance_confirmed: true }]) {
    expect((await api(finish, { ...disputed, ...change }, 409)).code).toBe('ALREADY_CLOSED')
  }
  expect((await pool.query('SELECT meter FROM assets WHERE id=1')).rows[0].meter).toBe('2.0000')
  expect((await api('/invoices?booking_id=1')).items).toHaveLength(1)
  expect(await api(invoice)).toMatchObject({ total_p: 100000, paid_p: 25000, due_p: 75000 })
})

test('upgrading an older accepted dispute permits the original retry but rejects changed readings', async () => {
  const segment = await startFirstJob()
  await api(segment + '/finish', disputed)
  const accepted = await api(segment + '/accept', { note: 'Checked', variance_confirmed: true })
  // Recreate the pre-006 schema, which kept only the combined confirmation flag.
  await pool.query(`
    ALTER TABLE segments DROP COLUMN finish_variance_confirmed;
    DELETE FROM schema_migrations WHERE filename='006_finish_variance.sql'`)
  expect((await api('/health', undefined, 503)).db).toBe(true)
  expect(await withTx(migrate)).toEqual(['006_finish_variance.sql'])
  expect((await api('/health')).ok).toBe(true)
  expect((await api(segment + '/finish', disputed)).invoice_id).toBe(accepted.invoice_id)
  await api(segment + '/finish', { ...disputed, meter_end: '3' }, 409)
})

test('a failed breakdown rolls back prior releases and notices, then a partial acceptance stays paused', async () => {
  const segment = await startFirstJob([2, 3])
  // Force the last release to conflict after the first delay notice has been written.
  await pool.query("UPDATE bookings SET status='CANCELLED' WHERE id=3")
  const report = { ...disputed, issue: 'Belt broke' }
  const path = segment + '/breakdown'
  expect((await api(path, report, 409)).code).toBe('SLOT_CONFLICT')
  expect((await pool.query('SELECT id FROM repairs')).rows).toEqual([])
  expect((await pool.query('SELECT condition,meter FROM assets WHERE id=1')).rows[0]).toEqual({
    condition: 'READY', meter: '0.0000',
  })
  expect((await pool.query('SELECT decision,ended_at FROM segments')).rows).toEqual([
    { decision: 'OPEN', ended_at: null },
  ])
  expect((await pool.query('SELECT state FROM assignments ORDER BY id')).rows).toEqual([
    { state: 'ACTIVE' }, { state: 'RESERVED' }, { state: 'RESERVED' },
  ])
  expect((await pool.query("SELECT id FROM outbox WHERE kind='DELAYED'")).rows).toEqual([])
  await pool.query("UPDATE bookings SET status='CONFIRMED' WHERE id=3")
  expect(await api(path, report)).toMatchObject({ affected_count: 2, remaining_acres: '2.0000' })
  const ack = { note: 'Partial work confirmed' }
  const accepted = await api(segment + '/accept', ack)
  expect(accepted).toEqual({ decision: 'ACCEPTED', booking_id: 1, status: 'PAUSED', invoice_id: null })
  expect(await api(segment + '/accept', ack)).toEqual(accepted)
})
