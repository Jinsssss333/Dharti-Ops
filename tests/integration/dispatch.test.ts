import { once } from 'node:events'
import type { Server } from 'node:http'
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import { createApp } from '../../server/src/app.js'
import { pool, withTx } from '../../server/src/lib/db.js'
import { interruptCrew } from '../../server/src/modules/dispatch/service.js'
import { lockCalendar } from '../../server/src/modules/dispatch/locks.js'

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

async function reserve(id: number) {
  const result = await request('/dispatch/confirm', await proposal({ ...input, booking_ids: [id] }))
  expect(result.status).toBe(201)
  return result.body.assignments[0].assignment_id
}
const windowInput = {
  window_start_at: '2090-01-03T08:00:00+05:30',
  window_end_at: '2090-01-03T16:00:00+05:30',
}
test('rain rechecks the entire selection, rejects stale plans and preserves priority', async () => {
  const a = await reserve(1)
  const b = await reserve(2)
  const batch = { ...windowInput, assignment_ids: [a, b] }
  const preview = await request('/dispatch/rain', batch)
  expect(preview.body.assignments).toHaveLength(2)
  expect((await request('/bookings/2/cancel', { reason: 'Withdrawn' })).body.status).toBe('CANCELLED')
  expect(
    (await request('/dispatch/rain', { ...batch, preview_token: preview.body.preview_token })).status,
  ).toBe(409)
  const single = { ...windowInput, assignment_ids: [a] }
  const { preview_token } = (await request('/dispatch/rain', single)).body
  expect((await request('/dispatch/rain', { ...single, preview_token })).body.items).toMatchObject([
    { id: 1, status: 'QUEUED' },
  ])
  expect((await request('/dispatch?day=' + day)).body.queue.map((b: { id: number }) => b.id)).toEqual([1, 3])
  expect((await pool.query("SELECT * FROM outbox WHERE kind='DELAYED'")).rowCount).toBe(1)
})

test('an interrupted harvest retains acreage and can reserve a replacement after the repair releases later work', async () => {
  await pool.query(`
    UPDATE bookings SET service='HARVEST',unit='ACRE',rate_p=200000;
    INSERT INTO assets(code,kind,home_zone) VALUES ('CH1','COMBINE','SAN'),('CH2','COMBINE','SAN')`)
  const first = await reserve(1)
  await reserve(2)
  const repairId = await withTx(async (tx) => {
    await lockCalendar(tx)
    await tx.query('SELECT id FROM bookings ORDER BY id FOR UPDATE')
    await tx.query("UPDATE assets SET condition='BROKEN' WHERE code='CH1'")
    await tx.query("UPDATE bookings SET status='ACTIVE' WHERE id=1")
    await tx.query("UPDATE assignments SET state='ACTIVE' WHERE id=$1", [first])
    await tx.query(
      `INSERT INTO segments(assignment_id,started_at,ended_at,meter_start,meter_end,acres,decision,acknowledged_at)
      SELECT id,start_at,end_at,10,11,2,'ACCEPTED',end_at FROM assignments WHERE id=$1`,
      [first],
    )
    const repair = await tx.query(
      `INSERT INTO repairs(asset_id,assignment_id,issue,opened_at,state)
      SELECT power_id,id,'Belt',end_at,'OPEN' FROM assignments WHERE id=$1 RETURNING id`,
      [first],
    )
    const id = repair.rows[0].id
    expect(await interruptCrew(tx, first, id)).toEqual([2])
    return id
  })
  const result = await request('/recovery?repair_id=' + repairId)
  expect(result.body.paused).toMatchObject([{ booking_id: 1, remaining_acres: '3.0000' }])
  expect(result.body.affected).toMatchObject([{ booking_id: 2, status: 'QUEUED' }])
  expect(result.body.alternatives[0].proposals[0]).toMatchObject({ power_id: 4, implement_id: null })
  const replacement = await reserve(1)
  expect((await request('/bookings/1/cancel', { reason: 'Stop' })).status).toBe(409)
  const move = { ...windowInput, assignment_ids: [replacement] }
  const { preview_token } = (await request('/dispatch/rain', move)).body
  expect((await request('/dispatch/rain', { ...move, preview_token })).body.items[0].status).toBe('PAUSED')
})

test('a missed call reaches a paid-in-part invoice through the reserved assignment', async () => {
  await pool.query(`UPDATE assets SET meter=120 WHERE kind='TRACTOR';
    INSERT INTO media(storage_key,mime,bytes) VALUES ('field-test','image/jpeg',100)`)
  const call = await request('/requests', { source: 'MISSED', phone: '1234567890' })
  const booking = await request('/requests/' + call.body.id + '/bookings', {
    rows: [
      {
        farmer_id: 1,
        field_id: 1,
        service: 'ROTAVATOR',
        ...windowInput,
      },
    ],
  })
  const ticket = booking.body.items[0]
  const wave = await proposal({
    booking_ids: [ticket.id],
    minutes: 240,
    earliest_at: windowInput.window_start_at,
  })
  const confirmed = await request('/dispatch/confirm', wave)
  const assignment = confirmed.body.assignments[0]
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    vi.setSystemTime(new Date(assignment.start_at))
    const job = await request('/assignments/' + assignment.assignment_id + '/start', { meter_start: '120' })
    expect(job.status).toBe(201)
    vi.setSystemTime(new Date(assignment.end_at))
    const finished = await request('/segments/' + job.body.segment_id + '/finish', {
      meter_end: '124',
      stuck_min: 60,
      acres: '5',
      photo_id: 1,
      decision: 'ACCEPTED',
      note: 'Confirmed',
    })
    expect(finished.body.status).toBe('COMPLETED')
    const path = '/invoices/' + finished.body.invoice_id
    const payment = { method: 'CASH', amount_p: 100000, payment_key: 'cash-once' }
    expect((await request(path + '/payments', payment)).status).toBe(201)
    expect((await request(path + '/payments', payment)).status).toBe(200)
    const invoice = (await request(path)).body
    expect(invoice).toMatchObject({ total_p: 300000, paid_p: 100000, due_p: 200000 })
    expect(Number(invoice.lines[0].engine_hours)).toBe(4)
  } finally {
    vi.useRealTimers()
  }
})

test('a running overrun blocks the crew, and completed travel uses actual finish time', async () => {
  await reserve(1)
  await pool.query(`
    UPDATE assignments SET state='ACTIVE',start_at=now()-interval '2 hours',end_at=now()-interval '1 hour';
    UPDATE bookings SET status='ACTIVE' WHERE id=1`)
  expect((await proposal({ ...input, booking_ids: [2] })).proposals).toEqual([])
  await pool.query(`
    UPDATE assignments SET state='FINISHED',start_at='2090-01-02 07:00+05:30',end_at='2090-01-02 08:00+05:30';
    INSERT INTO segments(assignment_id,started_at,ended_at,meter_start,meter_end,acres,decision,acknowledged_at)
      SELECT id,start_at,'2090-01-02 09:00+05:30',10,12,2,'ACCEPTED',end_at FROM assignments;
    UPDATE bookings SET status='COMPLETED' WHERE id=1`)
  const next = await proposal({ ...input, booking_ids: [2] })
  expect(next.proposals[0].start_at).toBe('2090-01-02T03:45:00.000Z')
  expect(
    (await proposal({ ...input, booking_ids: [2], earliest_at: day + 'T17:01:00+05:30' })).proposals,
  ).toEqual([])
})
