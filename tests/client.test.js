import { expect, test } from 'vitest'
import { featureList } from '../client/workspace-search.js'
import { auditEntry } from '../client/audit.js'
import { lineDetail, machineUsage } from '../client/report.js'

test('workspace search exposes only the permitted section shortcuts', () => {
  function targets(...allowed) {
    const pages = Object.fromEntries(allowed.map(key => [key, [key,key]]))
    return featureList(allowed,pages).filter(e => e.target).map(e => e.target)
  }
  expect(targets('jobs')).toEqual(['[data-section=rentals]', '[name=day]', 'requestAccess', 'inbox', 'account', 'help'])
  expect(targets('access')).not.toContain('requestAccess')
  expect(targets('store','dispatch')).not.toContain('[data-section=rentals]')
  expect(targets('store','dispatch')).not.toContain('[data-section=queue]')
  const desk = targets('desk','dispatch','billing')
  expect(desk).toEqual(expect.arrayContaining(['[name=search]','[data-section=held]','[data-section=khata]']))
  expect(desk).not.toContain('[data-section=rentals]')
  expect(desk).not.toContain('[data-action=chooseStaff]')
  expect(targets('access')).toContain('[data-action=chooseStaff]')
  expect(targets('desk','jobs','access')).toContain('[data-section=rentals]')
  for(const ownerOnly of ['machines','payroll','balances','audit']) {
    expect(desk).not.toContain('[data-section='+ownerOnly+']')
    expect(targets('access','billing')).toContain('[data-section='+ownerOnly+']')
  }
})

test('audit summaries show formatted changes without repeating unchanged fields or internal keys', () => {
  const before = {ticket:'Q-1',status:'QUEUED',rate_p:100000,farmer_id:2}
  const entry = auditEntry({
    id:7, entity_type:'bookings', entity_id:1, action:'BOOKINGS_UPDATE',
    actor_name:'Desk', actor_role:'DESK_MANAGER', created_at:'2026-12-20T02:30:00Z',
    old_value_json:before,
    new_value_json:{...before,status:'CONFIRMED',rate_p:90000,scenario_key:'internal'}
  },{escape:String,money:p=>'₹'+p/100,roleNames:{DESK_MANAGER:'Desk manager'}})
  expect(entry).toContain('Booking updated · Q-1')
  expect(entry).toContain('Desk · Desk manager')
  expect(entry).toContain('IST')
  expect(entry).toContain('<dd>Queued</dd><dd>Confirmed</dd>')
  expect(entry).toContain('<dd>₹1000</dd><dd>₹900</dd>')
  expect(entry).not.toMatch(/Farmer|internal|rate_p|<pre>|BOOKINGS_UPDATE/)
})

test('receipt quantities use the saved units and unknown utilization stays blank', () => {
  const detail = (unit,qty) => lineDetail({asset_code:'A',unit,qty,rate_p:30000},p=>'₹'+p/100)
  expect(detail('DAY','3.00000000')).toBe('A · 3 days × ₹300')
  expect(detail('HOUR','1.5')).toBe('A · 1.5 h × ₹300')
  expect(detail('ACRE','4')).toBe('A · 4 ac × ₹300')
  expect(machineUsage({utilization_pct:null})).toBe('')
  expect(machineUsage({utilization_pct:0,worked_hours:0})).toContain('0% used')
})
