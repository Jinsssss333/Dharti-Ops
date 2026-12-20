import { auditEntry } from './audit.js'
import { mountInbox } from './inbox.js'
import { mountHelp } from './help.js'
import { enhanceForms, showFieldFeedback, shiftPicker, windowShortcuts, rosterCounts, queueSummary } from './experience.js'
import { validateMobile } from './mobile.js'
import { mountSearch } from './workspace-search.js'
import { clusterMap } from './insights.js'
import { mountRentalMap } from './rental-map.js'
import { bookingPicker, creationOption, syncBookingPickers } from './booking-picker.js'
import { signaturePad } from './signature.js'
import { saveReport, lineDetail, machineUsage } from './report.js'
import { locationValues, showMap } from './location.js'
import { exportRecords } from './exports.js'

const pages = {
  access: ['Team','Team & access','Create staff accounts and control access to each workspace.','M4 20v-3a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v3 M15 6a4 4 0 1 1-8 0 4 4 0 1 1 8 0 M21 5v6 M18 8h6'],
  desk: ['Desk', 'Desk & Booking', 'Log missed calls, verify fields and queue service tickets.', 'M3 4h18v16H3z M3 13h5l2 3h4l2-3h5'],
  dispatch: ['Dispatch', 'Dispatch Board', 'Assign tickets to machines and crews, or manage rain delays.', 'M3 5h18v16H3z M7 3v4m10-4v4M3 10h18M12 13v3l3 1'],
  jobs: ['Jobs', 'Field Operator — My Jobs', 'Start jobs, record readings and capture farmer review.', 'M5 4h14v18H5z M9 2h6v4H9z M8 14l3 3 5-6'],
  store: ['Store', 'Store & Mechanic', 'Issue tools, inspect returns and track repairs.', 'M15 3a6 6 0 0 0-6 8L2 18l4 4 7-7a6 6 0 0 0 8-7l-4 4-5-5 4-4z'],
  billing: ['Billing', 'Billing & Owner', 'Record payments and review village and farmer balances.', 'M5 2l3 2 4-2 4 2 3-2v20l-3-2-4 2-4-2-3 2z M9 8h6M9 12h6M9 16h4']
}
const $ = selector => document.querySelector(selector)
const main = $('main')
const escape = value => String(value ?? '').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const money = paise => '₹' + (paise / 100).toLocaleString('en-IN',{maximumFractionDigits:2})
const time = value => new Date(value).toLocaleString('en-IN',{timeZone:'Asia/Kolkata',day:'numeric',month:'short',hour:'numeric',minute:'2-digit'})
const india = date => new Date(+date + 330 * 60000).toISOString().slice(0,16)
const stamp = local => local + ':00+05:30'
const icon = key => `<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${pages[key][3]}"/></svg>`
const badge = (value,wait=false) => `<mark class="${wait?'wait':''}">${escape(value)}</mark>`
const link = (page,text,params='') => `<a class="btn" href="#${page}${params}">${text}</a>`
const button = (text,action,primary=false) => `<button type="button" data-action="${action}" class="${primary?'primary':''}">${text}</button>`
const card = (title,body,extra='',section='') => `<article${section?' data-section="'+section+'"':''}><section><h2>${title}</h2>${extra}</section>${body}</article>`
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
const form = (action,content,submit) => `<form data-action="${action}">${content}<button class="primary">${submit}</button></form>`
const fold = (label,content) => `<details><summary>${label}</summary><div>${content}</div></details>`
const decimal = (label,name,value='') => field(label,name,'number',value,'required min="0" step="0.0001"')
const cash = (label,name,value='') => field(label,name,'number',value,'required min="0" step="0.01"')
const paise = value => Math.round(Number(value)*100)
const farmerOptions = farmers => farmers.map(f=>[f.id, f.name+' · '+f.village_name+' · '+f.phone])
const futureMinute = () => india(new Date(Date.now()+60000))
const windows = () => fields(field('From (IST)','start','datetime-local',india(new Date(Date.now()+15*60000)))+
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
const roleNames={OWNER:'Owner',DESK_MANAGER:'Desk manager',FIELD_OPERATOR:'Field operator',STORE_MECHANIC:'Store mechanic'}
const owner=user.role==='OWNER'
const mechanic=user.role==='STORE_MECHANIC'
const operator=user.role==='FIELD_OPERATOR'
const allowed={
  OWNER:['desk','dispatch','jobs','store','billing','access'],
  DESK_MANAGER:['desk','dispatch','billing'],
  FIELD_OPERATOR:['jobs'],
  STORE_MECHANIC:['store','dispatch']
}[user.role]
for(const key of Object.keys(pages)) if(!allowed.includes(key)) delete pages[key]
if(mechanic) pages.dispatch.splice(1,2,'Equipment availability','Read-only view of the fleet and repair locks.')
if(user.role==='DESK_MANAGER') pages.billing.splice(1,2,'Billing','Record payments and review disputed work.')
const account=$('.toolbar [data-action=account]')
account.title=user.name+' · '+roleNames[user.role]
account.setAttribute('aria-label','My account · '+account.title)
account.querySelector('span').textContent=account.title
account.querySelector('b').textContent=user.name.trim().slice(0,1).toUpperCase()
const ownerOnly = content => owner ? content : ''
const newPassword = required => field('New password (10+ characters)','password','password','','minlength="10" autocomplete="new-password" '+(required?'required':''))
const roleSummary={
  OWNER:'All workspaces, including staff access, audit history and financial reports.',
  DESK_MANAGER:'Booking desk, dispatch, payments and disputed work.',
  FIELD_OPERATOR:'Assigned jobs, field records and rental contacts for those jobs.',
  STORE_MECHANIC:'Tool rentals, repairs, parts and read-only equipment availability.'
}
function permissions(account){
  const operators=data.operators.filter(o=>!data.items.some(a=>a.operator_id===o.id&&a.id!==account?.id))
  return select('Role','role',Object.entries(roleNames),account?.role)+
    '<small class="role-preview" aria-live="polite">'+(roleSummary[account?.role]||'')+'</small>'+
    '<div class="operator-link" '+(account?.operator_id?'':'hidden')+'>'+
    select('Linked operator','operator_id',operators.map(o=>[o.id,o.name+' · '+o.code]),account?.operator_id)
      .replace('required',account?.operator_id?'required':'disabled')+
    (operators.length?'':'<small>Register an unlinked operator in Dispatch first.</small>')+'</div>'
}
function access({items,audit}){
  const create=card('Create staff account',form('account',field('Name','name')+field('Email or phone','login')+
    newPassword(true)+permissions(),'Create account'))
  const others=items.filter(a=>a.id!==user.id)
  const selector='<div class="staff-picker"><button type="button" aria-controls="edit-staff" aria-expanded="false" data-action="chooseStaff">Edit access</button>'+
    '<div id="edit-staff" hidden>'+(others.length?others.map(a=>
      '<button type="button" data-action="editStaff:'+a.id+'"><strong>'+escape(a.name)+' · '+roleNames[a.role]+
      (a.active?'':' · Disabled')+'</strong><small>'+escape(a.login)+'</small></button>').join(''):
      '<p>No other staff accounts yet.</p>')+'</div></div>'
  const team=card('Staff directory',items.map(a=>row(a.name+' · '+roleNames[a.role],a.login,
    a.id===user.id?badge('You'):badge(a.active?'Active':'Disabled',!a.active))).join(''),selector,'directory')
  const history=card('Audit history',list(audit,event=>auditEntry(event,{escape,money,roleNames}),'No recorded changes')+
    (params.has('before')?link('access','Latest'):'')+
    (audit.length===50?link('access','Older entries','?before='+audit.at(-1).id):''),'','audit')
  return columns(create,team)+history
}
const inbox=mountInbox({user,api,escape,time,roleNames,async review(request){
  if(!owner)return
  if(page!=='access'){
    history.pushState(null,'','#access')
    const next=version+1
    await render()
    if(version!==next)return
  }else{
    // A second owner may have added or updated this person while Team was open.
    const current=version
    try{
      const staff=await api('users')
      if(version!==current)return
      Object.assign(data,staff)
    }catch(error){$('#notice').textContent=error.message;return}
  }
  const directory=main.querySelector('[data-section=directory]')
  if(!directory)return
  directory.scrollIntoView({block:'center'})
  editStaff(request.user_id,request)
}})
function editStaff(id,request){
  if(!owner||page!=='access')return
  const staff=data.items.find(a=>a.id===Number(id)&&a.id!==user.id)
  if(!staff){$('#notice').textContent='Staff directory changed. Refresh and reopen the inbox.';return}
  const dialog=document.createElement('dialog')
  dialog.className='edit-access'
  dialog.setAttribute('aria-labelledby','edit-title')
  dialog.innerHTML='<section><h2 id="edit-title">Edit access</h2><button type="button">Cancel</button></section>'+
    row(staff.name,staff.login,badge(roleNames[staff.role]))+
    (request?'<div class="request-review"><strong>Access requested · '+escape(time(request.created_at))+'</strong><p>'+
      escape(request.description)+'</p></div>':'')+
    form('account:'+staff.id,permissions(staff)+
      (request?'<small>Approval replaces the current role and signs this user out.</small>':
      '<label><input type="checkbox" name="active" '+(staff.active?'checked':'')+'>Account active</label>'+
      fold('Reset password',newPassword(false)+'<small>Leave blank to keep the current password.</small>')+
      '<small>Saving signs this user out of all sessions.</small>'),request?'Approve role change':'Save access')
  if(request){
    const editor=dialog.querySelector('form')
    const submit=editor.querySelector('.primary')
    const decline=document.createElement('button')
    decline.type='button'
    decline.className='decline-request'
    decline.textContent='Decline request'
    editor.dataset.requestId=request.id
    editor.append(decline)
    submit.disabled=true
    dialog.oncancel=e=>{if(editor.getAttribute('aria-busy')==='true')e.preventDefault()}
    editor.elements.role.onchange=()=>{
      submit.disabled=editor.getAttribute('aria-busy')==='true'||!staff.active||editor.elements.role.value===staff.role||!editor.elements.role.value
    }
    if(!staff.active)submit.textContent='Account disabled'
    decline.onclick=async()=>{
      if(editor.getAttribute('aria-busy')==='true')return
      editor.setAttribute('aria-busy','true')
      editor.querySelector('.error')?.remove()
      decline.disabled=submit.disabled=true
      try{
        await api('access-requests/'+request.id+'/decline',{user_id:staff.id})
        dialog.close()
        inbox.refresh()
        if(page==='access')await render('Request declined. Access unchanged.')
      }catch(error){
        const notice=document.createElement('div')
        notice.className='error'
        notice.role='alert'
        notice.textContent=error.message
        decline.before(notice)
        editor.removeAttribute('aria-busy')
        decline.disabled=false
        editor.elements.role.onchange()
      }
    }
  }
  dialog.querySelector('button').onclick=()=>{if(!dialog.querySelector('[aria-busy=true]'))dialog.close()}
  dialog.onclose=()=>{dialog.remove();$('[data-action=chooseStaff]')?.focus({preventScroll:true})}
  main.append(dialog)
  dialog.showModal()
  dialog.querySelector('[name=role]').focus()
}
function staffPicker(open){
  const trigger=$('[data-action=chooseStaff]')
  if(!trigger)return
  const menu=$('#edit-staff')
  trigger.setAttribute('aria-expanded',String(open))
  menu.hidden=!open
  if(open){
    menu.scrollIntoView({block:'nearest'})
    menu.querySelector('button')?.focus({preventScroll:true})
  }
}
document.addEventListener('keydown',event=>{
  if(!event.target.closest('.staff-picker')||$('#edit-staff').hidden)return
  if(event.key==='Escape'){
    staffPicker(false)
    $('[data-action=chooseStaff]').focus()
  }
  if(['ArrowDown','ArrowUp'].includes(event.key)){
    event.preventDefault()
    const buttons=Array.from(document.querySelectorAll('#edit-staff button'))
    const index=buttons.indexOf(event.target)
    buttons[(index+(event.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length]?.focus()
  }
})
document.addEventListener('focusin',event=>{
  if(page==='access'&&!event.target.closest('.staff-picker'))staffPicker(false)
})
function accountDialog(){
  const dialog=document.createElement('dialog')
  dialog.setAttribute('aria-label','My account')
  dialog.innerHTML=row(user.name,user.login,badge(roleNames[user.role]))+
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

function setupSteps(villages,farmers){
  const hasField = farmers.some(f => f.fields.length)
  const next = !villages.length ? 'village' : !farmers.length ? 'farmer' : !hasField ? 'field' : ''
  const labels = next ? {village:'1. Add a village', farmer:'2. Add a farmer', field:'3. Add a field'}
    : {village:'+ Village', farmer:'+ Farmer', field:'+ Field'}
  return {labels,next}
}
function updateSetupSteps(){
  const {labels,next}=setupSteps(data.villages,data.farmers)
  for(const [kind,label] of Object.entries(labels)){
    const button=$('.setup [data-action="setup:'+kind+'"]')
    button.textContent=label
    button.classList.toggle('primary',next===kind)
  }
  if(!next)$('.setup section p')?.remove()
}
function setup(villages, farmers, village, farmer) {
  const {labels,next}=setupSteps(villages,farmers)
  const forms = {
    village: villageForm(),
    farmer: form('farmer', field('Name','name')+field('Phone','phone','tel')+village, 'Save farmer'),
    field: form('field', farmer+village+field('Survey number or label','label')+field('Crop','crop')+
      fields(decimal('Area','input_qty')+select('Unit','input_unit',['ACRE','BIGHA'],'ACRE'))+'<output id="converted"></output>', 'Save field')
  }
  const steps = Object.entries(labels).map(([key,label]) =>
    `<button type="button" data-action="setup:${key}" aria-expanded="false" aria-controls="setup-${key}"
      class="${key===next?'primary':''}">${label}</button>`).join('')
  const panels = Object.entries(forms).map(([key,content]) =>
    `<div id="setup-${key}" hidden>${content}</div>`).join('')
  const lookup=`<label class="setup-search">
    <svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg>
    <input type="search" name="search" aria-label="Find a farmer, phone, village or survey number"
      placeholder="Find farmer or village" title="Name, phone, village or survey number" autocomplete="off">
  </label>`
  return '<article class="setup"><section><div><h2>Village &amp; farmer setup</h2>'+
    (next ? '<p>Complete these steps before your first booking.</p>' : '')+
    '</div>'+lookup+'<div class="actions">'+steps+'</div></section>'+
    '<div id="matches" aria-live="polite"></div>'+
    panels+'<div class="saved-villages">'+savedVillages(villages)+'</div></article>'
}
function savedVillages(villages){
  return villages.length ? fold('Saved villages and maps ('+villages.length+')',
    ownerOnly(button('Download villages CSV','csv:villages')) +
    villages.map(v=>fold(escape([v.name,v.district,v.zone].filter(Boolean).join(' · ')),villageForm(v))).join('')) : ''
}
const dictation=name=>window.SpeechRecognition||window.webkitSpeechRecognition?
  button('Dictate in English','dictate:'+name)+'<small>Your browser may process speech online. Use only with consent.</small>':''
async function openZoneSummary(){
  const dialog=document.createElement('dialog')
  dialog.className='zone-summary'
  dialog.setAttribute('aria-labelledby','zone-title')
  dialog.innerHTML='<section><h2 id="zone-title">Zone summary</h2><button type="button">Close</button></section><div id="map">Loading…</div>'
  dialog.querySelector('button').onclick=()=>dialog.close()
  dialog.onclose=()=>dialog.remove()
  document.body.append(dialog)
  dialog.showModal()
  const summary=dialog.querySelector('#map')
  try{
    const report=await api('map')
    const show=credit=>{summary.innerHTML=clusterMap(report,credit,{escape,money,row,badge})}
    show(false)
    summary.onclick=event=>{
      const action=event.target.closest('button')?.dataset.action
      if(!action)return
      show(action==='credit')
      summary.querySelector('[aria-pressed=true]').focus({preventScroll:true})
    }
  }catch(error){summary.textContent=error.message}
}
const rentalMap=()=>card('Rental map','<div id="rental-map" aria-label="Rental locations"><small>Loading allocations…</small></div>',
  owner?button('Zone summary','zones'):'','rentals')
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
      field('Call notes (optional)','transcript','text','','maxlength="4000"')+dictation('transcript'),'Save request')),badge(open.length+' open'))
  const village = select('Village','village_id',villages.map(v=>[v.id,v.name]),selectedVillage||(villages.length===1?villages[0].id:''))
  const farmer = select('Farmer','farmer_id',farmerOptions(farmers),selectedFarmer)
  const booking = card('Create booking ticket',form('book',
    select('Request','request', [['new','New manual booking'],...open.map(r=>[r.id,r.phone+' · '+r.source+' #'+r.id])],selectedRequest||'new')+
    '<h3>1. Farmer &amp; Field Verification</h3>'+farmer+'<div id="plot"></div>'+
    '<h3>2. Service &amp; Requested Window</h3>'+select('Service','service',[['ROTAVATOR','Rotavator · ₹1,000/hour'],['DRILL','Drill · ₹900/acre'],['HARVEST','Harvest · ₹2,000/acre']])+
    windowShortcuts()+windows()+'<h3>3. Area &amp; Agreed Rate</h3><div id="agreement" aria-live="polite"></div>','Queue ticket'),'<span class="draft">Draft</span>')
  const tickets = card('Recent tickets', list(recent,t=>row(t.ticket+' · '+(farmers.find(f=>f.id===t.farmer_id)?.name||t.service),
    t.service+' · '+time(t.window_start_at),badge(t.status,t.status==='QUEUED')),'No tickets yet'),
    !owner?'':recent.length ? button('All bookings CSV','csv:bookings') : '<small>CSV available after your first booking.</small>')
  return setup(villages,farmers,village,farmer)+'<div class="columns booking-desk"><div class="stack">'+inbox+'</div>'+
    '<div class="stack ticket-column">'+booking+'</div><div class="stack desk-overview">'+
    (owner?rentalMap():button('Zone summary','zones'))+tickets+'</div></div>'
}
function plots(){
  const farmer = data.farmers.find(f=>f.id===Number($('[data-action="book"] select[name=farmer_id]').value))
  const plots=farmer?.fields||[]
  const container=$('#plot')
  // The ticket needs a field ID even when there is no choice for staff to make.
  container.hidden=!farmer||plots.length===1
  if(plots.length<2){
    container.innerHTML='<input type="hidden" name="field_id" value="'+(plots[0]?.id??'')+'">'+
      (farmer&&!plots.length?button('+ Add field','addBookingField'):'')
    return
  }
  container.innerHTML=select('Field','field_id',plots.map(f=>[f.id,fieldDescription(f,farmer)+' · '+Number(f.acres)+' ac']))
  bookingPicker(container.querySelector('select'),[['field','Add field']],quickAdd)
}
function fieldDescription(field,farmer){
  const village=field.village_id!==farmer.village_id?data.villages.find(v=>v.id===field.village_id)?.name:''
  return [field.label,field.crop,village].filter(Boolean).join(' · ')
}
function focusBookingField(form){
  const target=form.querySelector('#plot input[type=search],#plot button')||form.elements.service
  target.focus({preventScroll:true})
}
function agreement(){
  const form=$('form[data-action=book]')
  syncBookingPickers(form)
  const booking=form.elements
  const farmer=data.farmers.find(f=>f.id===Number(booking.farmer_id.value))
  const plot=farmer?.fields.find(f=>f.id===Number(booking.field_id.value))
  const rate=booking.service.selectedOptions[0]?.textContent.split(' · ')[1]
  const prompt=!farmer?'Select a farmer':farmer.fields.length?'Select a field':'Add a field first'
  $('#agreement').innerHTML=row(plot?Number(plot.acres)+' ac':prompt,plot?fieldDescription(plot,farmer):'Saved field area',badge(rate||'Select service'))
}
const zones=['SAN','DEP','MHO','HAT','RAU']
const dayPicker = () => shiftPicker(field('Shift date (IST)','day','date',day),day,india)
function dispatch({board,recovery}){
  const reapers=board.reapers||[]
  const reaperList=reapers.map(a=>row(a.code,'Straw reaper · '+a.home_zone,badge(a.condition,a.condition!=='READY'))).join('')
  const crew=o=>{
    const info=row(o.name,o.code+' · '+o.home_zone,badge(o.available?'Available':'Away',!o.available))
    if(!owner || o.wage_hour_p==null)return info
    return fold(escape(o.name+' · '+o.code)+' '+badge(o.available?'Available':'Away',!o.available),
      form('editOperator:'+o.id,field('Name','name','text',o.name)+select('Home zone','home_zone',zones,o.home_zone)+
        cash('Hourly wage (₹)','wage',o.wage_hour_p/100)+(o.wage_hour_p===0?'<small>Set a wage before starting jobs for payroll.</small>':'')+
        select('Availability','available',[['yes','Available'],['no','Away']],o.available?'yes':'no'),'Save operator'))
  }
  if(mechanic) return dayPicker()+card('Equipment & repair locks',
    list(board.assets,a=>row(a.code,a.kind+' · '+a.home_zone,badge(a.condition,a.condition!=='READY')),'No equipment registered')+reaperList+
    board.unavailable_reasons.map(r=>row(r.code,r.reason)).join(''))
  const roster = card('Machine & crew roster',rosterCounts(board)+
    fold('View equipment and operators',
      list(board.assets,a=>row(a.code,a.kind+' · '+a.home_zone,badge(a.condition,a.condition!=='READY')),'Register equipment in Store.')+
      reaperList+'<h3>Operators</h3>'+list(board.operators,crew,owner?'Register an operator below.':'No operators registered.'))+
    board.unavailable_reasons.map(r=>row(r.code,r.reason)).join('')+
    ownerOnly(fold('Register operator',form('operator',field('Name','name')+field('Code','code')+select('Home zone','home_zone',zones)+cash('Hourly wage (₹)','wage'),'Save operator'))),'','roster')
  const queue = card('Waiting for dispatch',list(board.queue,b=>fold(queueSummary(b,board,escape,time,india),
    row(b.label+' · '+Number(b.agreed_acres)+' ac',time(b.window_start_at)+' – '+time(b.window_end_at),badge(b.status,true))+
    form('preview:'+b.id,fields(field('Earliest (IST)','earliest_at','datetime-local',day+'T06:00'>futureMinute()?day+'T06:00':futureMinute())+
      field('Minutes','minutes','number',60,'required min="1" max="720"'))+ownerOnly(field('Queue override reason (only to skip priority)','override_reason','text','','minlength="10"')),'Auto-match crew')),
    'No queued tickets') ,badge(board.queue.length+' queued'),'queue')
  const reserved=board.reservations.filter(s=>s.state==='RESERVED')
  const bulk=[...new Map(reserved.map(s=>[s.village_id,s.village]))].map(([id,name])=>
    form('rain:'+id,'','Shift '+escape(name)+' by one day')).join('')
  const slots = card('Confirmed assignments',bulk+list(board.reservations,s=>row(s.ticket+' · '+s.village,time(s.start_at)+' – '+time(s.end_at),
    ownerOnly(link('jobs','View jobs','?day='+day+'&operator='+s.operator_id)))+
    '<small class="assignment-crew">'+escape([board.operators.find(o=>o.id===s.operator_id)?.name,
      ...board.assets.filter(a=>a.id===s.power_id||a.id===s.implement_id).map(a=>a.code)].filter(Boolean).join(' · '))+'</small>'+
    (s.state==='RESERVED'?fold('Delay '+escape(s.ticket),form('delay:'+s.id,windows(),'Preview delay')):''),'No reservations for this day'),'','assigned')
  const locks=card('Mechanic Locks',list(recovery.repairs,r=>row(r.code,r.issue,badge(r.state,true)),'No units in repair'))
  return dayPicker()+columns(roster+locks+card('Rain Delays & Recovery',list(recovery.paused,b=>row(b.ticket,Number(b.remaining_acres)+' acres remaining'),'No paused jobs')),queue+slots)
}
function jobs({board,jobs}){
  const picker=operator?dayPicker():fields(dayPicker()+select('Operator','operator',board.operators.map(o=>[o.id,o.name+' · '+o.code]),params.get('operator')))
  const assignments=list(jobs,j=>{
    const info=row(j.ticket+' · '+j.farmer,j.field+' · '+j.service+' · '+j.power_code+' · '+time(j.start_at),badge(j.state))
    if(j.state==='RESERVED') return info+form('start:'+j.assignment_id,decimal('Opening meter (hours)','meter_start',j.meter),'Start job')
    return info
  },operator||params.has('operator')?'No confirmed jobs yet':'Choose an operator to see their shift.')
  const work=list(jobs.filter(j=>j.state==='ACTIVE'),j=>row(j.ticket,j.power_code+' · Opening meter '+Number(j.meter))+
    fold('Record diesel',form('diesel:'+j.segment_id,decimal('Litres','liters')+cash('Cost (₹)','cost'),'Save diesel'))+
    form('finish:'+j.segment_id,fields(decimal('Closing meter','meter_end')+field('Excluded minutes','stuck_min','number',0,'required min="0"'))+
      decimal('Completed acres','acres',Number(j.remaining_acres))+field('Field photo · JPEG or PNG, up to 5 MiB','photo','file','','accept="image/jpeg,image/png"')+
      select('Farmer review','decision',[['ACCEPTED','Confirm work'],['DISPUTED','Dispute and hold billing']])+
      field('Supervisor note for shifts over 18 hours','supervisor_note','text','','')+
      fold('Farmer signature (optional)','<canvas width="640" height="200" aria-label="Farmer signature pad"></canvas>'+button('Clear signature','clear'))+
      field('Farmer note','note')+check('Confirm difference from estimated area','variance')+
      field('Breakdown issue (only for an interruption)','issue','text','','')+dictation('issue'),'Submit work or breakdown'),
      'Start a confirmed assignment to enter readings.')
  return picker+columns(card('Confirmed assignments',assignments)+(operator?rentalMap():''),card('Meter, Diesel & Field Photo',work))
}


