import { ownerSession } from '../session.js'
let authenticated: Awaited<ReturnType<typeof ownerSession>>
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
  const response = await authenticated(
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
    INSERT INTO farmers(name,phone,village_id) VALUES ('Farmer','9876543210',1);
    INSERT INTO fields(farmer_id,village_id,label,input_qty,input_unit,applied_factor,acres,crop)
      VALUES (1,1,'North',5,'ACRE',1,5,'Rice');
    INSERT INTO requests(source,phone) SELECT 'CALL','9876543210' FROM generate_series(1,3);
    INSERT INTO bookings(request_id,farmer_id,field_id,service,requested_at,window_start_at,window_end_at,crop,rate_p,unit,agreed_acres,status)
      SELECT id,1,1,'ROTAVATOR',now(),'2090-01-02 06:00+05:30','2090-01-02 18:00+05:30','Rice',100000,'HOUR',5,'QUEUED'
      FROM requests ORDER BY id;
    INSERT INTO assets(code,kind,home_zone) VALUES ('TR','TRACTOR','SAN'),('RV','ROTAVATOR','SAN');
    INSERT INTO operators(name,code,wage_hour_p,home_zone) VALUES ('Driver','OP',10000,'SAN');
    INSERT INTO travel VALUES ('SAN','SAN',15);
  `)
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(at('05:00')))
  authenticated = await ownerSession(base)
})

async function preview(booking_ids: number[], options: object = {}) {
  const input = { booking_ids, minutes: 60, earliest_at: new Date(Math.max(Date.now(), Date.parse(at('06:00')))).toISOString(), ...options }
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

test('free counts require enough time for travel and at least one minute of work', async () => {
  await reserve(1, { earliest_at: at('16:50') })
  const board = await api('/dispatch?day=' + day)
  expect(board.free_counts).toMatchObject({ TRACTOR: 0, ROTAVATOR: 0, operators: 0 })
  expect(board.unavailable_reasons).toHaveLength(3)
  expect((await preview([2], { minutes: 1 })).proposals).toEqual([])
  await pool.query('UPDATE assignments SET end_at=$1', [at('17:44')])
  expect((await api('/dispatch?day=' + day)).free_counts).toMatchObject({
    TRACTOR: 1,
    ROTAVATOR: 1,
    operators: 1,
  })
  expect((await preview([2], { minutes: 1 })).proposals[0].end_at).toBe(new Date(at('18:00')).toISOString())
  expect((await preview([2], { minutes: 2 })).proposals).toEqual([])
})

test('overnight work respects both the actual arrival and the next home departure', async () => {
  await reserve(1)
  await pool.query(`
    UPDATE bookings SET status='COMPLETED' WHERE id=1;
    UPDATE assignments SET state='FINISHED',zone='DEP',start_at='2090-01-01 17:00+05:30',end_at='2090-01-01 18:00+05:30';
    INSERT INTO segments(assignment_id,started_at,ended_at,meter_start,meter_end,acres,decision,acknowledged_at)
      SELECT id,start_at,'2090-01-02 05:55+05:30',0,1,2,'ACCEPTED',end_at FROM assignments;
    INSERT INTO travel VALUES ('DEP','SAN',30)`)
  vi.setSystemTime(new Date(at('06:00')))
  expect((await preview([2])).proposals[0]).toMatchObject({
    travel_min: 30,
    start_at: new Date(at('06:25')).toISOString(),
  })
  await pool.query("UPDATE segments SET ended_at='2090-01-01 18:00+05:30'")
  expect((await preview([2])).proposals[0]).toMatchObject({
    travel_min: 15,
    start_at: new Date(at('06:15')).toISOString(),
  })
})

test('following reservations enforce directional travel and allow an exact arrival', async () => {
  await reserve(1)
  await pool.query(`
    UPDATE assignments SET zone='DEP',start_at='2090-01-02 18:15+05:30',end_at='2090-01-02 19:15+05:30';
    INSERT INTO travel VALUES ('SAN','DEP',30),('DEP','SAN',15)`)
  const options = { earliest_at: at('17:00') }
  expect((await preview([2], { ...options, minutes: 46 })).proposals).toEqual([])
  expect((await preview([2], { ...options, minutes: 45 })).proposals).toHaveLength(1)
  await pool.query("UPDATE assignments SET start_at='2090-01-03 06:15+05:30',end_at='2090-01-03 07:15+05:30'")
  expect((await preview([2], options)).proposals).toHaveLength(1)
})

test('FIFO override records the confirmed actor and reason, surviving release and normal rebooking', async () => {
  const override = { override_actor: 'Desk A', override_reason: 'Time-sensitive field' }
  const proposed = await preview([2], override)
  await api('/dispatch/confirm', { ...proposed, override_actor: 'Desk B' }, 409)
  const audit = async () =>
    (await pool.query('SELECT override_actor,override_reason FROM bookings WHERE id=2')).rows[0]
  expect(await audit()).toEqual({ override_actor: null, override_reason: null })
  const saved = await api('/dispatch/confirm', proposed, 201)
  expect(await audit()).toEqual(override)
  const move = { ...newWindow, assignment_ids: [saved.assignments[0].assignment_id] }
  const { preview_token } = await api('/dispatch/rain', move)
  await api('/dispatch/rain', { ...move, preview_token })
  await reserve(1)
  await reserve(2)
  expect(await audit()).toEqual(override)
})

test('twenty intake tickets yield five distinct drill crews and fifteen waiting tickets', async () => {
  await pool.query(`
    UPDATE bookings SET status='CANCELLED';
    INSERT INTO assets(code,kind,home_zone) SELECT 'TR'||n,'TRACTOR','SAN' FROM generate_series(2,8) n;
    INSERT INTO assets(code,kind,home_zone) SELECT 'SD'||n,'DRILL','SAN' FROM generate_series(1,5) n;
    INSERT INTO operators(name,code,wage_hour_p,home_zone,available)
      SELECT 'Driver'||n,'OP'||n,10000,'SAN',n<=8 FROM generate_series(2,10) n;
    INSERT INTO fields(farmer_id,village_id,label,input_qty,input_unit,applied_factor,acres,crop)
      SELECT 1,1,'Plot '||n,2,'ACRE',1,2,'Rice' FROM generate_series(2,20) n`)
  const group = await api('/requests', { source: 'GROUP', phone: '9876543210' }, 201)
  const rows = Array.from({ length: 20 }, (_, i) => ({
    farmer_id: 1,
    field_id: i + 1,
    service: 'DRILL',
    window_start_at: at('06:00'),
    window_end_at: at('18:00'),
  }))
  const tickets = await api('/requests/' + group.id + '/bookings', { rows }, 201)
  const ids = tickets.items.map((b: { id: number }) => b.id).sort((a: number, b: number) => a - b)
  expect(ids).toHaveLength(20)
  expect((await api('/dispatch?day=' + day)).free_counts).toMatchObject({
    TRACTOR: 8,
    DRILL: 5,
    operators: 8,
  })
  const wave = await preview([...ids].reverse())
  expect(wave.proposals.map((p) => p.booking_id)).toEqual(ids.slice(0, 5))
  for (const key of ['power_id', 'implement_id', 'operator_id'] as const)
    expect(new Set(wave.proposals.map((p) => p[key])).size).toBe(5)
  expect(new Set(wave.proposals.map((p) => p.start_at)).size).toBe(1)
  const saved = await api('/dispatch/confirm', wave, 201)
  expect(saved.remaining).toBe(15)
  expect(saved.assignments).toHaveLength(5)
  expect(
    (
      await pool.query(`SELECT a.id FROM assignments a JOIN assets p ON p.id=a.power_id
    JOIN assets i ON i.id=a.implement_id JOIN operators o ON o.id=a.operator_id
    WHERE p.kind='TRACTOR' AND i.kind='DRILL' AND o.available AND a.state='RESERVED'`)
    ).rowCount,
  ).toBe(5)
  expect((await api('/dispatch?day=' + day)).queue).toHaveLength(15)
})

test('failure on the second breakdown notice rolls back the whole crew change', async () => {
  const first = await reserve(1)
  await reserve(2)
  await reserve(3)
  vi.setSystemTime(new Date(at('06:15')))
  const job = await api('/assignments/' + first + '/start', { meter_start: '0' }, 201)
  await pool.query(
    "ALTER TABLE outbox ADD CONSTRAINT force_failure CHECK (kind <> 'DELAYED' OR booking_id <> 3); INSERT INTO media(storage_key,mime,bytes) VALUES ('test','image/png',100)",
  )
  const path = '/segments/' + job.segment_id + '/breakdown'
  const report = {
    meter_end: '1',
    acres: '2',
    photo_id: 1,
    decision: 'ACCEPTED',
    note: 'Confirmed',
    issue: 'Belt',
  }
  try {
    await api(path, { ...report, stuck_min: 0 }, 500)
  } finally {
    await pool.query('ALTER TABLE outbox DROP CONSTRAINT force_failure')
  }
  expect((await pool.query('SELECT state FROM assignments ORDER BY id')).rows.map((r) => r.state)).toEqual([
    'ACTIVE',
    'RESERVED',
    'RESERVED',
  ])
  expect((await pool.query('SELECT status FROM bookings ORDER BY id')).rows.map((r) => r.status)).toEqual([
    'ACTIVE',
    'CONFIRMED',
    'CONFIRMED',
  ])
  expect((await pool.query('SELECT * FROM repairs')).rowCount).toBe(0)
  expect((await pool.query("SELECT * FROM outbox WHERE kind='DELAYED'")).rowCount).toBe(0)
  expect((await pool.query('SELECT * FROM assets WHERE id=1')).rows[0]).toMatchObject({
    condition: 'READY',
    meter: '0.0000',
  })
  expect((await pool.query('SELECT * FROM segments')).rows[0].ended_at).toBeNull()
  expect((await api(path, { ...report, stuck_min: 0 })).affected_count).toBe(2)
})

test('farmers and calls require Indian mobile numbers with an optional +91 prefix', async () => {
  for (const phone of ['12345', '1234567890', '987654321', '98765432101', '987654321x', '+449876543210', '919876543210']) {
    await api('/farmers', { name: 'Test', phone, village_id: 1 }, 400)
    await api('/requests', { source: 'CALL', phone }, 400)
  }
  for (const phone of ['6123456789', '+917123456789', '8123456789', '+919876543210']) {
    await api('/farmers', { name: 'Test', phone, village_id: 1 }, 201)
    await api('/requests', { source: 'CALL', phone }, 201)
  }
})

test('shared phone search distinguishes farmers and a bad group row leaves no tickets', async () => {
  const phone = '9876543210'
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

async function startFirstJob() {
  await pool.query("INSERT INTO media(storage_key,mime,bytes) VALUES ('proof','image/png',100)")
  const assignment = await reserve(1)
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

test('accepting disputed partial work leaves the booking paused without an invoice', async () => {
  const segment = await startFirstJob()
  const report = { ...disputed, issue: 'Belt broke' }
  expect(await api(segment + '/breakdown', report)).toMatchObject({ remaining_acres: '2.0000' })
  const ack = { note: 'Partial work confirmed' }
  const accepted = await api(segment + '/accept', ack)
  expect(accepted).toEqual({ decision: 'ACCEPTED', booking_id: 1, status: 'PAUSED', invoice_id: null })
  expect(await api(segment + '/accept', ack)).toEqual(accepted)
})
