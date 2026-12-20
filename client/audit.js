// Display the stored snapshots without changing the underlying audit trail.
const names={
  access_requests:'Access request',
  bookings:'Booking',users:'Staff account',assignments:'Assignment',segments:'Field work',
  diesel:'Diesel fill',rentals:'Tool rental',repairs:'Repair',parts:'Spare part',invoices:'Invoice',
  payments:'Payment',emis:'Instalment',claims:'Subsidy claim',assets:'Equipment',operators:'Operator'
}
const actions={
  QUEUE_OVERRIDE:'Queue priority changed',JOB_DISPUTED:'Field work disputed',DISPUTE_RESOLVED:'Dispute resolved',
  PAYMENT_RECORDED:'Payment recorded',BREAKDOWN_REPORTED:'Breakdown reported',DEPOSIT_DEDUCTED:'Deposit deduction',
  RAIN_SHIFT:'Rain delay'
}
const labels={
  window_start_at:'Requested start',window_end_at:'Requested end',rate_p:'Agreed rate',
  wage_hour_p:'Hourly wage',stuck_min:'Excluded minutes',power_id:'Machine',implement_id:'Implement',
  home_zone:'Home zone',next_service:'Service meter',on_hand:'In stock',out_condition:'Issue condition',
  in_condition:'Return condition',khata:'Mandi Khata',reorder_at:'Reorder level',unit:'Billing unit',
  travel_min:'Travel minutes',agreed_acres:'Agreed area',active:'Active',available:'Available',
  meter_start:'Opening meter',meter_end:'Closing meter',due_on:'Due date',percent:'Subsidy'
}
const hidden=new Set(['password_hash','signature','breakdown_input','entry_key','payment_key','scenario_key','id','created_at'])
const enums=new Set(['kind','service','unit','state','method','role','granted_role','status','decision','condition','stage','asset_kind'])
const readable=s=>s.toLowerCase().replaceAll('_',' ').replace(/^./,c=>c.toUpperCase())
const dateTime=new Intl.DateTimeFormat('en-IN',{timeZone:'Asia/Kolkata',dateStyle:'medium',timeStyle:'short'})
const dateOnly=new Intl.DateTimeFormat('en-IN',{timeZone:'Asia/Kolkata',dateStyle:'medium'})
function display(key,value,money){
  if(value==null||value==='')return 'Not set'
  if(typeof value==='boolean')return value?'Yes':'No'
  if(key.endsWith('_p'))return money(value)
  if(key.endsWith('_id'))return '#'+value
  if(key.endsWith('_at')&&!isNaN(Date.parse(value)) && typeof value==='string')return dateTime.format(new Date(value))+' IST'
  if(key.endsWith('_on')&&!isNaN(Date.parse(value)))return dateOnly.format(new Date(value))
  if(key==='agreed_acres')return value+' ac'
  if(key==='percent')return value+'%'
  if(enums.has(key))return value==='UPI'?value:readable(String(value))
  return String(value)
}

export function auditEntry(event,{escape,money,roleNames}){
  const before=event.old_value_json
  const after=event.new_value_json
  const kind=names[event.entity_type]||'Record'
  const title=actions[event.action]||kind+(before?' updated':' created')
  const reference=after.ticket||after.number||after.code||after.name||'#'+event.entity_id
  const actor=event.actor_name||'Account '+event.actor_user_id
  const role=roleNames[event.actor_role]||readable(event.actor_role)
  const entries=Object.keys(after).filter(key=>!hidden.has(key) &&
    (before?before[key]!==after[key]:after[key]!=null && after[key]!==''))
  const rows=entries.map(key=>{
    const label=labels[key]||readable(key.replace(/_(id|p)$/,''))
    const cell=value=>'<dd>'+escape(display(key,value,money))+'</dd>'
    return '<div><dt>'+escape(label)+'</dt>'+(before?cell(before[key]):'')+cell(after[key])+'</div>'
  }).join('')
  return `<details class="audit-item"><summary>
    <span><strong>${escape(title)} · ${escape(reference)}</strong><small>${escape(actor)} · ${escape(role)}</small></span>
    <time>${dateTime.format(new Date(event.created_at))} IST</time></summary>
    <div class="audit-body">
      <strong>${escape(kind)} #${event.entity_id} · Activity #${event.id}</strong>
      ${event.reason?'<p>Reason · '+escape(event.reason)+'</p>':''}
      ${rows?`<dl class="${before?'changed':''}"><div><dt>Detail</dt>${before?'<dd>Before</dd>':''}<dd>${before?'After':'Value'}</dd></div>${rows}</dl>`:'<p>No visible field changes.</p>'}
    </div></details>`
}
