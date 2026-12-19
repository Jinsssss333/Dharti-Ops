import { views, showView } from './views.js'
import {team as accessPanel,saveAccess} from './access.js'
import { clusterMap, palette } from './insights.js'
import { signaturePad } from './signature.js'
import { saveReport } from './report.js'
import { locationValues, showMap } from './location.js'
import { exportRecords } from './exports.js'

const pages = {
  access: ['Team','Team & access','M4 20v-3a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v3 M15 6a4 4 0 1 1-8 0 4 4 0 1 1 8 0 M21 5v6 M18 8h6'],
  desk: ['Desk', 'Bookings', 'M3 4h18v16H3z M3 13h5l2 3h4l2-3h5'],
  dispatch: ['Dispatch', 'Dispatch Board', 'M3 5h18v16H3z M7 3v4m10-4v4M3 10h18M12 13v3l3 1'],
  jobs: ['Jobs', 'Field jobs', 'M5 4h14v18H5z M9 2h6v4H9z M8 14l3 3 5-6'],
  store: ['Store', 'Store & repairs', 'M15 3a6 6 0 0 0-6 8L2 18l4 4 7-7a6 6 0 0 0 8-7l-4 4-5-5 4-4z'],
  billing: ['Billing', 'Billing & reports', 'M5 2l3 2 4-2 4 2 3-2v20l-3-2-4 2-4-2-3 2z M9 8h6M9 12h6M9 16h4']
}
const $ = selector => document.querySelector(selector)
const main = $('main')
$('.skip').onclick = event => {
  event.preventDefault()
  main.focus()
}
const escape = value => String(value ?? '').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const money = paise => '₹' + (paise / 100).toLocaleString('en-IN',{maximumFractionDigits:2})
const time = value => new Date(value).toLocaleString('en-IN',{timeZone:'Asia/Kolkata',day:'numeric',month:'short',hour:'numeric',minute:'2-digit'})
const india = date => new Date(+date + 330 * 60000).toISOString().slice(0,16)
const stamp = local => local + ':00+05:30'
const icon = key => `<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${pages[key][2]}"/></svg>`
const badge = (value,wait=false) => `<mark class="${wait?'wait':''}">${escape(value)}</mark>`
const link = (page,text,params='') => `<a class="btn" href="#${page}${params}">${text}</a>`
const actionPermissions={
  village:'villages.manage',location:'villages.manage',farmer:'farmers.create',field:'fields.create',
  call:'calls.create',book:'bookings.create',draft:'bookings.create',query:'insights.view',
  new:'bookings.create',use:'bookings.create',operator:'operators.create',preview:'dispatch.assign',
  rain:'dispatch.rain',delay:'dispatch.rain',start:'jobs.start',diesel:'jobs.fuel',
  stock:'parts.update',part:'parts.create',checkout:'rentals.issue',asset:'equipment.create',
  maintenance:'repairs.create',service:'repairs.create',repair:'repairs.resolve',return:'rentals.return',
  emi:'instalments.manage',emiPaid:'instalments.manage',claim:'claims.manage',stage:'claims.manage',
  pay:'payments.collect',khata:'khata.manage',reminder:'khata.manage',accept:'disputes.accept',
  csv:'exports.download',report:'exports.download',invoice:'invoices.view',cancel:'bookings.cancel'
}
function visible(action){
  const [key,sub]=action.split(':')
  if(key==='finish')return can('jobs.breakdown')||(can('jobs.finish')&&can('jobs.photos'))
  if(key==='farmer')return can('bookings.create')
  const code=actionPermissions[key==='focus'?sub:key]
  return !code||can(code)
}
const button = (text,action,primary=false) => !visible(action)?'': `<button type="button" data-action="${action}" class="${primary?'primary':''}">${text}</button>`
const card = (title,body,extra='') => !body&&!extra?'': `<article><section><h2>${title}</h2>${extra}</section>${body}</article>`
const columns = (left,right) => `<div class="columns"><div class="stack">${left}</div><div class="stack">${right}</div></div>`
const row = (title,description,action='') => `<div class="row"><div><strong>${escape(title)}</strong><small>${escape(description)}</small></div>${action}</div>`
const list = (items,render,empty) => items.length ? items.map(render).join('') : `<div class="empty">${icon(page)}${empty}</div>`
const field = (label,name,type='text',value='',attrs='required') => `<label>${label}<input name="${name}" type="${type}" value="${escape(value)}" ${attrs}></label>`
const check = (label,name) => `<label><input name="${name}" type="checkbox">${label}</label>`
const select = (label,name,options,selected='') => `<label>${label}<select name="${name}" required><option value="">Select…</option>${options.map(item=>{
  const [id,title] = Array.isArray(item)?item:[item,item]
  return `<option value="${escape(id)}" ${String(selected)===String(id)?'selected':''}>${escape(title)}</option>`
}).join('')}</select></label>`
const fields = content => `<div class="fields">${content}</div>`
const form = (action,content,submit) => !visible(action)?'': `<form data-action="${action}">${content}<button class="primary">${submit}</button></form>`
const fold = (label,content) => !content?'': `<details><summary>${label}</summary><div>${content}</div></details>`
const decimal = (label,name,value='') => field(label,name,'number',value,'required min="0" step="0.0001"')
const cash = (label,name,value='') => field(label,name,'number',value,'required min="0" step="0.01"')
const paise = value => Math.round(Number(value)*100)
const farmerOptions = farmers => farmers.map(f=>[f.id, f.name+' · '+f.village_name+' · '+f.phone])
const windows = () => fields(field('From (IST)','start','datetime-local',india(new Date()))+
  field('Until (IST)','end','datetime-local',india(new Date(Date.now()+86400000))))
