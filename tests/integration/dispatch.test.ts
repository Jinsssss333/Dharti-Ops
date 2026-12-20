import { ownerSession } from '../session.js'
let authenticated: Awaited<ReturnType<typeof ownerSession>>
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

async function request(path: string, body?: unknown, method = 'POST') {
  const response = await authenticated(
    url + path,
    body === undefined
      ? undefined
      : { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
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
  authenticated = await ownerSession(url)
})
async function proposal(options: object = input) {
  const result = await request('/dispatch/preview', options)
  expect(result.status).toBe(200)
  const { proposals, preview_token } = result.body
  return { ...options, proposals, preview_token }
}

test('the rental map shows current allocations at the field village and checks contacts again on click', async () => {
  expect((await request('/rental-map')).body.items).toEqual([])
  await pool.query(`
    INSERT INTO villages(name,zone,latitude,longitude) VALUES ('East','DEP',22.8,75.8);
    UPDATE fields SET village_id=2;
    UPDATE farmers SET phone='9876543210';`)
  const preview=await proposal()
  expect((await request('/dispatch/confirm',preview)).status).toBe(201)
  expect((await request('/rental-map')).body.items).toMatchObject([
    {village:'East',zone:'DEP',farmer:'Farmer',machines:['RV','TR'],states:['RESERVED'],phone:null},
  ])
  expect((await request('/rental-map?zone=SAN')).body.items).toEqual([])
  expect((await request('/rental-map?zone=DEP')).body.items[0]).toMatchObject({
    phone:'9876543210',latitude:22.8,longitude:75.8,
  })
  await pool.query("UPDATE assignments SET state='RELEASED'")
  expect((await request('/rental-map?zone=DEP')).body.items).toEqual([])
})

test('two desks competing for one crew commit exactly one assignment and notice', async () => {
  const a = await proposal()
  expect(a.proposals[0]).toMatchObject({
    power_id: 1,
    implement_id: 2,
    operator_id: 1,
    start_at: '2090-01-02T00:45:00.000Z',
  })
  const b = await proposal({
    ...input,
    booking_ids: [2],
    override_actor: 'Desk A',
    override_reason: 'Urgent work',
  })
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
  const earliest_at = new Date(Math.max(Date.now(), Date.parse(input.earliest_at))).toISOString()
  const result = await request('/dispatch/confirm', await proposal({ ...input, earliest_at, booking_ids: [id] }))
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
  expect((await request('/dispatch?day=' + day)).body.queue.map((b: { id: number }) => b.id)).toEqual([
    1, 3,
  ])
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
  expect((await request('/dispatch/rain', { ...move, preview_token })).body.items[0].status).toBe(
    'PAUSED',
  )
})

test('a missed call reaches a paid-in-part invoice through the reserved assignment', async () => {
  await pool.query(`UPDATE assets SET meter=120 WHERE kind='TRACTOR';
    INSERT INTO media(storage_key,mime,bytes) VALUES ('field-test','image/jpeg',100)`)
  const call = await request('/requests', { source: 'MISSED', phone: '9876543210' })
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
    const job = await request('/assignments/' + assignment.assignment_id + '/start', {
      meter_start: '120',
    })
    expect(job.status).toBe(201)
    vi.setSystemTime(new Date(assignment.end_at))
    const excessive = await request('/segments/' + job.body.segment_id + '/finish', {
      meter_end:'139',stuck_min:0,acres:'5',photo_id:1,decision:'ACCEPTED',note:'Confirmed'
    })
    expect(excessive.body.code).toBe('LONG_SHIFT')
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
    expect((await request(path+'/payments',{...payment,method:'UPI',reference:'invalid'})).status).toBe(400)
    const audit = (await request('/audit')).body.items
    expect(audit.filter((a:{action:string})=>a.action==='PAYMENT_RECORDED')[0]).toMatchObject({
      actor_role:'OWNER',new_value_json:{amount_p:100000}
    })
    await expect(pool.query('DELETE FROM audit_logs WHERE false')).rejects.toThrow('append-only')
    const invoice = (await request(path)).body
    expect(invoice).toMatchObject({ total_p: 300000, paid_p: 100000, due_p: 200000 })
    expect(Number(invoice.lines[0].engine_hours)).toBe(4)
    const date = windowInput.window_start_at.slice(0, 10)
    expect((await request(path+'/khata',{due_on:date})).status).toBe(200)
    expect((await request(path+'/reminder',{})).body.reminders).toBe(1)
    expect((await request('/invoices')).body.items[0]).toMatchObject({khata:true,paid_p:100000,due_p:200000})
    const report = await request('/reports/owner?from=' + date + '&to=' + date)
    expect(report.body).toMatchObject({
      payroll:[{estimated_pay_p:30000}],
      billed_p: 300000,
      collected_p: 100000,
      outstanding_p: 200000,
      by_village: [{ village_id: 1, due_p: 200000 }],
    })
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

test('tool returns keep damage outside hire revenue and block reuse until repaired', async () => {
  await pool.query("INSERT INTO assets(code,kind,home_zone) VALUES ('SP','SPRAYER','SAN')")
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    vi.setSystemTime(new Date('2090-01-02T06:00:00+05:30'))
    const issue = {
      tool_id: 3,
      farmer_id: 1,
      deposit_p: 100000,
      out_condition: 'OK',
      due_at: '2090-01-03T06:00:00+05:30',
    }
    const rental = await request('/rentals', issue)
    expect(rental.status).toBe(201)
    expect((await request('/rental-map')).body.items).toMatchObject([{machines:['SP'],states:['OUT']}])
    expect((await request('/rentals', issue)).status).toBe(409)
    vi.setSystemTime(new Date('2090-01-06T06:00:00+05:30'))
    expect((await request('/store')).body.rentals[0].days_overdue).toBe(3)
    const path = '/rentals/' + rental.body.id + '/return'
    const inspection = { in_condition: 'Crack', damaged: true, damage_p: 25000 }
    const excessive = await request(path, { ...inspection, damage_p: 100001 })
    expect(excessive.status).toBe(400)
    expect(excessive.body.fields.damage_p).toBe('Damage deduction cannot exceed the ₹1,000 deposit.')
    expect((await request('/store')).body.rentals).toHaveLength(1)
    const settlement = await request(path, inspection)
    expect((await request('/rental-map')).body.items).toEqual([])
    expect(settlement.body).toMatchObject({
      late_days: 3,
      late_fee_p: 90000,
      refund_p: 75000,
      total_p: 120000,
      condition: 'QUARANTINED',
    })
    expect(await request(path, inspection)).toEqual(settlement)
    expect((await request(path, { ...inspection, damage_p: 0 })).status).toBe(409)
    const repair = '/repairs/' + settlement.body.repair_id + '/resolve'
    expect((await request(repair, { cost_p: 20000 })).body.condition).toBe('READY')
    expect((await request(repair, { cost_p: 20000 })).status).toBe(200)
    const paymentPath = '/invoices/' + settlement.body.invoice_id + '/payments'
    const payments = await Promise.all(
      ['a', 'b'].map((payment_key) =>
        request(paymentPath, { payment_key, method: 'CASH', amount_p: 80000 }),
      ),
    )
    expect(payments.map((r) => r.status).sort()).toEqual([201, 422])
    expect(
      (
        await request(paymentPath, {
          payment_key: 'upi',
          method: 'UPI',
          amount_p: 10000,
          reference: '123456789012',
        })
      ).status,
    ).toBe(201)
    const report = await request('/reports/owner?from=2090-01-06&to=2090-01-06')
    expect(report.body).toMatchObject({
      billed_p: 120000,
      collected_p: 90000,
      outstanding_p: 30000,
      by_village: [{ due_p: 30000 }],
    })
    expect(report.body.by_machine.find((a: { code: string }) => a.code === 'SP')).toMatchObject({
      revenue_less_diesel_repairs_p: 100000,
    })
  } finally {
    vi.useRealTimers()
  }
})

test('breakdown releases reservations and a resumed harvest bills both machines exactly once', async () => {
  await pool.query(`
    UPDATE bookings SET service='HARVEST',unit='ACRE',rate_p=200000;
    INSERT INTO assets(code,kind,home_zone) VALUES ('CH1','COMBINE','SAN'),('CH2','COMBINE','SAN');
    INSERT INTO media(storage_key,mime,bytes) VALUES ('partial','image/png',12),('final','image/png',12);
    INSERT INTO bookings(request_id,farmer_id,field_id,service,requested_at,window_start_at,window_end_at,crop,unit,agreed_acres,status)
    SELECT request_id,farmer_id,field_id,'REAPER',requested_at,window_start_at,window_end_at,crop,unit,agreed_acres,'OFFERED'
    FROM bookings WHERE id=1;`)
  const part = await request('/parts', {
    code: 'belt',
    name: 'Belt',
    asset_kind: 'COMBINE',
    on_hand: 1,
    reorder_at: 1,
  })
  const first = await reserve(1)
  await reserve(2)
  const photos = await pool.query(
    "SELECT id FROM media WHERE storage_key IN ('partial','final') ORDER BY id",
  )
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    vi.setSystemTime(new Date(day + 'T06:15:00+05:30'))
    const initial = await request('/assignments/' + first + '/start', { meter_start: '0' })
    const report = {
      meter_end: '1',
      stuck_min: 0,
      acres: '2',
      photo_id: photos.rows[0].id,
      decision: 'ACCEPTED',
      note: 'Confirmed',
      issue: 'Belt',
      part_id: part.body.id,
    }
    vi.setSystemTime(new Date(day + 'T07:15:00+05:30'))
    const path = '/segments/' + initial.body.segment_id + '/breakdown'
    const fault = await request(path, report)
    expect(fault.body).toMatchObject({ affected_count: 1, remaining_acres: '3.0000' })
    expect(await request(path, report)).toEqual(fault)
    expect((await request('/invoices')).body.items).toHaveLength(0)
    const next = await reserve(1)
    vi.setSystemTime(new Date(day + 'T07:30:00+05:30'))
    const resumed = await request('/assignments/' + next + '/start', { meter_start: '0' })
    vi.setSystemTime(new Date(day + 'T08:30:00+05:30'))
    const finish = await request('/segments/' + resumed.body.segment_id + '/finish', {
      meter_end: '1',
      stuck_min: 0,
      acres: '3',
      photo_id: photos.rows[1].id,
      decision: 'ACCEPTED',
      note: 'Confirmed',
    })
    expect(finish.body.status).toBe('COMPLETED')
    const invoice = await request('/invoices/' + finish.body.invoice_id)
    expect(invoice.body.total_p).toBe(1000000)
    expect(invoice.body.lines.map((line: { amount_p: number }) => line.amount_p)).toEqual([
      400000, 600000,
    ])
    expect((await pool.query('SELECT id FROM bookings WHERE parent_id=1')).rowCount).toBe(1)
    const resolvePath = '/repairs/' + fault.body.repair_id + '/resolve'
    expect((await request(resolvePath, { cost_p: 10000 })).status).toBe(200)
    expect((await request(resolvePath, { cost_p: 10000 })).status).toBe(200)
    expect((await request('/store')).body.parts[0].on_hand).toBe(0)
    expect((await request('/emis', { asset_id: 1, due_on: day, amount_p: 50000 })).status).toBe(201)
    expect((await request('/claims', { asset_id: 3, basis_p: 1000000 })).status).toBe(201)
    const owner = await request('/reports/owner?from=' + day + '&to=' + day)
    expect(owner.body).toMatchObject({
      outstanding_p: 1000000,
      payroll: [{ estimated_pay_p: 20000 }],
      claims: [{ claim_p: 400000 }],
      emis: [{ amount_p: 50000 }],
    })
  } finally {
    vi.useRealTimers()
  }
})

test('a scheduled service takes the asset out of circulation until the next meter target is recorded', async () => {
  const asset = await request('/assets', {
    code: 'WP',
    kind: 'PUMP',
    home_zone: 'SAN',
    meter: '20',
    next_service: '18',
  })
  expect(asset.status).toBe(201)
  const service = await request('/repairs', { asset_id: asset.body.id, issue: 'Scheduled service' })
  expect(service.status).toBe(201)
  const store = await request('/store')
  expect(store.body.service_due).toHaveLength(1)
  expect(store.body.open_repairs[0].asset_id).toBe(store.body.service_due[0].id)
  expect(store.body.tools[0].available).toBe(false)
  const path = '/repairs/' + service.body.id + '/resolve'
  expect((await request(path, { cost_p: 0, next_service: '19' })).status).toBe(422)
  expect((await request(path, { cost_p: 0, next_service: '40' })).body.condition).toBe('READY')
  expect((await request('/store')).body.service_due).toHaveLength(0)
})

test('owner tracking keeps repayments and claim stages independent of operating revenue', async () => {
  const asset = await request('/assets', {
    code: 'CH-01',
    kind: 'COMBINE',
    home_zone: 'SAN',
    meter: '0',
  })
  const claim = await request('/claims', { asset_id: asset.body.id, basis_p: 250000 })
  const path = '/claims/' + claim.body.id
  expect((await request(path, { stage: 'DISBURSED' }, 'PATCH')).status).toBe(409)
  for (const stage of ['INSPECTION', 'SANCTIONED', 'DISBURSED']) {
    expect((await request(path, { stage }, 'PATCH')).body.stage).toBe(stage)
  }
  const emi = await request('/emis', { asset_id: 1, due_on: day, amount_p: 30000 })
  const pay = '/emis/' + emi.body.id + '/pay'
  const first = await request(pay, {})
  expect(first.body.paid_at).toBeTruthy()
  expect(await request(pay, {})).toEqual(first)
  expect((await request('/reports/owner?from=' + day + '&to=' + day)).body).toMatchObject({
    billed_p: 0,
    collected_p: 0,
    outstanding_p: 0,
    claims: [{ stage: 'DISBURSED', claim_p: 100000 }],
  })
})

test('role grants, operator scope and revocation apply even to direct API requests', async () => {
  expect((await fetch(url+'/requests')).status).toBe(401)
  for (const role of ['FIELD_OPERATOR','STORE_MECHANIC','DESK_MANAGER']) {
    const credentials = {login:role+'@example.test',password:crypto.randomUUID()}
    const account = await request('/users',{name:role,role,...credentials,operator_id:role==='FIELD_OPERATOR'?1:null})
    expect(account.status).toBe(201)
    expect(account.body).not.toHaveProperty('password_hash')
    const response = await fetch(url+'/auth/login',{method:'POST',body:JSON.stringify(credentials),
      headers:{'X-Dharti':'1','Content-Type':'application/json'}})
    const cookie = response.headers.get('set-cookie')!.split(';')[0]
    const asStaff = (path:string, body?:object) => fetch(url+path,{
      method:body?'POST':'GET',headers:{cookie,'X-Dharti':'1','Content-Type':'application/json'},
      body:JSON.stringify(body)
    })
    for (const path of ['/users','/reports/owner','/audit']) expect((await asStaff(path)).status).toBe(403)
    expect((await fetch(url+'/users/'+account.body.id,{method:'PATCH',headers:{cookie,'X-Dharti':'1','Content-Type':'application/json'},
      body:JSON.stringify({role:'OWNER'})})).status).toBe(403)
    if(role!=='FIELD_OPERATOR')expect((await asStaff('/rental-map?zone=SAN')).status).toBe(403)
    expect((await fetch(url+'/operators/1',{method:'PATCH',headers:{cookie,'X-Dharti':'1','Content-Type':'application/json'},
      body:JSON.stringify({name:'Operator',available:false,home_zone:'SAN',wage_hour_p:1000})})).status).toBe(403)
    if (role==='FIELD_OPERATOR') {
      await pool.query(`
        INSERT INTO operators(name,code,wage_hour_p,home_zone) VALUES ('Other driver','OP2',10000,'SAN');
        INSERT INTO assignments(booking_id,power_id,implement_id,operator_id,start_at,end_at,zone,travel_min,reason,state)
          VALUES (1,1,2,2,'2090-01-02 07:00+05:30','2090-01-02 08:00+05:30','SAN',15,'Isolated operator','ACTIVE');
        INSERT INTO segments(assignment_id,started_at,meter_start) VALUES (1,now(),0);
        INSERT INTO media(storage_key,mime,bytes,uploaded_by) VALUES ('private','image/png',10,1);`)
      expect((await (await asStaff('/jobs?day='+day)).json()).items).toEqual([])
      expect(await (await asStaff('/rental-map?zone=SAN')).json()).toEqual({items:[]})
      expect((await asStaff('/rental-map?operator_id=2')).status).toBe(400)
      expect((await asStaff('/assignments/1/start',{meter_start:'0'})).status).toBe(403)
      expect((await asStaff('/segments/1/diesel',{liters:'1',cost_p:100,entry_key:'cross-job'})).status).toBe(403)
      const work={meter_end:'2',stuck_min:0,acres:'1',decision:'ACCEPTED',note:'Check',photo_id:1}
      expect((await asStaff('/segments/1/finish',work)).status).toBe(403)
      expect((await asStaff('/segments/1/breakdown',{...work,issue:'Mechanical'})).status).toBe(403)
      expect((await asStaff('/media/1')).status).toBe(404)
      expect((await asStaff('/jobs?day='+day+'&operator_id=2')).status).toBe(403)
      expect((await asStaff('/invoices')).status).toBe(403)
      expect((await asStaff('/dispatch?day='+day)).status).toBe(403)
      await pool.query('UPDATE assignments SET operator_id=1')
      expect((await (await asStaff('/rental-map?zone=SAN&day='+day)).json()).items)
        .toMatchObject([{farmer:'Farmer',phone:'123',states:['ACTIVE']}])
      expect(await (await asStaff('/rental-map?zone=SAN&day=2090-01-03')).json()).toEqual({items:[]})
    } else if (role==='STORE_MECHANIC') {
      expect(await (await asStaff('/dispatch?day='+day)).json()).not.toHaveProperty('queue')
      expect((await asStaff('/dispatch/preview',input)).status).toBe(403)
      expect((await asStaff('/store')).status).toBe(200)
    } else {
      expect((await asStaff('/requests')).status).toBe(200)
      const board=await (await asStaff('/dispatch?day='+day)).json()
      expect(board.operators[0]).not.toHaveProperty('wage_hour_p')
      expect((await asStaff('/dispatch/preview',{...input,override_reason:'Farmer emergency'})).status).toBe(403)
      expect((await asStaff('/auth/logout',{})).status).toBe(200)
    }
    expect((await request('/users/'+account.body.id,{active:false},'PATCH')).status).toBe(200)
    expect((await asStaff('/auth/me')).status).toBe(401)
  }
})

test('bulk rain shift rejects stale selections and rebooks the correct day with travel',async()=>{
  const preview = (await request('/dispatch/auto-match',input)).body
  const saved = (await request('/dispatch/confirm',{...input,proposals:preview.proposals,preview_token:preview.preview_token})).body
  const group = {day,village_id:1,assignment_ids:[saved.assignments[0].assignment_id]}
  expect((await request('/dispatch/rain-shift',{...group,assignment_ids:[999]})).status).toBe(409)
  const shifted=await request('/dispatch/rain-shift',group)
  expect(shifted.body.items[0].start_at).toBe('2090-01-03T00:45:00.000Z')
  expect((await request('/dispatch/rain-shift',group)).status).toBe(409)
})

test('call delivery requires a secret and deduplicates repeated provider events',async()=>{
  const secret=crypto.randomUUID()
  vi.stubEnv('CALL_WEBHOOK_SECRET',secret)
  try{
    const event={CallSid:crypto.randomUUID(),From:'9876543210',CallStatus:'no-answer'}
    expect((await request('/inbox/webhook',event)).status).toBe(403)
    for(const status of [201,200]){
      const result=await fetch(url+'/inbox/webhook',{method:'POST',headers:{Authorization:'Bearer '+secret},body:new URLSearchParams(event)})
      expect(result.status).toBe(status)
    }
    expect((await pool.query("SELECT count(*)::int n FROM requests WHERE source='MISSED'")).rows[0].n).toBe(1)
  }finally{vi.unstubAllEnvs()}
})

test('local village and booking insights run read-only and check saved acreage',async()=>{
  expect((await request('/map')).body.items[0]).toMatchObject({queued:3,nearest:{code:'TR',minutes:15}})
  for (const text of ['diesel','overdue tools > 3 days','village dues','khata']) {
    expect((await request('/copilot/query',{text})).status).toBe(200)
  }
  expect((await request('/copilot/query',{text:'unknown'})).status).toBe(422)
  const draft=await request('/copilot/parse-booking',{text:'Farmer from West needs a rotavator for 5 acres rice tomorrow morning'})
  expect(draft.body).toMatchObject({farmer_id:1,field_id:1,service:'ROTAVATOR'})
  expect((await request('/copilot/parse-booking',{text:'Farmer West 8 acres harvest'})).status).toBe(422)
  expect((await pool.query('SELECT id FROM bookings')).rowCount).toBe(3)
})

test('past scheduling and due dates are rejected without blocking historical reads', async () => {
  const past = '2000-01-01T09:00:00+05:30'
  const window = {window_start_at:past,window_end_at:windowInput.window_end_at}
  const call = await request('/requests',{source:'CALL',phone:'9876543210'})
  const booking = await request('/requests/'+call.body.id+'/bookings',{
    rows:[{farmer_id:1,field_id:1,service:'DRILL',...window}],
  })
  expect(booking.status).toBe(400)
  expect((await request('/dispatch/rain',{assignment_ids:[1],...window})).status).toBe(400)
  expect((await request('/dispatch/auto-match',{...input,earliest_at:past})).status).toBe(422)
  expect((await request('/emis',{asset_id:1,due_on:'2000-01-01',amount_p:100})).status).toBe(400)
  expect((await request('/farmers',{name:'Test',phone:'0000000000',village_id:1})).status).toBe(400)
  expect((await request('/dispatch?day=2000-01-01')).status).toBe(200)
})

test('PDF fleet setup fills gaps once without changing existing stock or scheduling reapers', async () => {
  const { registerFleet } = await import('../../database/fleet.js')
  await pool.query("UPDATE assets SET condition='BROKEN',meter=126 WHERE code='TR'")
  const added = await withTx(tx => registerFleet(tx,'SAN'))
  expect(added).toHaveLength(25)
  const board = (await request('/dispatch?day='+day)).body
  expect(board.free_counts).toMatchObject({TRACTOR:7,DRILL:5,COMBINE:2,operators:10,ROTAVATOR:1})
  expect(board.reapers).toHaveLength(2)
  expect(board.assets.find((a:{code:string})=>a.code==='TR')).toMatchObject({meter:'126.0000',condition:'BROKEN'})
  expect(await withTx(tx => registerFleet(tx,'SAN',true))).toEqual([])
  expect((await request('/dispatch?day='+day)).body.free_counts.operators).toBe(10)
})

test('rain roster preserves existing operator names and counts them toward the available eight', async () => {
  const { registerFleet } = await import('../../database/fleet.js')
  const existing = (await pool.query('SELECT * FROM operators WHERE id=1')).rows[0]
  await withTx(tx=>registerFleet(tx,'SAN',true))
  expect((await pool.query('SELECT * FROM operators WHERE id=1')).rows[0]).toEqual(existing)
  expect((await request('/dispatch?day='+day)).body.free_counts.operators).toBe(8)
})

test('rain roster starts with eight available operators and protects assigned operators', async () => {
  const { registerFleet } = await import('../../database/fleet.js')
  await pool.query('DELETE FROM operators')
  await withTx(tx=>registerFleet(tx,'SAN',true))
  const roster=async ()=>(await request('/dispatch?day='+day)).body
  const before=await roster()
  expect(before.operators).toHaveLength(10)
  expect(before.free_counts.operators).toBe(8)
  const profile={name:'Driver',wage_hour_p:12000,home_zone:'SAN',available:true}
  const id=before.operators.find((o:{code:string})=>o.code==='OP-09').id
  expect((await request('/operators/'+id,profile,'PATCH')).status).toBe(200)
  expect((await roster()).free_counts.operators).toBe(9)
  const plan=await proposal()
  expect((await request('/dispatch/confirm',plan)).status).toBe(201)
  const driver=plan.proposals[0].operator_id
  expect((await request('/operators/'+driver,{...profile,available:false},'PATCH')).status).toBe(409)
  expect((await roster()).operators.find((o:{id:number})=>o.id===driver).available).toBe(true)
})

test('staff inbox is scoped, requests identify the signed-in user and role changes need an owner',async()=>{
  async function staff(role:string,operator_id:number|null=null){
    const credentials={login:crypto.randomUUID()+'@example.test',password:crypto.randomUUID()}
    const saved=await request('/users',{...credentials,name:role,role,operator_id})
    expect(saved.status).toBe(201)
    const response=await fetch(url+'/auth/login',{method:'POST',headers:{'X-Dharti':'1','Content-Type':'application/json'},
      body:JSON.stringify(credentials)})
    const cookie=response.headers.get('set-cookie')!.split(';')[0]
    const api=async (path:string,body?:object,method='POST')=>{
      const result=await fetch(url+path,{method:body?method:'GET',headers:{cookie,'X-Dharti':'1','Content-Type':'application/json'},
        body:JSON.stringify(body)})
      return {status:result.status,body:await result.json()}
    }
    return {id:saved.body.id,api}
  }
  const desk=await staff('DESK_MANAGER')
  const operator=await staff('FIELD_OPERATOR',1)
  const mechanic=await staff('STORE_MECHANIC')
  const ask={description:'Please let me cover the tool store'}
  expect((await request('/access-requests',ask)).status).toBe(403)
  expect((await desk.api('/access-requests',{...ask,user_id:operator.id})).status).toBe(400)
  expect((await operator.api('/access-requests',{description:'   '})).status).toBe(400)
  const created=await desk.api('/access-requests',ask)
  expect(created.status).toBe(201)
  const request_id=created.body.id
  expect((await desk.api('/access-requests',ask)).status).toBe(409)
  expect((await desk.api('/store')).status).toBe(403)
  expect((await operator.api('/inbox')).body.requests).toEqual([])
  expect((await mechanic.api('/inbox')).body.requests).toEqual([])
  expect((await request('/inbox')).body.requests).toEqual(expect.arrayContaining([
    expect.objectContaining({id:request_id,user_id:desk.id,description:ask.description,status:'PENDING'})
  ]))
  const denyPath='/access-requests/'+request_id+'/decline'
  expect((await mechanic.api(denyPath,{user_id:desk.id})).status).toBe(403)
  expect((await request(denyPath,{user_id:operator.id})).status).toBe(409)
  const grant={role:'STORE_MECHANIC',request_id}
  const edit='/users/'+desk.id
  expect((await desk.api(edit,grant,'PATCH')).status).toBe(403)
  expect((await request('/users/'+operator.id,grant,'PATCH')).status).toBe(409)
  expect((await request(edit,{role:'FIELD_OPERATOR',request_id},'PATCH')).status).toBe(422)
  expect((await request(edit,{role:'FIELD_OPERATOR',operator_id:1,request_id},'PATCH')).status).toBe(409)
  expect((await desk.api('/inbox')).body.requests[0].status).toBe('PENDING')
  expect((await request(denyPath,{user_id:desk.id})).status).toBe(200)
  expect((await desk.api('/inbox')).body.requests[0].status).toBe('DECLINED')
  expect((await request(edit,grant,'PATCH')).status).toBe(409)
  expect((await desk.api('/auth/me')).body.role).toBe('DESK_MANAGER')
  const again=await desk.api('/access-requests',ask)
  const approve={...grant,request_id:again.body.id}
  const attempts=await Promise.all([request(edit,approve,'PATCH'),request(edit,approve,'PATCH')])
  expect(attempts.map(r=>r.status).sort()).toEqual([200,409])
  expect((await desk.api('/inbox')).status).toBe(401)
  expect((await request('/inbox')).body.requests.find((r:{id:number})=>r.id===again.body.id)).toMatchObject({
    status:'APPROVED',granted_role:'STORE_MECHANIC',user_id:desk.id
  })
  expect((await operator.api('/access-requests',{description:'Need help with dispatch'})).status).toBe(201)
  expect((await mechanic.api('/access-requests',{description:'Need to take calls'})).status).toBe(201)
  await pool.query("UPDATE requests SET source='MISSED' WHERE id=2")
  await request('/dispatch/confirm',await proposal())
  expect((await operator.api('/inbox')).body.activity).toMatchObject([{kind:'job',day}])
  expect((await mechanic.api('/inbox')).body.activity).toEqual([])
  expect((await request('/inbox')).body.activity).toMatchObject([{kind:'call'}])
})