const types=['TRACTOR','COMBINE','DRILL','ROTAVATOR','REAPER','PUMP','SPRAYER']
function inventory(stock){
  const count=(label,name,value=0)=>field(label,name,'number',value,'required min="0"')
  const parts=card('Spare parts',list(stock.parts,p=>fold(escape(p.name+' · '+p.code+' · '+p.on_hand+' on hand'),
    form('stock:'+p.id,fields(count('On hand','on_hand',p.on_hand)+count('Restock at','reorder_at',p.reorder_at)),'Update stock')),'No spare parts registered')+
    fold('Register part',form('part',field('Code','code')+field('Name','name')+select('Fits','asset_kind',types)+
      fields(count('On hand','on_hand')+count('Restock at','reorder_at')),'Save part')),badge(stock.low_stock.length+' low',stock.low_stock.length>0))
  const tags=card('Tool tags',list(stock.tools,t=>row(t.code,t.available?'Available':t.rental_id?'On loan':t.condition,button('Print QR','tag:'+t.id)),'Register a pump or sprayer to print its serial.'))
  return parts+tags
}
function store({stock,farmers}){
  const checkout=card('Tool Serial Search & Checkout',form('checkout',
    field('Tool serial','serial','search','','required list="serials" placeholder="Search or select a tool"')+
    '<datalist id="serials">'+stock.tools.filter(t=>t.available).map(t=>'<option value="'+escape(t.code)+'"></option>').join('')+'</datalist><div id="serial"></div>'+
    select('Borrower','farmer_id',farmerOptions(farmers))+field('Condition at issue','out_condition')+
    fields(field('Deposit (₹)','deposit','number',1000,'readonly')+field('Due back (IST)','due_at','datetime-local')),
    'Checkout & hold deposit')+
    ownerOnly(fold('Register equipment',form('asset',field('Serial / code','code')+select('Type','kind',types)+
      select('Home zone','home_zone',zones)+decimal('Meter','meter','0')+field('Next service meter (optional)','next_service','number','','min="0" step="any"'),'Register asset'))))
  const due=new Map(stock.service_due.map(a=>[a.id,a]))
  const underRepair=new Set(stock.open_repairs.map(r=>r.asset_id))
  const serviceInfo=a=>'Meter '+Number(a.meter)+' h · Service target '+Number(a.next_service)+' h'
  const maintenance=stock.service_due.filter(a=>!underRepair.has(a.id))
  const serviceDue=maintenance.length?card('Scheduled service due',maintenance.map(a=>
    row(a.code,serviceInfo(a),button('Schedule service','service:'+a.id))).join('')):''
  const repairs=card('Repairs',list(stock.open_repairs,r=>fold(escape(r.code+' · '+r.issue),
    (due.has(r.asset_id)?'<p>Service due. '+serviceInfo(due.get(r.asset_id))+'. If serviced, enter the next meter target before resolving.</p>':'')+
    form('repair:'+r.id,cash('Repair cost (₹)','cost')+field('Next service meter (optional)','next_service','number','','min="0" step="any"'),'Resolve repair')),'No units in repair')+
    fold('Schedule repair',form('maintenance',select('Equipment','asset_id',stock.assets.map(a=>[a.id,a.code]))+field('Issue','issue')+select('Required part (optional)','part_id',stock.parts.map(p=>[p.id,p.code+' · '+p.name])).replace('required',''),'Open repair')),stock.open_repairs.length?badge(stock.open_repairs.length+' active'):'')
  const returns=card('Overdue Returns & Inspection',list(stock.rentals,r=>fold(escape(r.code+' · '+r.name+' · '+(r.overdue?r.days_overdue+' days overdue':'Due '+time(r.due_at))),
    form('return:'+r.id,field('Return condition','in_condition')+check('Damaged','damaged')+field('Damage deduction (₹) · maximum ₹1,000','damage','number',0,'required min="0" max="1000" step="0.01"'),'Complete return')),'No tools on loan'),'','returns')
  const alerts=[
    ...stock.low_stock.map(p=>button(escape(p.name)+' · '+p.on_hand+' left','focus:stock:'+p.id)),
    ...stock.rentals.filter(r=>r.overdue).map(r=>button(escape(r.code)+' · '+r.days_overdue+' days late','focus:return:'+r.id))
  ]
  return (alerts.length?'<div class="actions radar">'+alerts.join('')+'</div>':'')+columns(checkout+inventory(stock),repairs+serviceDue+returns)
}
function ownerFinance(report,stock){
  const code=id=>stock.assets.find(a=>a.id===id)?.code||'#'+id
  const equipment=kind=>select('Machine','asset_id',stock.assets.filter(a=>a.kind===kind).map(a=>[a.id,a.code]))
  const machines=card('Machine performance',list(report.by_machine,m=>row(m.code+machineUsage(m),
    'Billed '+money(m.revenue_p)+' · Diesel '+money(m.diesel_p)+' · Repairs '+money(m.repair_p),
    badge(money(m.revenue_less_diesel_repairs_p)+' after costs',m.revenue_less_diesel_repairs_p<0)),'No equipment registered'),'','machines')
  const payroll=card('Operator payroll',list(report.payroll,p=>row(p.name,p.worked_hours+' billable hours',money(p.estimated_pay_p)),'No operator hours in this period'),'','payroll')
  const emi=card('Tractor instalments',list(report.emis,e=>row(code(e.asset_id),money(e.amount_p)+' · '+e.due_on,
    e.paid_at?badge('Paid'):form('emiPaid:'+e.id,'','Mark paid')),'No instalments in this period')+
    fold('Add instalment',form('emi',equipment('TRACTOR')+field('Due date','due_on','date')+cash('Amount (₹)','amount'),'Save instalment')),'','emi')
  const stages=['APPLIED','INSPECTION','SANCTIONED','DISBURSED']
  const claims=card('Harvester subsidy',list(report.claims,c=>{
    const next=stages[stages.indexOf(c.stage)+1]
    return row(code(c.asset_id),c.stage+' · '+money(c.claim_p),next?form('stage:'+c.id,'','Advance to '+next):badge('Disbursed'))
  },'No claims submitted')+fold('Apply for 40% subsidy',form('claim',equipment('COMBINE')+cash('Eligible cost (₹)','basis'),'Record application')),'','claims')
  return machines+payroll+emi+claims
}
// Switch related panels in place so a partly entered payment or claim survives.
function showBillingView(value,updateUrl=true){
  const picker=main.querySelector('[name=billing_view]')
  if(!picker)return
  picker.value=value||''
  if(picker.selectedIndex<0)picker.value=''
  const panels=main.querySelector('.ledger')
  for(const panel of panels.children)panel.hidden=panel.dataset.section!==picker.value
  panels.hidden=!picker.value
  if(updateUrl){
    if(picker.value)params.set('view',picker.value)
    else params.delete('view')
    history.replaceState(null,'','#billing'+(params.size?'?'+params:''))
  }
}
function billing({report,invoices,dues,invoice,stock}){
  const totals=owner?[['Billed',report.billed_p],['Collected',report.collected_p],['Outstanding',report.outstanding_p],
    ['Revenue less diesel & repairs',report.by_machine.reduce((total,m)=>total+m.revenue_less_diesel_repairs_p,0)]]:[]
  const stats=`<div class="stats">${totals.map(([title,n])=>`<article><small>${title}</small><strong>${money(n)}</strong></article>`).join('')}</div>`
  const selector=invoices.length?select('Invoice · all dates','invoice',invoices.map(i=>[i.id,i.number+' · '+i.farmer+' · '+money(i.due_p)+' due']),invoice?.id):
    '<label>Invoice · all dates<select name="invoice" disabled><option>No invoices yet</option></select></label>'
  const receipt=invoice?row(invoice.number,invoice.farmer,badge(invoice.status,invoice.due_p>0))+
    invoice.lines.map(l=>row(l.label,lineDetail(l,money)+(l.segment_id?' · '+Number(l.engine_hours)+' meter h · '+l.stuck_min+' min excluded · '+Number(l.acres)+' acres':''),money(l.amount_p))).join('')+
    row('GST',invoice.tax_p?money(invoice.tax_p):'₹0 (Exempt)')+row('Total',money(invoice.total_p),'')+invoice.payments.map(p=>row(p.method,time(p.paid_at),money(p.amount_p))).join('')+
    row('Balance due',invoice.due_on,badge(money(invoice.due_p),invoice.due_p>0))+'<div class="actions">'+button('Download receipt PDF','receipt')+button('Print receipt','print')+'</div>'+
    (invoice.due_p>0?form('pay:'+invoice.id,cash('Payment amount (₹)','amount',invoice.due_p/100)+
      select('Method','method',['CASH','UPI'],'CASH')+'<div id="reference"></div>','Record payment')+
      fold(invoice.khata?'Mandi Khata · '+invoice.reminders+' reminders':'Defer balance to Mandi Khata',
        '<p>Credit remains outstanding until a payment is received.</p>'+
        form('khata:'+invoice.id,field('Agreed due date','due_on','date',invoice.due_on<india(new Date()).slice(0,10)?india(new Date()).slice(0,10):invoice.due_on),'Save due date')+
        (invoice.khata?form('reminder:'+invoice.id,'<small>Log a reminder you already gave the farmer.</small>','Record reminder'):'')):''):
    ''
  const ledger=card('Mandi Khata',list(invoices.filter(i=>i.khata&&i.due_p>0),i=>
    row(i.farmer+' · '+i.village,money(i.due_p)+' due '+i.due_on+' · '+i.reminders+' reminders',button(escape(i.number),'invoice:'+i.id)),'No outstanding Khata balances'),'','khata')
  const held=card('Billing on hold',list(stock.disputed_segments,s=>fold(escape(s.ticket)+' · disputed',
    row(s.note,Number(s.acres)+' acres')+form('accept:'+s.id,field('Acknowledgement','note')+check('Confirm area difference','variance'),'Accept work')),'No disputed work'),'','held')
  const balances=owner?card('Balances by village and farmer',list(report.by_village,v=>fold(escape(v.name)+' · '+money(v.due_p),
    list(dues.filter(d=>d.village_id===v.village_id),d=>row(d.name,d.overdue_days+' days overdue · '+money(d.due_p),button(escape(d.number),'invoice:'+d.invoice_id)),'No outstanding balances')),'No village balances'),'','balances'):''
  const holdCount=stock.disputed_segments.length
  const views='<label>Related details<select name="billing_view" aria-controls="billing-details">'+
    '<option value="">Payments only</option><option value="khata">Mandi Khata</option>'+
    '<option value="held">Billing on hold'+(holdCount?' ('+holdCount+')':'')+'</option>'+
    ownerOnly('<option value="balances">Balances by village and farmer</option><option value="machines">Machine performance</option><option value="payroll">Operator payroll</option>'+
      '<option value="emi">Tractor instalments</option><option value="claims">Harvester subsidy</option>')+'</select></label>'
  const panels='<div class="ledger" hidden id="billing-details">'+ledger+balances+held+(owner?ownerFinance(report,stock):'')+'</div>'
  const workspace=card('Payment recording','<div class="fields invoice-picker">'+selector+views+'</div>'+
    panels+(invoice?'<div class="stack payment-details">'+receipt+'</div>':''),
    holdCount?button(holdCount+' on hold','showHeld'):'','payments')
  if(!owner)return workspace
  const downloads = '<div class="actions">'+
    (invoices.length ? button('All invoices CSV','csv:invoices') : '')+
    (dues.length ? button('Balances CSV · '+report.to,'csv:dues') : '')+
    button('Download report PDF','report')+'</div>'
  return '<div class="report-tools">'+fields(field('From (IST)','from','date',report.from)+field('Through (IST)','to','date',report.to))+downloads+'</div>'+stats+workspace
}
async function load(key,query,date){
  const items=async path=>(await api(path)).items
  const board=()=>api('dispatch?day='+encodeURIComponent(date))
  if(key==='access') return {...await api('users'),audit:await items('audit'+(query.has('before')?'?before='+encodeURIComponent(query.get('before')):''))}
  if(key==='desk'){
    const [requests,farmers,villages]=await Promise.all(['requests','farmers','villages'].map(items))
    return {requests,farmers,villages}
  }
  if(key==='dispatch'){
    if(mechanic)return {board:await board()}
    const [schedule,recovery]=await Promise.all([board(),api('recovery')])
    return {board:schedule,recovery}
  }
  if(key==='jobs'){
    if(operator)return {jobs:await items('jobs?day='+encodeURIComponent(date))}
    const jobs=query.has('operator')?await items('jobs?operator_id='+encodeURIComponent(query.get('operator'))+'&day='+encodeURIComponent(date)):[]
    return {board:await board(),jobs}
  }
  if(key==='store') return {stock:await api('store'),farmers:await items(mechanic?'borrowers':'farmers')}
  if(!owner)return {invoices:await items('invoices'),stock:{disputed_segments:await items('disputes')},invoice:query.has('invoice')?await api('invoices/'+Number(query.get('invoice'))):null}
  const from=encodeURIComponent(query.get('from')||date.slice(0,8)+'01')
  const to=encodeURIComponent(query.get('to')||date)
  const [report,invoices,dues,stock,invoice]=await Promise.all([
    api('reports/owner?from='+from+'&to='+to),items('invoices'),items('reports/dues?as_of='+to),api('store'),
    query.has('invoice')?api('invoices/'+Number(query.get('invoice'))):null])
  return {report,invoices,dues,stock,invoice}
}
async function render(message=''){
  const current=++version
  const [key,search]=location.hash.slice(1).split('?')
  page=Object.hasOwn(pages,key)?key:allowed[0]
  params=new URLSearchParams(search)
  day=/^\d{4}-\d\d-\d\d$/.test(params.get('day'))?params.get('day'):india(new Date()).slice(0,10)
  document.title=pages[page][1]+' · Dharti Ops'
  $('h1').innerHTML=icon(page)+escape(pages[page][1])
  $('header p').textContent=pages[page][2]
  $('nav').innerHTML=allowed.map(id=>[id,pages[id]]).map(([id,[short,title]])=>
    `<a href="#${id}" ${id===page?'aria-current="page"':''}>${icon(id)}<span>${title.split(' —')[0]}</span><b>${short}</b></a>`).join('')
  $('header .actions').innerHTML=(page==='desk'?link('dispatch','Open dispatch')+button('+ New ticket','new',true):page==='dispatch'&&!mechanic?link('desk','New booking'):'')
  $('#notice').textContent=message
  main.innerHTML='<article role="status">Loading…</article>'
  try{
    const result=await load(page,params,day)
    if(current!==version)return
    data=result
    main.innerHTML={desk,dispatch,jobs,store,billing,access}[page](data)
    if(page==='billing')showBillingView(params.get('view'),false)
    validateFields(main)
    main.querySelectorAll('canvas').forEach(signaturePad)
    if(page==='desk'){
      bookingPicker($('form[data-action=book] [name=farmer_id]'),[['farmer','Add farmer']],quickAdd)
      for(const select of main.querySelectorAll('.setup select[name=village_id]'))creationOption(select,'village',quickAdd)
      creationOption($('form[data-action=field] [name=farmer_id]'),'farmer',quickAdd)
      plots()
      agreement()
    }
    enhanceForms(main,data,india)
    const map=main.querySelector('#rental-map')
    if(map)mountRentalMap(map,{api,escape,day:operator?day:null})
  }catch(error){
    if(current===version) main.innerHTML=card('Unable to load '+pages[page][0],`<p role="alert">${escape(error.message)}</p>`+button('Retry','refresh'))
  }
}
function filter(input){
  const query=input.value.trim().toLowerCase()
  if(input.name==='search'){
    if(!query){$('#matches').replaceChildren();return}
    const digits=/^[+\d ()-]+$/.test(query)?query.replace(/\D/g,'').replace(/^91(?=\d{10}$)/,''):''
    const matches=data.farmers.filter(f=>[f.name,f.phone,f.village_name,...f.fields.map(plot=>plot.label)].some(v=>v.toLowerCase().includes(query))
      || digits && f.phone.replace(/\D/g,'').includes(digits))
    const villages=data.villages.filter(v=>[v.name,v.district].some(s=>s?.toLowerCase().includes(query)))
    const people=matches.map(f=>{
      const plots=f.fields.filter(p=>p.label.toLowerCase().includes(query))
      const plot=plots.length===1?plots[0]:null
      return row(f.name,[f.village_name,f.phone,plot?.label||f.fields.length+' fields'].join(' · '),
        button('Select','farmer:'+f.id+(plot?':'+plot.id:'')))
    })
    const places=villages.map(v=>row(v.name,[v.district,v.zone].filter(Boolean).join(' · '),button('View village','village:'+v.id)))
    $('#matches').innerHTML=places.join('')+people.join('')||'<p>No matching farmers or villages.</p>'
  }
  if(input.name==='serial'){
    const tool=data.stock.tools.find(t=>t.code.toLowerCase()===query)
    $('#serial').innerHTML=query?badge(tool?(tool.available?'Available':tool.condition==='READY'?'On loan':tool.condition):'Serial not found',!tool?.available):''
  }
}
// Recheck against the clock on submit too, since a page can stay open overnight.
function validateFields(root){
  const minimum=futureMinute()
  const today=india(new Date()).slice(0,10)
  for(const input of root.querySelectorAll('input[type="datetime-local"],input[name="due_on"]')){
    input.min=input.type==='date'?today:minimum
    if(input.name==='end'){
      const start=input.form.elements.start.value
      if(start && start>=minimum)input.min=india(new Date(Date.parse(stamp(start))+60000))
    }
    input.setCustomValidity(!input.validity.rangeUnderflow?'':input.type==='date'
      ?'Choose today or a later date (IST).':input.name==='end'
        ?'Choose a future end time after the start (IST).':'Choose a future date and time (IST).')
  }
  for(const input of root.querySelectorAll('input[name="phone"],input[name="login"]'))validateMobile(input)
  for(const input of root.querySelectorAll('[name=input_qty],[name=liters]'))input.min='0.0001'
  for(const input of root.querySelectorAll('[name=amount],[name=basis],form[data-action^="diesel:"] [name=cost]'))input.min='0.01'
}
main.addEventListener('focusin',event=>{
  if(event.target.form)validateFields(event.target.form)
})
main.oninput=event=>{
  if(event.target.form)validateFields(event.target.form)
  if(event.target.name==='damage'){
    event.target.setCustomValidity(event.target.validity.rangeOverflow?'Damage deduction cannot exceed the ₹1,000 deposit.':'')
  }
  const input=event.target
  if (['name','pin','district'].includes(input.name)) input.form?.querySelector('.preview')?.replaceChildren()
  if(input.form?.dataset.action==='field'){
    const values=input.form.elements
    const factor=data.villages.find(v=>v.id===Number(values.village_id.value))?.factor
    $('#converted').textContent=values.input_unit.value!=='BIGHA'?'':factor?
      Number((Number(values.input_qty.value)*Number(factor)).toFixed(4))+' acres · '+Number(factor)+' acres per bigha':
      'No conversion factor for this village. Enter acres.'
  }
  showFieldFeedback(input)
  if(input.name==='start')showFieldFeedback(input.form.elements.end)
  filter(input)
}
function navigate(name,value){
  if(value)params.set(name,value)
  else params.delete(name)
  location.hash=page+'?'+params
}
main.onchange=async ({target})=>{
  const {name,value}=target
  if(name==='billing_view')showBillingView(value)
  if(['operator','invoice','day','from','to'].includes(name)) navigate(name,value)
  if(name==='farmer_id'&&target.form.dataset.action==='book')plots()
  if(target.form?.dataset.action==='book')agreement()
  if(name==='role'){
    target.form.querySelector('.role-preview').textContent=roleSummary[value]||''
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
mountSearch(allowed,pages,async ({key,target})=>{
  if(target==='inbox')return inbox.open()
  if(target==='requestAccess')return inbox.request()
  if(target==='help'){
    if($('#help-panel').hidden)$('#help-toggle').click()
    return
  }
  if(target==='account')return accountDialog()
  if(page!==key || !target && location.hash!=='#'+key){
    history.pushState(null,'','#'+key)
    const next=version+1
    await render()
    if(version!==next)return
  }
  if(!target){window.scrollTo(0,0);return}
  if(target.startsWith('setup:')){
    const step=main.querySelector('button[data-action="'+target+'"]')
    if(step?.getAttribute('aria-expanded')==='false')step.click()
    else document.getElementById(step?.getAttribute('aria-controls'))?.querySelector('input,select')?.focus()
    return
  }
  const element=main.querySelector(target)
  if(!element)return
  if(element.dataset.action==='zones')return element.click()
  if(element.dataset.action==='chooseStaff')return staffPicker(true)
  const panel=element.closest('.ledger > [data-section]')
  if(panel)showBillingView(panel.dataset.section)
  for(let parent=element.closest('details');parent;parent=parent.parentElement.closest('details'))parent.open=true
  if(element.matches('article'))element.tabIndex=-1
  element.scrollIntoView({block:'center'})
  element.focus({preventScroll:true})
})
document.addEventListener('click',event=>{
  if(page==='access'&&!event.target.closest('.staff-picker'))staffPicker(false)
  const action=event.target.closest('button[data-action]')?.dataset.action
  if(!action)return
  const [kind,id]=action.split(':')
  if(owner && page==='access' && kind==='chooseStaff')staffPicker($('#edit-staff').hidden)
  if(owner && page==='access' && kind==='editStaff'){staffPicker(false);editStaff(id)}
  if(kind==='zones')openZoneSummary()
  if(kind==='addBookingField')quickAdd('field',event.target.closest('button'))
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
  if(kind==='focus'||kind==='service'){
    const target=main.querySelector('form[data-action="'+(kind==='service'?'maintenance':action.slice(6))+'"]')
    target.closest('details').open=true
    if(kind==='service'){
      target.elements.asset_id.value=id
      if(!target.elements.issue.value)target.elements.issue.value='Scheduled service'
    }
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
  if(kind==='refresh'){inbox.refresh();render()}
  if(kind==='setup'){
    const panel=$('#setup-'+id)
    const opening=panel.hidden
    const prerequisite = id!=='village' && !data.villages.length ? 'village'
      : id==='field' && !data.farmers.length ? 'farmer' : ''
    if(prerequisite){
      $('#notice').textContent='First add a '+prerequisite+'.'
      const step=$('[aria-controls="setup-'+prerequisite+'"]')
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
  if(kind==='village'){
    const place=main.querySelector('form[data-action="location:'+id+'"]')
    if(place){
      for(let parent=place.closest('details');parent;parent=parent.parentElement.closest('details'))parent.open=true
      place.elements.name.focus()
    }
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
  if(kind==='invoice'){
    showBillingView('')
    if(params.get('invoice')===id)$('[name=invoice]').focus()
    else navigate('invoice',id)
  }
  if(kind==='showHeld'){
    showBillingView('held')
    $('#billing-details').scrollIntoView({block:'nearest'})
  }
  if(['use','new','farmer'].includes(kind)){
    const booking=$('form[data-action=book]')
    if(!booking)return
    if(kind==='use')booking.elements.farmer_id.value=action.split(':')[2]||''
    if(kind==='farmer') booking.elements.farmer_id.value=id
    else booking.elements.request.value=id||'new'
    plots()
    if(kind==='farmer' && action.split(':')[2])booking.elements.field_id.value=action.split(':')[2]
    agreement()
    booking.querySelector('.booking-picker input').focus()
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

async function createRecord(node){
  const values=Object.fromEntries(new FormData(node))
  switch(node.dataset.action){
    case 'village':
      return api('villages',{name:values.name,zone:values.zone,factor:values.factor||null,...locationValues(node)})
    case 'farmer':
      return api('farmers',{...values,village_id:Number(values.village_id)})
    case 'field':
      return api('fields',{...values,farmer_id:Number(values.farmer_id),village_id:Number(values.village_id)})
  }
}

// Use the original setup form and its validators. A village can be created
// inside a farmer or field dialog without replacing either parent form.
function quickAdd(kind,origin,term=''){
  const book=$('form[data-action=book]')
  const inputs=book.elements
  const source=$('#setup-'+kind)
  const node=source.querySelector('form')
  if(!node)return
  const dialog=document.createElement('dialog')
  dialog.className='quick-add'
  dialog.setAttribute('aria-label','Add '+kind)
  dialog.innerHTML='<section><h2>Add '+kind+'</h2><button type="button">Cancel</button></section>'
  const cancel=dialog.querySelector('button')
  const fields=node.elements
  const initial=new FormData(node)
  const edited=fields.village_id?.dataset.edited
  node.querySelector('.error')?.remove()
  if(kind==='field'){
    if(inputs.farmer_id.value){
      fields.farmer_id.value=inputs.farmer_id.value
      fields.farmer_id.dispatchEvent(new Event('change',{bubbles:true}))
    }
    if(term&&!fields.label.value)fields.label.value=term
  }else{
    const input=kind==='farmer'&&/^[+0-9 ()-]+$/.test(term)?fields.phone:fields.namedItem('name')
    if(term&&!input.value)input.value=term
    if(kind==='farmer'){
      const village=origin.form.elements.village_id?.value
      if(village)fields.village_id.value=village
      fields.phone.dispatchEvent(new Event('input',{bubbles:true}))
    }
  }
  dialog.append(node)
  main.append(dialog)
  cancel.onclick=()=>dialog.close()
  dialog.oncancel=e=>{if(cancel.disabled)e.preventDefault()}
  dialog.onclose=()=>{
    source.append(node)
    dialog.remove()
    if(!dialog.returnValue){
      for(const [key,value] of initial)fields[key].value=value
      if(fields.village_id){
        if(edited)fields.village_id.dataset.edited=edited
        else delete fields.village_id.dataset.edited
      }
      node.querySelector('.error')?.remove()
      node.querySelector('.preview')?.replaceChildren()
      node.querySelector('output')?.replaceChildren()
      node.querySelectorAll('.field-feedback').forEach(hint=>hint.textContent='')
      if(fields.phone)fields.phone.dispatchEvent(new Event('input',{bubbles:true}))
    }
    const focus=origin.closest('.booking-picker')?.querySelector('input')||origin
    if(!dialog.returnValue && focus.isConnected)focus.focus({preventScroll:true})
  }
  dialog.showModal()
  node.querySelector('input,select')?.focus()
  dialog.save=async()=>{
    cancel.disabled=true
    let record
    try{record=await createRecord(node)}finally{cancel.disabled=false}
    if(!dialog.isConnected||!dialog.open)return
    if(kind==='village'){
      data.villages.push(record)
      for(const select of main.querySelectorAll('select[name=village_id]'))select.add(new Option(record.name,record.id),2)
      $('.saved-villages').innerHTML=savedVillages(data.villages)
    }
    if(kind==='farmer'){
      const village=data.villages.find(v=>v.id===record.village_id)
      const farmer={...record,village_name:village.name,fields:[],khata_p:0}
      data.farmers.push(farmer)
      for(const select of main.querySelectorAll('select[name=farmer_id]')){
        select.add(new Option(farmerOptions([farmer])[0][1],farmer.id),select.form===book?1:2)
      }
    }
    if(kind==='field')data.farmers.find(f=>f.id===record.farmer_id).fields.push(record)
    node.reset()
    if(fields.phone)fields.phone.dispatchEvent(new Event('input',{bubbles:true}))
    node.querySelector('.preview')?.replaceChildren()
    node.querySelector('output')?.replaceChildren()
    node.querySelectorAll('.field-feedback').forEach(hint=>hint.textContent='')
    if(fields.village_id)delete fields.village_id.dataset.edited
    dialog.close('saved')
    if(origin.form!==book){
      origin.value=record.id
      if(kind==='village')origin.dataset.edited='true'
      origin.dispatchEvent(new Event('input',{bubbles:true}))
      origin.dispatchEvent(new Event('change',{bubbles:true}))
    }else{
      inputs.farmer_id.value=kind==='farmer'?record.id:record.farmer_id
      plots()
      if(kind==='field')inputs.field_id.value=record.id
      agreement()
      focusBookingField(book)
    }
    const query=$('.setup-search input')
    if(query.value)filter(query)
    updateSetupSteps()
  }
}

async function submit(formNode){
  const [kind,id]=formNode.dataset.action.split(':')
  const values=Object.fromEntries(new FormData(formNode))
  const state=formNode.dataset
  const retryKey=()=>state.key ||= crypto.randomUUID()
  switch(kind){
    case 'account':{
      if(!values.password) delete values.password
      if(state.requestId)values.request_id=Number(state.requestId)
      else if(id)values.active=Boolean(values.active)
      values.operator_id=Number(values.operator_id)||null
      await api(id?'users/'+id:'users',values,id?'PATCH':'POST')
      inbox.refresh()
      if(state.requestId)return 'Access approved. The user can sign in with their new role.'
      return id?'Access updated.':'Staff account created.'
    }
    case 'call':
      selectedRequest=(await api('inbox/simulate-call',{...values,batch_key:retryKey()})).id
      return 'Request logged.'
    case 'village':{
      selectedVillage=(await createRecord(formNode)).id
      return 'Village saved. Next, add a farmer.'
    }
    case 'location':
      await api('villages/'+id+'/location',locationValues(formNode),'PUT')
      return 'Village location saved.'
    case 'farmer':
      selectedFarmer=(await createRecord(formNode)).id
      return 'Farmer saved. Add a field for booking.'
    case 'field':
      selectedFarmer=Number(values.farmer_id)
      await createRecord(formNode)
      return 'Field saved.'
    case 'book':{
      const farmer=data.farmers.find(f=>f.id===Number(values.farmer_id))
      if(!farmer?.fields.some(field=>field.id===Number(values.field_id)))throw Error('Add or select a field for this farmer before queuing.')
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
      selectedRequest=''
      return result.items[0].ticket+' queued. Assign a slot on Dispatch.'
    }
    case 'operator':
      await api('operators',{name:values.name,code:values.code,home_zone:values.home_zone,wage_hour_p:paise(values.wage)})
      return 'Operator registered.'
    case 'editOperator':
      await api('operators/'+id,{name:values.name,home_zone:values.home_zone,wage_hour_p:paise(values.wage),available:values.available==='yes'},'PATCH')
      return 'Operator updated.'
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
      return delay?'Reservation released. Ticket requeued.':'Slot confirmed. View the assignment in Jobs.'
    }
    case 'start':
      await api('assignments/'+id+'/start',values)
      return 'Job started.'
    case 'diesel':
      await api('segments/'+id+'/diesel',{liters:values.liters,cost_p:paise(values.cost),entry_key:retryKey()})
      return 'Diesel recorded.'
    case 'finish':{
      const {issue,photo,variance,...work}=values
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
  validateFields(node)
  if(!node.reportValidity())return
  const current=version
  const button=event.submitter||node.querySelector('button.primary')
  if(button.disabled||node.getAttribute('aria-busy')==='true')return
  node.setAttribute('aria-busy','true')
  node.querySelector('.error')?.remove()
  const label=button.textContent
  button.disabled=true
  button.textContent='Working…'
  try{
    const dialog=node.closest('dialog.quick-add')
    if(dialog)return await dialog.save()
    const message=await submit(node)
    if(message&&version===current){
      window.scrollTo(0,0)
      const setup=node.closest('.setup')
      const draft=setup?new FormData($('form[data-action=book]')):null
      await render(message)
      if(draft && version===current+1 && $('form[data-action=book]')){
        const book=$('form[data-action=book]')
        // Keep the service and requested times across a successful setup save.
        // Farmer and field creation still use the original post-save selection.
        for(const key of ['request','service','start','end'])book.elements[key].value=draft.get(key)
        if(!['farmer','field'].includes(node.dataset.action)){
          book.elements.farmer_id.value=draft.get('farmer_id')
          plots()
          book.elements.field_id.value=draft.get('field_id')
        }
        validateFields(book)
        agreement()
        showFieldFeedback(book.elements.start)
        showFieldFeedback(book.elements.end)
      }
    }
  }catch(error){
    const alert=document.createElement('div')
    alert.className='error'
    alert.role='alert'
    alert.textContent=error.message
    button.before(alert)
    alert.scrollIntoView({block:'nearest'})
  }finally{
    node.removeAttribute('aria-busy')
    button.disabled=false
    button.textContent=label
  }
}
mountHelp({allowed,api,india,money,time,activePage:()=>page,applyDraft(draft){
  const form=main.querySelector('form[data-action=book]')
  if(!form)throw Error('Open Desk & Booking to apply this draft.')
  const book=form.elements
  const farmer=data.farmers.find(f=>f.id===draft.farmer_id)
  if(!farmer?.fields.some(plot=>plot.id===draft.field_id))throw Error('Refresh Desk to load this field.')
  book.farmer_id.value=draft.farmer_id
  plots()
  for(const key of ['field_id','service','start','end'])book[key].value=draft[key]
  validateFields(form)
  showFieldFeedback(book.start)
  showFieldFeedback(book.end)
  agreement()
  $('#agreement').insertAdjacentHTML('beforeend',row('60-minute preview · no reservation',draft.availability))
  focusBookingField(form)
}})
window.onhashchange=()=>{
  $('dialog')?.close()
  window.scrollTo(0,0)
  render()
}
render()