let page, params, day, version=0
let selectedFarmer='', selectedRequest=''
let data={}
async function api(path,body,method='POST'){
  const upload = body instanceof FormData
  const response = await fetch('/api/'+path,body===undefined?{signal:AbortSignal.timeout(20000)}:{
    method,headers:{'X-Dharti':'1',...(!upload && {'Content-Type':'application/json'})},
    body:upload?body:JSON.stringify(body)
  })
  if(response.status===401) location.replace('/login')
  const result = await response.json()
  if(!response.ok) throw Error([result.message || 'Service unavailable',...Object.values(result.fields || {})].join(' '))
  return result
}
const user = await api('auth/me').catch(error=>{
  main.textContent=error.message
  throw error
})
const owner=user.role==='OWNER'
const manager=owner||user.role==='ADMIN'
const can=code=>user.permissions.includes(code)
const mechanic=!can('dispatch.view')
const operator=!can('jobs.all')
const allowed=[
  can('farmers.view')&&'desk',
  can('inventory.view')&&'store',
  (can('dispatch.view')||can('equipment.view'))&&'dispatch',
  (can('jobs.view')||can('jobs.all'))&&'jobs',
  (can('invoices.view')||can('reports.view')||can('disputes.view'))&&'billing',
  'access'
].filter(Boolean)
if(mechanic) pages.dispatch[1]='Equipment availability'
if(!owner)pages.billing[1]='Billing'
if(!manager)pages.access[1]='My access'
const ownerOnly = content => owner ? content : ''
const newPassword = required => field('New password (10+ characters)','password','password','','minlength="10" autocomplete="new-password" '+(required?'required':''))
function access(data){
  const {items,operators,audit,roles}=data
  const roleNames=Object.fromEntries(roles.map(r=>[r.code,r.name]))
  function directory(){
    const permissions = account=>select('Role','role',Object.entries(roleNames),account?.role)+
      '<div class="operator-link" '+(account?.operator_id?'':'hidden')+'>'+
      select('Linked operator','operator_id',operators.map(o=>[o.id,o.name+' · '+o.code]),account?.operator_id)
        .replace('required',account?.operator_id?'required':'disabled')+
      '<small>Register new operators in Dispatch first.</small></div>'
    const create=card('Create staff account',form('account',field('Name','name')+field('Email or phone','login')+
      newPassword(true)+permissions(),'Create account'))
    const team=card('Staff directory',items.map(a=>a.id===user.id?row(a.name,a.login,badge('You')):
      fold(escape(a.name+' · '+roleNames[a.role]+(a.active?'':' · Disabled')),
        form('account:'+a.id,'<p>'+escape(a.login)+'</p>'+permissions(a)+newPassword(false)+
          '<small>Leave blank to keep the current password. Saving signs this user out.</small>'+
          '<label><input type="checkbox" name="active" '+(a.active?'checked':'')+'>Active</label>','Save access'))).join(''),badge(items.length+' accounts'))
    return columns(create,team)
  }
  const history=()=>card('Audit history',list(audit,a=>fold(escape(time(a.created_at)+' · '+a.action.replaceAll('_',' ')),
    row(a.actor_name||'Account '+a.actor_user_id,a.actor_role+' · '+a.entity_type+' #'+a.entity_id)+
    (a.reason?'<p>'+escape(a.reason)+'</p>':'')+
    '<pre>'+escape(JSON.stringify({before:a.old_value_json,after:a.new_value_json},null,2))+'</pre>'),'No recorded changes')+
    (params.has('before')?link('access','Latest','?tab=audit'):'')+
    (audit.length===50?link('access','Older entries','?tab=audit&before='+audit.at(-1).id):''))
  return accessPanel(data,{user,can,escape,time,form,field,select,fold,card,columns,list,row,link,badge,params,directory,history})
}
function accountDialog(){
  const dialog=document.createElement('dialog')
  dialog.setAttribute('aria-label','My account')
  dialog.innerHTML=row(user.name,user.login,badge(user.role_name))+
    fold('Change password',form('password',field('Current password','current','password')+newPassword(true),'Save and sign out'))+
    '<div class="actions">'+button('Close','close')+button('Sign out','logout',true)+'</div><p role="alert"></p>'
  dialog.onclick=async event=>{
    const action=event.target.dataset.action
    if(action==='close') dialog.close()
    if(action==='logout') {
      try{ await api('auth/logout',{}); location.replace('/login') }
      catch(error){ dialog.querySelector('[role=alert]').textContent=error.message }
    }
  }
  dialog.onsubmit=async event=>{
    event.preventDefault()
    try{
      await api('auth/password',Object.fromEntries(new FormData(event.target)),'PATCH')
      location.replace('/login')
    }catch(error){ dialog.querySelector('[role=alert]').textContent=error.message }
  }
  dialog.onclose=()=>dialog.remove()
  document.body.append(dialog)
  dialog.showModal()
}
let selectedVillage=''
function villageForm(village) {
  const pin = village?.latitude == null ? '' : village.latitude + ', ' + village.longitude
  const location = field('District and state (optional)', 'district', 'text', village?.district, 'maxlength="200"') +
    fold('Map pin (optional)', field('Latitude, longitude', 'pin', 'text', pin, 'placeholder="22.7196, 75.8577"') +
      '<p>In Google Maps, press and hold a place or right-click it. Copy its coordinates and paste them here.</p>') +
    button('Show on Google Maps', 'showMap') + '<div class="preview" aria-live="polite"></div>'
  if (village) {
    return form('location:'+village.id, field('Village','name','text',village.name,'readonly') + location,'Save location')
  }
  return form('village', field('Village name','name') + location +
    select('Dispatch zone','zone',zones) +
    '<p>Choose the code your dispatch team uses for travel times.</p>' +
    field('Acres per bigha (optional)','factor','number','','min="0.00000001" step="any"') +
    '<p>Leave blank if you measure fields in acres.</p>', 'Save village')
}

function setup(villages, farmers, village, farmer) {
  const hasField = farmers.some(f => f.fields.length)
  const next = !villages.length ? 'village' : !farmers.length ? 'farmer' : !hasField ? 'field' : ''
  const labels = {village:'1. Add a village', farmer:'2. Add a farmer', field:'3. Add a field'}
  const forms = {
    village: villageForm(),
    farmer: form('farmer', field('Name','name')+field('Phone','phone','tel')+village, 'Save farmer'),
    field: form('field', farmer+village+field('Survey number or label','label')+field('Crop','crop')+
      fields(decimal('Area','input_qty')+select('Unit','input_unit',['ACRE','BIGHA'],'ACRE'))+'<output id="converted"></output>', 'Save field')
  }
  const steps = Object.entries(labels).filter(([key])=>visible(key)).map(([key,label]) =>
    `<button type="button" data-action="setup:${key}" aria-expanded="false" aria-controls="setup-${key}"
      class="${key===next?'primary':''}">${label}</button>`).join('')
  const panels = Object.entries(forms).map(([key,content]) =>
    `<div id="setup-${key}" hidden>${content}</div>`).join('')
  const saved = villages.length ? fold('Saved villages and maps ('+villages.length+')',
    button('Download villages CSV','csv:villages') +
    villages.map(v=>fold(escape([v.name,v.district,v.zone].filter(Boolean).join(' · ')),villageForm(v))).join('')) : ''
  return '<article class="setup"><section><div><h2>Village &amp; farmer setup</h2>'+
    (next ? '<p>Complete these steps before your first booking.</p>' : '')+
    '</div><div class="actions">'+steps+'</div></section>'+
    panels+saved+'</article>'
}
const dictation=name=>window.SpeechRecognition||window.webkitSpeechRecognition?
  button('Dictate in English','dictate:'+name)+'<small>Your browser may process speech online. Use only with consent.</small>':''
function desk({requests,farmers,villages}){
  const open = requests.filter(r=>r.state==='OPEN' && r.source!=='GROUP')
  const recent = requests.flatMap(r=>r.bookings).reverse().slice(0,10)
  const digits=phone=>phone.replace(/\D/g,'').replace(/^91(?=\d{10}$)/,'')
  const inbox = card('Calls and requests',list(open,r=>{
    const matches=farmers.filter(f=>digits(f.phone)===digits(r.phone))
    return row(r.phone,r.source+' · '+time(r.created_at)+(r.transcript?' · '+r.transcript:''),
      !matches.length?button('Use request','use:'+r.id):'')+
      matches.map(f=>row(f.name+' · '+f.village_name,(f.fields.map(p=>p.label).join(', ')||'No fields')+' · Khata '+money(f.khata_p),
        button('Convert to booking','use:'+r.id+':'+f.id))).join('')
  },'No missed calls or requests')+
    fold('Log a call',form('call',field('Phone','phone','tel')+select('Source','source',['MISSED','CALL','VOICE'],'MISSED')+
      field('Call notes (optional)','transcript','text','','maxlength="4000"')+dictation('transcript'),'Save request')))
  const village = select('Village','village_id',villages.map(v=>[v.id,v.name]),selectedVillage)
  const farmer = select('Farmer','farmer_id',farmerOptions(farmers),selectedFarmer)
  const search = card('Farmer & Field Search',field('Search name, phone or survey number','search','search','','')+
    '<div id="matches" aria-live="polite"></div>')
  const booking = !can('bookings.create')?'':card('Booking details',form('book',
    select('Request','request', [...(can('calls.create')?[['new','New manual booking']]:[]),...open.map(r=>[r.id,r.phone+' · '+r.source+' #'+r.id])],selectedRequest||'new')+
    '<h3>1. Farmer &amp; Field Verification</h3>'+farmer+'<div id="plot"></div>'+
    '<h3>2. Service &amp; Requested Window</h3>'+select('Service','service',[['ROTAVATOR','Rotavator · ₹1,000/hour'],['DRILL','Drill · ₹900/acre'],['HARVEST','Harvest · ₹2,000/acre']])+
    windows()+'<h3>3. Area &amp; Agreed Rate</h3><div id="agreement" aria-live="polite"></div>','Create booking'))
  const tickets = card('Recent Tickets', list(recent,t=>row(t.ticket,t.service,badge(t.status,t.status==='QUEUED')),'No tickets yet'),
    !can('exports.download')?'':recent.length ? button('All bookings CSV','csv:bookings') : '')
  const copilot=card('Dharti Copilot',fold('Draft a booking from call notes',
    form('draft',field('Farmer, village, crop, service and timing','text')+
      '<p>Checks saved fields and previews a 60-minute slot. Review the draft before booking.</p>','Prepare draft'))+
    (can('insights.view')?fold('Ask about operations',form('query',field('Overdue tools, village dues'+(can('reports.view')?' or diesel costs':''),'text'),'Run local query')+
    '<div id="answer" role="status"></div>'):''))
  const directory=setup(villages,farmers,village,farmer)
  return views(params,[
    ['inbox','Requests',columns(inbox,tickets),open.length],
    ['booking','New booking',booking && columns(search+copilot,booking)],
    ['directory','Farmers &amp; fields',directory+(booking?'':search+copilot)],
    ['map','Village map',data.map && card('Village activity','<div id="map">'+clusterMap(data.map,false,{escape,money,row,badge})+'</div>')]
  ],farmers.some(f=>f.fields.length)?'inbox':'directory')
}
function plots(){
  const farmer = data.farmers.find(f=>f.id===Number($('[data-action="book"] select[name=farmer_id]').value))
  $('#plot').innerHTML = select('Village & survey plot','field_id',(farmer?.fields||[]).map(f=>[f.id,
    [data.villages.find(v=>v.id===f.village_id)?.name,f.label,f.crop,Number(f.acres)+' ac'].join(' · ')]))+
    (farmer&&!farmer.fields.length?'<p>Add a field for this farmer first.</p>':'')
}
function agreement(){
  const booking=$('form[data-action=book]').elements
  const farmer=data.farmers.find(f=>f.id===Number(booking.farmer_id.value))
  const plot=farmer?.fields.find(f=>f.id===Number(booking.field_id.value))
  const rate=booking.service.selectedOptions[0]?.textContent.split(' · ')[1]
  $('#agreement').innerHTML=row(plot?Number(plot.acres)+' acres':'Select a field', 'Saved field area',badge(rate||'Select service'))
}
const zones=['SAN','DEP','MHO','HAT','RAU']
const dayPicker = () => field('Shift date (IST)','day','date',day)
function dispatch({board,recovery}){
  if(mechanic) return dayPicker()+card('Equipment & repair locks',
    list(board.assets,a=>row(a.code,a.kind+' · '+a.home_zone,badge(a.condition,a.condition!=='READY')),'No equipment registered')+
    board.unavailable_reasons.map(r=>row(r.code,r.reason)).join(''))
  const counts=Object.entries(board.free_counts).map(([kind,count])=>
    '<div><strong>'+Number(count)+'</strong><small>'+escape(kind[0].toUpperCase()+kind.slice(1).toLowerCase())+'</small></div>').join('')
  const roster = card('Available resources','<div class="capacity">'+counts+'</div>'+
    fold('View equipment and operators',
      list(board.assets,a=>row(a.code,a.kind+' · '+a.home_zone,badge(a.condition,a.condition!=='READY')),'Register equipment in Store.')+
      list(board.operators,o=>row(o.name,o.code+' · '+o.home_zone,badge(o.available?'Available':'Absent',!o.available)),'Register an operator below.'))+
    board.unavailable_reasons.map(r=>row(r.code,r.reason)).join('')+
    (fold('Register operator',form('operator',field('Name','name')+field('Code','code')+select('Home zone','home_zone',zones)+cash('Hourly wage (₹)','wage'),'Save operator'))))
  const queue = card('Waiting for dispatch',list(board.queue,b=>fold(escape(b.ticket+' · '+b.farmer+' · '+b.service)+
    '<small>'+escape(b.zone+' · '+time(b.window_start_at))+'</small>',
    row(b.label+' · '+Number(b.agreed_acres)+' ac',time(b.window_start_at)+' – '+time(b.window_end_at),badge(b.status,true))+
    form('preview:'+b.id,fields(field('Earliest (IST)','earliest_at','datetime-local',day+'T06:00')+
      field('Minutes','minutes','number',60,'required min="1" max="720"'))+ownerOnly(field('Queue override reason (only to skip priority)','override_reason','text','','minlength="10"')),'Auto-match crew')+
    (b.status==='QUEUED'?fold('Cancel ticket',form('cancel:'+b.id,field('Cancellation reason','reason','text','','required minlength="10"'),'Review cancellation')):'')),
    'No queued tickets'))
  const reserved=board.reservations.filter(s=>s.state==='RESERVED')
  const bulk=[...new Map(reserved.map(s=>[s.village_id,s.village]))].map(([id,name])=>
    form('rain:'+id,'','Shift '+escape(name)+' by one day')).join('')
  const assets=new Map(board.assets.map(a=>[a.id,a.code]))
  const operators=new Map(board.operators.map(o=>[o.id,o.name]))
  const slots=card('Crew schedule',list(board.reservations,s=>{
    const crew=[assets.get(s.power_id),assets.get(s.implement_id),operators.get(s.operator_id)].filter(Boolean)
    const details=row(s.ticket+' · '+s.village,time(s.start_at)+' – '+time(s.end_at),badge(s.state))
    const actions=can('jobs.all')?link('jobs','View jobs','?day='+day+'&operator='+s.operator_id):''
    const delay=s.state==='RESERVED'?fold('Delay '+escape(s.ticket),form('delay:'+s.id,windows(),'Preview delay')):''
    return '<div class="slot">'+details+row(crew.join(' · '),s.service,actions)+delay+'</div>'
  },'No reservations for this day')+fold('Shift a village by one day',bulk))
  const locks=card('Open repairs',list(recovery.repairs,r=>row(r.code,r.issue,badge(r.state,true)),'No units in repair'))
  const paused=card('Paused work',list(recovery.paused,b=>row(b.ticket,Number(b.remaining_acres)+' acres remaining'),'No paused jobs'))
  return '<div class="shift-picker">'+dayPicker()+'</div>'+views(params,[
    ['queue','Queue',queue,board.queue.length],
    ['schedule','Schedule',slots,board.reservations.length],
    ['recovery','Recovery',columns(paused,locks),recovery.paused.length],
    ['resources','Resources',roster]
  ],board.queue.length?'queue':'schedule')
}
function jobs({board,jobs}){
  const picker=operator?dayPicker():fields(dayPicker()+select('Operator','operator',board.operators.map(o=>[o.id,o.name+' · '+o.code]),params.get('operator')))
  const ownShift=owner||operator||Number(params.get('operator'))===user.operator_id
  const assignments=list(jobs,j=>{
    const info=row(j.ticket+' · '+j.farmer,j.field+' · '+j.service+' · '+j.power_code+' · '+time(j.start_at),badge(j.state))
    if(ownShift&&j.state==='RESERVED') return info+form('start:'+j.assignment_id,decimal('Opening meter (hours)','meter_start',j.meter),'Start job')
    return info
  },operator||params.has('operator')?'No confirmed jobs yet':'Choose an operator to see their shift.')
  const work=!ownShift?'':list(jobs.filter(j=>j.state==='ACTIVE'),j=>row(j.ticket,j.power_code+' · Opening meter '+Number(j.meter))+
    fold('Record diesel',form('diesel:'+j.segment_id,decimal('Litres','liters')+cash('Cost (₹)','cost'),'Save diesel'))+
    form('finish:'+j.segment_id,fields(decimal('Closing meter','meter_end')+field('Excluded minutes','stuck_min','number',0,'required min="0"'))+
      decimal('Completed acres','acres',Number(j.remaining_acres))+(can('jobs.photos')?field('Field photo · JPEG or PNG, up to 5 MiB','photo','file','','accept="image/jpeg,image/png"'):'')+
      select('Farmer review','decision',[['ACCEPTED','Confirm work'],['DISPUTED','Dispute and hold billing']])+
      field('Supervisor note for shifts over 18 hours','supervisor_note','text','','')+
      fold('Farmer signature (optional)','<canvas width="640" height="200" aria-label="Farmer signature pad"></canvas>'+button('Clear signature','clear'))+
      field('Farmer note','note')+check('Confirm difference from estimated area','variance')+
      (can('jobs.breakdown')?field('Breakdown issue (only for an interruption)','issue','text','',can('jobs.finish')&&can('jobs.photos')?'':'required')+dictation('issue'):''),
      can('jobs.breakdown')?(can('jobs.finish')&&can('jobs.photos')?'Submit work or breakdown':'Report breakdown'):'Submit work'),
      'Start a confirmed assignment to enter readings.')
  return picker+columns(card('Confirmed Assignments',assignments),card('Meter, Diesel & Field Photo',work))
}


const types=['TRACTOR','COMBINE','DRILL','ROTAVATOR','REAPER','PUMP','SPRAYER']
function inventory(stock){
  const count=(label,name,value=0)=>field(label,name,'number',value,'required min="0"')
  const parts=card('Spare parts',list(stock.parts,p=>fold(escape(p.name+' · '+p.code+' · '+p.on_hand+' on hand'),
    row(p.name,p.on_hand+' on hand · reorder at '+p.reorder_at)+form('stock:'+p.id,fields(count('On hand','on_hand',p.on_hand)+count('Restock at','reorder_at',p.reorder_at)),'Update stock')),'No spare parts registered')+
    fold('Register part',form('part',field('Code','code')+field('Name','name')+select('Fits','asset_kind',types)+
      fields(count('On hand','on_hand')+count('Restock at','reorder_at')),'Save part')),stock.low_stock.length?badge(stock.low_stock.length+' low',true):'')
  const tags=card('Tool tags',list(stock.tools,t=>row(t.code,t.available?'Available':t.rental_id?'On loan':t.condition,button('Print QR','tag:'+t.id)),'Register a pump or sprayer to print its serial.'))
  return columns(parts,tags)
}
function store({stock,farmers}){
  const checkout=card('Tool checkout',form('checkout',
    field('Tool serial','serial','search')+'<div id="serial"></div>'+
    select('Borrower','farmer_id',farmerOptions(farmers))+field('Condition at issue','out_condition')+
    fields(field('Deposit (₹)','deposit','number',1000,'readonly')+field('Due back (IST)','due_at','datetime-local')),
    'Checkout & hold deposit')+
    (fold('Register equipment',form('asset',field('Serial / code','code')+select('Type','kind',types)+
      select('Home zone','home_zone',zones)+decimal('Meter','meter','0')+field('Next service meter (optional)','next_service','number','','min="0" step="any"'),'Register asset'))))
  const repairs=card('Mechanic Bay',list(stock.open_repairs,r=>fold(escape(r.code+' · '+r.issue),
    row(r.code,r.issue)+form('repair:'+r.id,cash('Repair cost (₹)','cost')+field('Next service meter (optional)','next_service','number','','min="0" step="any"'),'Resolve repair')),'No units in repair')+
    fold('Schedule repair',form('maintenance',select('Equipment','asset_id',stock.assets.map(a=>[a.id,a.code]))+field('Issue','issue')+select('Required part (optional)','part_id',stock.parts.map(p=>[p.id,p.code+' · '+p.name])).replace('required',''),'Open repair')))
  const returns=card('Returns',list(stock.rentals,r=>fold(escape(r.code+' · '+r.name+' · '+(r.overdue?r.days_overdue+' days overdue':'Due '+time(r.due_at))),
    row(r.name,'Due '+time(r.due_at))+form('return:'+r.id,field('Return condition','in_condition')+check('Damaged','damaged')+cash('Damage deduction (₹)','damage',0),'Complete return')),'No tools on loan'))
  const alerts=[
    ...stock.service_due.map(a=>button(escape(a.code)+' · service due by '+Number(a.overdue_hours)+' h','service:'+a.id)),
    ...stock.low_stock.map(p=>button(escape(p.name)+' · '+p.on_hand+' left','focus:stock:'+p.id)),
    ...stock.rentals.filter(r=>r.overdue).map(r=>button(escape(r.code)+' · '+r.days_overdue+' days late','focus:return:'+r.id))
  ]
  return (alerts.length?'<div class="actions radar">'+alerts.join('')+'</div>':'')+views(params,[
    ['rentals','Tool rentals',checkout?columns(checkout,returns):returns,stock.rentals.length],
    ['repairs','Maintenance',repairs,stock.open_repairs.length],
    ['inventory','Parts &amp; labels',inventory(stock)]
  ])
}
function ownerFinance(report,stock){
  const code=id=>stock.assets.find(a=>a.id===id)?.code||'#'+id
  const equipment=kind=>select('Machine','asset_id',stock.assets.filter(a=>a.kind===kind).map(a=>[a.id,a.code]))
  const payroll=card('Operator payroll',list(report.payroll,p=>row(p.name,p.worked_hours+' billable hours',money(p.estimated_pay_p)),'No operator hours in this period'))
  const emi=card('Tractor instalments',list(report.emis,e=>row(code(e.asset_id),money(e.amount_p)+' · '+e.due_on,
    e.paid_at?badge('Paid'):form('emiPaid:'+e.id,'','Mark paid')),'No instalments in this period')+
    fold('Add instalment',form('emi',equipment('TRACTOR')+field('Due date','due_on','date')+cash('Amount (₹)','amount'),'Save instalment')))
  const stages=['APPLIED','INSPECTION','SANCTIONED','DISBURSED']
  const claims=card('Harvester subsidy',list(report.claims,c=>{
    const next=stages[stages.indexOf(c.stage)+1]
    return row(code(c.asset_id),c.stage+' · '+money(c.claim_p),next?form('stage:'+c.id,'','Advance to '+next):badge('Disbursed'))
  },'No claims submitted')+fold('Apply for 40% subsidy',form('claim',equipment('COMBINE')+cash('Eligible cost (₹)','basis'),'Record application')))
  return '<div class="owner-ledger">'+columns(can('payroll.view')?payroll:'',emi+claims)+'</div>'
}
function billing({report,invoices,dues,invoice,stock}){
  const totals=report?[['Billed',report.billed_p],['Collected',report.collected_p],['Outstanding',report.outstanding_p],
    ['Revenue less diesel & repairs',report.by_machine.reduce((total,m)=>total+m.revenue_less_diesel_repairs_p,0)]]:[]
  const stats=`<div class="stats">${totals.map(([title,n])=>`<article><small>${title}</small><strong>${money(n)}</strong></article>`).join('')}</div>`
  const selector=select('Invoice · all dates','invoice',invoices.map(i=>[i.id,i.number+' · '+i.farmer+' · '+money(i.due_p)+' due']),invoice?.id)
  const receipt=invoice?row(invoice.number,invoice.farmer,badge(invoice.status))+
    invoice.lines.map(l=>row(l.label,l.asset_code+(l.segment_id?' · '+Number(l.engine_hours)+' meter h · '+l.stuck_min+' min excluded · '+Number(l.acres)+' acres':''),money(l.amount_p))).join('')+
    row('GST',invoice.tax_p?money(invoice.tax_p):'₹0 (Exempt)')+row('Total',money(invoice.total_p),'')+invoice.payments.map(p=>row(p.method,time(p.paid_at),money(p.amount_p))).join('')+
    row('Balance due',invoice.due_on,badge(money(invoice.due_p),invoice.due_p>0))+button('Download receipt PDF','receipt')+button('Print receipt','print')+
    (invoice.due_p>0?form('pay:'+invoice.id,cash('Payment amount (₹)','amount',invoice.due_p/100)+
      select('Method','method',['CASH','UPI'],'CASH')+'<div id="reference"></div>','Record payment')+
      fold(invoice.khata?'Mandi Khata · '+invoice.reminders+' reminders':'Defer balance to Mandi Khata',
        '<p>Credit remains outstanding until a payment is received.</p>'+
        form('khata:'+invoice.id,field('Agreed due date','due_on','date',invoice.due_on),'Save due date')+
        (invoice.khata?form('reminder:'+invoice.id,'<small>Log a reminder you already gave the farmer.</small>','Record reminder'):'')):''):
    '<div class="empty">Select an invoice to view payment details.</div>'
  const ledger=card('Mandi Khata',list(invoices.filter(i=>i.khata&&i.due_p>0),i=>
    row(i.farmer+' · '+i.village,money(i.due_p)+' due '+i.due_on+' · '+i.reminders+' reminders',button(escape(i.number),'invoice:'+i.id)),'No outstanding Khata balances'))
  const held=card('Billing Held',list(stock.disputed_segments,s=>fold(escape(s.ticket)+' · disputed',
    row(s.note,Number(s.acres)+' acres')+form('accept:'+s.id,field('Acknowledgement','note')+check('Confirm area difference','variance'),'Accept work')),'No disputed work'))
  const recording=can('invoices.view')?card('Invoice & payments','<div class="invoice-picker">'+selector+'</div>'+receipt):''
  const payments=[
    ['payments','Invoices',recording && columns(recording,'<div class="ledger">'+ledger+'</div>')],
    ['held','Disputes',can('disputes.view') && held,stock.disputed_segments.length]
  ]
  if(!report)return views(params,payments)
  const balances=card('Balances by village and farmer',list(report.by_village,v=>fold(escape(v.name)+' · '+money(v.due_p),
    list(dues.filter(d=>d.village_id===v.village_id),d=>row(d.name,d.overdue_days+' days overdue · '+money(d.due_p),button(escape(d.number),'invoice:'+d.invoice_id)),'No outstanding balances')),'No village balances'))
  const downloads = '<div class="actions">'+
    (invoices.length ? button('All invoices CSV','csv:invoices') : '')+
    (dues.length ? button('Balances CSV · '+report.to,'csv:dues') : '')+
    button('Download report PDF','report')+'</div>'
  const dates=fields(field('From (IST)','from','date',report.from)+field('Through (IST)','to','date',report.to))
  return views(params,[...payments,
    ['reports','Reports',dates+stats+(can('exports.download')?downloads:'')+balances+ownerFinance(report,stock)]
  ])
}
async function load(key,query,date){
  const items=async path=>(await api(path)).items
  const board=()=>api('dispatch?day='+encodeURIComponent(date))
  if(key==='access'){
    const staff=manager?await api('users'):{items:[],operators:[]}
    const audit=can('audit.view')&&query.get('tab')==='audit'?await items('audit'+(query.has('before')?'?before='+encodeURIComponent(query.get('before')):'')):[]
    return {...staff,...await api('access'),audit}
  }
  if(key==='desk'){
    const [requests,farmers,villages]=await Promise.all(['requests','farmers','villages'].map(items))
    return {requests,farmers,villages,map:can('insights.view')?await api('map'):null}
  }
  if(key==='dispatch'){
    if(mechanic)return {board:await board()}
    const [schedule,recovery]=await Promise.all([board(),api('recovery')])
    return {board:schedule,recovery}
  }
  if(key==='jobs'){
    if(operator)return {jobs:await items('jobs?day='+encodeURIComponent(date))}
    const jobs=query.has('operator')?await items('jobs?operator_id='+encodeURIComponent(query.get('operator'))+'&day='+encodeURIComponent(date)):[]
    return {board:{operators:await items('job-operators')},jobs}
  }
  if(key==='store') return {stock:await api('store'),farmers:await items('borrowers')}
  const invoices=can('invoices.view')?await items('invoices'):[]
  const invoice=can('invoices.view')&&query.has('invoice')?await api('invoices/'+Number(query.get('invoice'))):null
  const stock={disputed_segments:can('disputes.view')?await items('disputes'):[],assets:[]}
  if(!can('reports.view'))return {invoices,invoice,stock}
  const from=encodeURIComponent(query.get('from')||date.slice(0,8)+'01')
  const to=encodeURIComponent(query.get('to')||date)
  const [report,dues]=await Promise.all([api('reports/owner?from='+from+'&to='+to),items('reports/dues?as_of='+to)])
  if(can('inventory.view'))stock.assets=(await api('store')).assets
  return {report,invoices,dues,stock,invoice}
}
function showNotices(latest){
  const key='access-review-'+latest.id
  if(page==='access'&&data.requests?.some(q=>q.user_id===user.id&&q.reviewed_at===latest.last_review)&&(params.get('tab')==='requests'||(!manager&&!params.has('tab')))&&latest.last_review)
    localStorage.setItem(key,latest.last_review)
  const changed=latest.last_review&&latest.last_review!==localStorage.getItem(key)
  const label=latest.pending?latest.pending+' pending':changed?'Request updated':''
  $('#access-notice').innerHTML=label?link('access',label,'?tab=requests'):''
}
async function refreshAccess(){
  const latest=await api('auth/me')
  if(latest.id!==user.id||latest.role_name!==user.role_name||latest.permissions.join()!==user.permissions.join()){
    if(latest.id===user.id&&main.querySelector('form:focus-within')){
      $('#notice').textContent='Your permissions changed. Refresh to update the available actions.'
      return
    }
    location.reload()
    return
  }
  Object.assign(user,latest)
  showNotices(user)
}
setInterval(()=>{if(!document.hidden)refreshAccess().catch(()=>{})},30000)
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refreshAccess().catch(()=>{})})
// Only replace an idle dispatch board. Recheck after the request in case
// the dispatcher started editing or navigated away while it was in flight.
let syncing=false
function dispatchIdle(){
  return page==='dispatch' && !document.hidden && main.querySelector('[name=day]') &&
    !document.querySelector('dialog[open]') &&
    !main.querySelector('details[open],form[data-dirty],form:focus-within,form button:disabled,input:focus')
}
async function syncDispatch(){
  if(syncing || !dispatchIdle())return
  syncing=true
  const current=version
  try{
    const latest=await load(page,params,day)
    if(current!==version || !dispatchIdle())return
    $('#sync-warning')?.remove()
    if(JSON.stringify(latest)===JSON.stringify(data))return
    const focus=document.activeElement.dataset.view
    const selected=main.querySelector('[data-view][aria-pressed=true]')?.dataset.view
    if(selected)params.set('view',selected)
    main.innerHTML=dispatch(latest)
    data=latest
    if(focus)main.querySelector('[data-view="'+focus+'"]')?.focus({preventScroll:true})
  }catch{
    if(current===version && !$('#sync-warning'))
      main.insertAdjacentHTML('afterbegin','<p id="sync-warning" role="status">Schedule updates paused. Retrying automatically.</p>')
  }finally{
    syncing=false
  }
}
main.addEventListener('input',event=>{
  if(page==='dispatch' && event.target.form)event.target.form.dataset.dirty='true'
})
setInterval(syncDispatch,15000)
document.addEventListener('visibilitychange',syncDispatch)

async function render(message=''){
  const current=++version
  const [key,search]=location.hash.slice(1).split('?')
  page=allowed.includes(key)?key:allowed[0]
  params=new URLSearchParams(search)
  day=/^\d{4}-\d\d-\d\d$/.test(params.get('day'))?params.get('day'):india(new Date()).slice(0,10)
  document.title=pages[page][1]+' · Dharti Ops'
  $('h1').innerHTML=icon(page)+escape(pages[page][1])
  const labels={desk:'Bookings',dispatch:mechanic?'Availability':'Dispatch',jobs:'Field jobs',store:'Store & repairs',billing:'Billing',access:manager?'Team & access':'My access'}
  $('nav').innerHTML=Object.keys(labels).filter(id=>allowed.includes(id)).map(id=>
    `<a href="#${id}" ${id===page?'aria-current="page"':''}>${icon(id)}<span>${labels[id]}</span><b>${id==='access'&&!manager?'Access':pages[id][0]}</b></a>`).join('')
  const initials=escape(user.name.trim().slice(0,1).toUpperCase())
  $('.profile').innerHTML=button('<b>'+initials+'</b><span>'+escape(user.name)+'<small>'+escape(user.role_name)+'</small></span>','account')
  const mobile='<div class="mobile-tools">'+button('Search','palette')+button('Account','account')+'</div>'
  $('header .actions').innerHTML=mobile+'<span id="access-notice" aria-live="polite"></span>'+
    (page==='dispatch'&&allowed.includes('desk')&&can('bookings.create')?link('desk','New booking','?view=booking'):'')
  $('nav [aria-current]')?.scrollIntoView({block:'nearest',inline:'nearest'})
  showNotices(user)
  $('#notice').textContent=message
  main.innerHTML='<article role="status">Loading…</article>'
  try{
    const result=await load(page,params,day)
    if(current!==version)return
    data=result
    if(page==='access')refreshAccess().catch(()=>{})
    main.innerHTML={desk,dispatch,jobs,store,billing,access}[page](data)
    main.querySelectorAll('canvas').forEach(signaturePad)
    if(page==='dispatch' && params.has('ticket')){
      const ticket=Number(params.get('ticket'))
      if(Number.isSafeInteger(ticket)){
        const details=main.querySelector('form[data-action="preview:'+ticket+'"]')?.closest('details')
        if(details && !details.closest('[hidden]')){
          details.open=true
          details.querySelector('summary').focus()
        }
      }
    }
    if(page==='desk'&&$('form[data-action=book]')){
      plots()
      agreement()
    }
  }catch(error){
    if(current===version) main.innerHTML=card('Unable to load '+pages[page][0],`<p role="alert">${escape(error.message)}</p>`+button('Retry','retry'))
  }
}
function filter(input){
  const query=input.value.trim().toLowerCase()
  if(input.name==='search'){
    const matches=data.farmers.filter(f=>[f.name,f.phone,...f.fields.map(plot=>plot.label)].some(v=>v.toLowerCase().includes(query)))
    $('#matches').innerHTML=query?list(matches,f=>row(f.name,f.village_name+' · '+f.phone,can('bookings.create')?button('Select','farmer:'+f.id):''),'No matching farmer'):''
  }
  if(input.name==='serial'){
    const tool=data.stock.tools.find(t=>t.code.toLowerCase()===query)
    $('#serial').innerHTML=query?badge(tool?(tool.available?'Available':tool.condition==='READY'?'On loan':tool.condition):'Serial not found',!tool?.available):''
  }
}
main.oninput=event=>{
  const input=event.target
  if (['name','pin','district'].includes(input.name)) input.form?.querySelector('.preview')?.replaceChildren()
  if(input.form?.dataset.action==='field'){
    const values=input.form.elements
    const factor=data.villages.find(v=>v.id===Number(values.village_id.value))?.factor
    $('#converted').textContent=values.input_unit.value!=='BIGHA'?'':factor?
      Number((Number(values.input_qty.value)*Number(factor)).toFixed(4))+' acres · '+Number(factor)+' acres per bigha':
      'No conversion factor for this village. Enter acres.'
  }
  filter(input)
}
function navigate(name,value){
  if(name==='invoice')params.set('view','payments')
  if(value)params.set(name,value)
  else params.delete(name)
  location.hash=page+'?'+params
}
main.onchange=async ({target})=>{
  const {name,value}=target
  if(name==='duration'){
    const until=target.form.elements.minutes
    until.closest('div').hidden=until.disabled=value!=='custom'
    until.required=!until.disabled
  }
  if(['staff','operator','invoice','day','from','to'].includes(name)) navigate(name,value)
  if(name==='farmer_id'&&target.form.dataset.action==='book')plots()
  if(target.form?.dataset.action==='book')agreement()
  if(name==='role'){
    const linked=target.form.elements.operator_id
    linked.closest('.operator-link').hidden=linked.disabled=value!=='FIELD_OPERATOR'
    linked.required=!linked.disabled
  }
  if(name==='method')$('#reference').innerHTML=value==='UPI'?field('Manually verified UPI UTR · 12 digits','reference','text','','required pattern="[0-9]{12}" inputmode="numeric"'):''
  if(name==='method'&&value==='UPI'){
    const area=$('#reference')
    try{
      const result=await api('upi-qr')
      if(result.configured&&target.value==='UPI')area.insertAdjacentHTML('beforeend','<img width="200" alt="UPI QR" src="'+escape(result.qr)+'"><p>Pay to '+escape(result.address)+'</p>')
    }catch{ $('#notice').textContent='QR unavailable. Verify the UPI reference manually.' }
  }
  if(name==='photo')delete target.form.dataset.photo
}
function quickSearch(){
  palette({allowed,pages,api,escape,jump:async entry=>{
    const target='#'+entry.key
    history.pushState(null,'',target)
    await render()
    if(entry.farmer){
      showView(params,'booking')
      const field=main.querySelector('[data-action=book] [name=farmer_id]')
      if(!field)return
      field.value=entry.farmer
      plots()
      agreement()
      field.focus()
    }
    if(entry.action){
      showView(params,entry.action.startsWith('repair:')?'repairs':'rentals')
      const form=main.querySelector('form[data-action="'+entry.action+'"]')
      if(!form)return
      form.closest('details').open=true
      form.querySelector('input').focus()
    }
    if(entry.asset){
      const tool=['PUMP','SPRAYER'].includes(entry.asset.kind)
      showView(params,tool?'rentals':'repairs')
      const field=main.querySelector(tool?'[name=serial]':'[name=asset_id]')
      if(!field)return
      if(!tool)field.closest('details').open=true
      field.value=tool?entry.asset.code:entry.asset.id
      field.focus()
      filter(field)
    }
  }}).catch(error=>$('#notice').textContent=error.message)
}
document.addEventListener('keydown',event=>{
  if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='k'){
    event.preventDefault()
    quickSearch()
  }
})
document.addEventListener('click',event=>{
  const view=event.target.closest('button[data-view]')
  if(view)return showView(params,view.dataset.view)
  const action=event.target.closest('button[data-action]')?.dataset.action
  if(!action)return
  const [kind,id]=action.split(':')
  if(kind==='palette')quickSearch()
  if(kind==='fleet'||kind==='credit')$('#map').innerHTML=clusterMap(data.map,kind==='credit',{escape,money,row,badge})
  if(kind==='dictate'){
    const input=event.target.form.elements[id]
    const recognition=new (window.SpeechRecognition||window.webkitSpeechRecognition)()
    recognition.lang='en-IN'
    recognition.onresult=e=>{input.value=(input.value+' '+e.results[0][0].transcript).trim();input.focus()}
    recognition.onerror=()=>$('#notice').textContent='Speech unavailable. Type the note instead.'
    recognition.onend=()=>event.target.disabled=false
    event.target.disabled=true
    recognition.start()
  }
  if(kind==='reset-access'){
    for(const select of main.querySelectorAll('form[data-action^="overrides:"] select'))if(select.name!=='duration')select.value='inherit'
  }
  if(kind==='focus'||kind==='service'){
    const target=main.querySelector('form[data-action="'+(kind==='service'?'maintenance':action.slice(6))+'"]')
    if(!target)return
    showView(params,kind==='service'?'repairs':id==='stock'?'inventory':'rentals')
    target.closest('details').open=true
    if(kind==='service')target.elements.asset_id.value=id
    target.querySelector('input,select').focus()
  }
  if(kind==='tag'){
    api('tools/'+id+'/qr').then(async tag=>{
      if(await review('Tool label','<div id="tag"><img alt="Tool QR code" src="'+escape(tag.qr)+'"><h2>'+escape(tag.code)+'</h2></div>','Print')){
        const tagPrint=document.createElement('div')
        tagPrint.id='print-tag'
        tagPrint.innerHTML='<img alt="Tool QR code" src="'+escape(tag.qr)+'"><h2>'+escape(tag.code)+'</h2>'
        document.body.append(tagPrint)
        await tagPrint.querySelector('img').decode()
        window.print()
        tagPrint.remove()
      }
    }).catch(error=>$('#notice').textContent=error.message)
  }
  if(kind==='account')accountDialog()
  if(kind==='retry')render()
  if(kind==='setup'){
    const panel=$('#setup-'+id)
    const opening=panel.hidden
    const prerequisite = id!=='village' && !data.villages.length ? 'village'
      : id==='field' && !data.farmers.length ? 'farmer' : ''
    if(prerequisite){
      $('#notice').textContent='First add a '+prerequisite+'.'
      const step=$('[aria-controls="setup-'+prerequisite+'"]')
      if(!step)return
      if(step.getAttribute('aria-expanded')==='false')step.click()
      else $('#setup-'+prerequisite+' input').focus()
      return
    }
    for(const step of main.querySelectorAll('.setup [aria-controls]')){
      const target=document.getElementById(step.getAttribute('aria-controls'))
      target.hidden=target!==panel || !opening
      step.setAttribute('aria-expanded',String(!target.hidden))
    }
    if(opening)panel.querySelector('input, select').focus()
  }
  if(kind==='showMap')showMap(event.target.closest('form'))
  if(kind==='csv'){
    exportRecords(id,data)
    $('#notice').textContent='CSV download started.'
  }
  if(kind==='print')window.print()
  if(kind==='report'||kind==='receipt'){
    try {
      saveReport(kind,data,money,time)
      $('#notice').textContent='PDF download started.'
    } catch {
      $('#notice').textContent='Could not create the PDF. Refresh and try again.'
    }
  }
  if(kind==='invoice')navigate('invoice',id)
  if(['use','new','farmer'].includes(kind)){
    const booking=$('form[data-action=book]')
    if(!booking)return
    if(kind==='new' && !data.farmers.some(f=>f.fields.length)){
      showView(params,'directory')
      const step=$('.setup .primary')
      if(!step)return
      if(step.getAttribute('aria-expanded')==='false')step.click()
      else document.getElementById(step.getAttribute('aria-controls')).querySelector('input, select').focus()
      return
    }
    showView(params,'booking')
    if(kind==='use')booking.elements.farmer_id.value=action.split(':')[2]||''
    if(kind==='farmer') booking.elements.farmer_id.value=id
    else booking.elements.request.value=id||'new'
    plots()
    agreement()
    booking.elements.farmer_id.focus()
  }
})


function review(title, content, action){
  const dialog=document.createElement('dialog')
  dialog.setAttribute('aria-labelledby','review-title')
  dialog.innerHTML=`<form method="dialog"><h2 id="review-title">${title}</h2>${content}
    <div class="actions"><button value="cancel">Cancel</button>
    <button class="primary" value="ok">${action}</button></div></form>`
  document.body.append(dialog)
  return new Promise(resolve=>{
    dialog.onclose=()=>{
      resolve(dialog.returnValue==='ok')
      dialog.remove()
    }
    dialog.showModal()
  })
}

async function submit(formNode){
  const [kind,id]=formNode.dataset.action.split(':')
  const values=Object.fromEntries(new FormData(formNode))
  const state=formNode.dataset
  const retryKey=()=>state.key ||= crypto.randomUUID()
  if(['ask','review','template','delegate','overrides'].includes(kind))return saveAccess(kind,id,formNode,values,api)
  switch(kind){
    case 'account':{
      if(!values.password) delete values.password
      if(id)values.active=Boolean(values.active)
      values.operator_id=Number(values.operator_id)||null
      await api(id?'users/'+id:'users',values,id?'PATCH':'POST')
      return id?'Access updated.':'Staff account created.'
    }
    case 'draft':{
      const draft=await api('copilot/parse-booking',values)
      const book=main.querySelector('form[data-action=book]').elements
      book.request.value='new'
      book.farmer_id.value=draft.farmer_id
      plots()
      for(const key of ['field_id','service','start','end'])book[key].value=draft[key]
      agreement()
      $('#agreement').insertAdjacentHTML('beforeend',row('60-minute preview · no reservation',draft.availability))
      book.field_id.focus()
      return
    }
    case 'query':{
      const result=await api('copilot/query',values)
      $('#answer').innerHTML='<h3>'+escape(result.title)+'</h3>'+
        list(result.items,i=>row(i.label,i.due_at?time(i.due_at):money(i.amount_p)),'No matching records')
      return
    }
    case 'call':
      selectedRequest=(await api('inbox/simulate-call',{...values,batch_key:retryKey()})).id
      return 'Request logged.'
    case 'village':{
      const location=locationValues(formNode)
      const village=await api('villages',{name:values.name,zone:values.zone,factor:values.factor||null,...location})
      selectedVillage=village.id
      return 'Village saved. Next, add a farmer.'
    }
    case 'location':
      await api('villages/'+id+'/location',locationValues(formNode),'PUT')
      return 'Village location saved.'
    case 'farmer':
      selectedFarmer=(await api('farmers',{...values,village_id:Number(values.village_id)})).id
      return 'Farmer saved. Add a field for booking.'
    case 'field':
      selectedFarmer=Number(values.farmer_id)
      await api('fields',{...values,farmer_id:selectedFarmer,village_id:Number(values.village_id)})
      return 'Field saved.'
    case 'book':{
      const farmer=data.farmers.find(f=>f.id===Number(values.farmer_id))
      let request=values.request
      if(values.end<=values.start)throw Error('Choose an end time after the start.')
      if(request==='new'){
        const call=await api('requests',{source:'CALL',phone:farmer.phone,batch_key:retryKey()})
        request=call.id
      }
      const result=await api('requests/'+request+'/bookings',{rows:[{
        farmer_id:farmer.id,field_id:Number(values.field_id),service:values.service,
        window_start_at:stamp(values.start),window_end_at:stamp(values.end)
      }]})
      formNode.dataset.queue='?view=queue&ticket='+result.items[0].id+'&day='+values.start.slice(0,10)
      selectedRequest=''
      return result.items[0].ticket+' queued. Assign a slot on Dispatch.'
    }
    case 'cancel':
      if(!await review('Cancel ticket?',row('Reason',values.reason),'Cancel ticket'))return
      await api('bookings/'+id+'/cancel',values)
      return 'Ticket cancelled.'
    case 'operator':
      await api('operators',{name:values.name,code:values.code,home_zone:values.home_zone,wage_hour_p:paise(values.wage)})
      return 'Operator registered.'
    case 'asset':
      if(!values.next_service)delete values.next_service
      await api('assets',values)
      return 'Equipment registered.'
    case 'rain':{
      const slots=data.board.reservations.filter(s=>s.state==='RESERVED'&&s.village_id===Number(id))
      if(!await review('Rain delay · next day',slots.map(s=>row(s.ticket,time(s.start_at))).join('')+
        '<p>Reassign the entire village together. If any job cannot move, all reservations stay unchanged.</p>','Shift reservations'))return
      await api('dispatch/rain-shift',{village_id:Number(id),day,assignment_ids:slots.map(s=>s.id)})
      return 'Reservations moved to the next day. Check the new crews in Dispatch.'
    }
    case 'preview':
    case 'delay':{
      const delay=kind==='delay'
      const input=delay?{assignment_ids:[Number(id)],window_start_at:stamp(values.start),window_end_at:stamp(values.end)}:
        {booking_ids:[Number(id)],minutes:Number(values.minutes),earliest_at:stamp(values.earliest_at)}
      if(values.override_reason?.trim()) input.override_reason=values.override_reason.trim()
      const path=delay?'dispatch/rain':'dispatch/auto-match'
      const preview=await api(path,input)
      const slot=preview.proposals?.[0]
      if(!delay&&!slot)throw Error(preview.waiting[0]?.reason||'No crew available.')
      const summary=delay
        ? row('New window',time(input.window_start_at)+' – '+time(input.window_end_at)+' IST')
        : row('Machine & crew',slot.allocation_reason)+row('Suggested window',time(slot.start_at)+' – '+time(slot.end_at)+' IST')
      if(!await review(delay?'Release reservation?':'Slot Preview & Confirmation',summary,delay?'Release and requeue':'Confirm slot'))return
      const body={...input,preview_token:preview.preview_token}
      if(!delay)body.proposals=preview.proposals
      await api(delay?path:'dispatch/confirm',body)
      return delay?'Reservation released. Ticket requeued.':'Slot confirmed. The crew schedule is updated.'
    }
    case 'start':
      await api('assignments/'+id+'/start',values)
      return 'Job started.'
    case 'diesel':
      await api('segments/'+id+'/diesel',{liters:values.liters,cost_p:paise(values.cost),entry_key:retryKey()})
      return 'Diesel recorded.'
    case 'finish':{
      const {issue='',photo={size:0},variance,...work}=values
      if(!work.supervisor_note.trim())delete work.supervisor_note
      const pad=formNode.querySelector('canvas')
      if(pad.dataset.signed)work.signature=pad.toDataURL()
      const breakdown=issue.trim()
      if(photo.size>5*1024*1024)throw Error('Choose a photo smaller than 5 MiB.')
      if(!photo.size&&!breakdown)throw Error('Attach a photo before finishing.')
      if(breakdown&&!await review('Pause work?',row('Breakdown',breakdown),'Report breakdown'))return
      if(photo.size&&!state.photo){
        const upload=new FormData()
        upload.append('photo',photo)
        state.photo=(await api('media',upload)).photo_id
      }
      if(state.photo)work.photo_id=Number(state.photo)
      if(breakdown)work.issue=breakdown
      const result=await api('segments/'+id+(breakdown?'/breakdown':'/finish'),{
        ...work,stuck_min:Number(work.stuck_min),variance_confirmed:Boolean(variance)
      })
      return breakdown?'Breakdown saved. Booking paused.':result.invoice_id?'Work completed. Invoice #'+result.invoice_id+' created.':'Work recorded. Billing held for review.'
    }
    case 'checkout':{
      const tool=data.stock.tools.find(t=>t.code.toLowerCase()===values.serial.trim().toLowerCase())
      if(!tool?.available)throw Error('Enter an available pump or sprayer serial.')
      await api('rentals',{tool_id:tool.id,farmer_id:Number(values.farmer_id),out_condition:values.out_condition,deposit_p:100000,due_at:stamp(values.due_at)})
      return 'Tool checked out. Deposit held separately.'
    }
    case 'return':{
      const result=await api('rentals/'+id+'/return',{in_condition:values.in_condition,damaged:Boolean(values.damaged),damage_p:paise(values.damage)})
      return 'Deposit refund '+money(result.refund_p)+' · Late fee '+money(result.late_fee_p)+' · Total hire '+money(result.total_p)
    }
    case 'stock':
    case 'part':{
      const input={...values,on_hand:Number(values.on_hand),reorder_at:Number(values.reorder_at)}
      if(id)input.expected_on_hand=data.stock.parts.find(p=>p.id===Number(id)).on_hand
      await api(id?'parts/'+id:'parts',input,id?'PATCH':'POST')
      return 'Stock saved.'
    }
    case 'maintenance':
      await api('repairs',{asset_id:Number(values.asset_id),issue:values.issue,part_id:Number(values.part_id)||undefined})
      return 'Repair opened.'
    case 'repair':
      await api('repairs/'+id+'/resolve',{cost_p:paise(values.cost),next_service:values.next_service||undefined})
      return 'Repair resolved.'
    case 'accept':{
      const result=await api('segments/'+id+'/accept',{note:values.note,variance_confirmed:Boolean(values.variance)})
      return 'Work accepted. Booking '+result.status.toLowerCase()+'.'
    }
    case 'khata':
    case 'reminder':
      await api('invoices/'+id+'/'+kind,values)
      return kind==='khata'?'Balance deferred. No payment recorded.':'Reminder logged.'
    case 'emi':
      await api('emis',{asset_id:Number(values.asset_id),due_on:values.due_on,amount_p:paise(values.amount)})
      return 'Instalment saved. Select its date range to view it.'
    case 'emiPaid':
      await api('emis/'+id+'/pay',{})
      return 'Instalment marked paid.'
    case 'claim':
      await api('claims',{asset_id:Number(values.asset_id),basis_p:paise(values.basis)})
      return 'Application recorded.'
    case 'stage':{
      const stages=['APPLIED','INSPECTION','SANCTIONED','DISBURSED']
      const current=data.report.claims.find(c=>c.id===Number(id)).stage
      await api('claims/'+id,{stage:stages[stages.indexOf(current)+1]},'PATCH')
      return 'Claim updated.'
    }
    case 'pay':
      await api('invoices/'+id+'/payments',{amount_p:paise(values.amount),method:values.method,reference:values.reference,payment_key:retryKey()})
      return 'Payment recorded. Receipt ready.'
  }
}
main.onsubmit=async event=>{
  event.preventDefault()
  const node=event.target
  const current=version
  const button=event.submitter||node.querySelector('button.primary')
  if(button.disabled)return
  node.querySelector('.error')?.remove()
  const label=button.textContent
  button.disabled=true
  button.textContent='Working…'
  try{
    const message=await submit(node)
    if(message&&version===current){
      window.scrollTo(0,0)
      const action=node.dataset.action.split(':')[0]
      const destination={book:'inbox',field:'booking',preview:'schedule',delay:'queue'}[action]
      if(destination){
        params.delete('ticket')
        if(action==='preview')params.set('day',node.elements.earliest_at.value.slice(0,10))
        showView(params,destination)
      }
      await render(message)
      if(action==='book'&&allowed.includes('dispatch'))
        $('#notice').insertAdjacentHTML('beforeend',' '+link('dispatch','Assign crew',node.dataset.queue))
    }
  }catch(error){
    const alert=document.createElement('div')
    alert.className='error'
    alert.role='alert'
    alert.textContent=error.message
    button.before(alert)
  }finally{
    button.disabled=false
    button.textContent=label
  }
}
window.onhashchange=()=>{
  $('dialog')?.close()
  window.scrollTo(0,0)
  render()
}
render()
