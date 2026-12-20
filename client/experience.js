// Presentation only. Shortcuts fill the existing controls and trigger their
// normal validation. No requests, permissions or persistence live here.
const resources = {TRACTOR:'Tractor',ROTAVATOR:'Rotavator',DRILL:'Drill',COMBINE:'Combine',operators:'Operator'}

export function rosterCounts(board){
  return '<div class="roster">'+Object.entries(resources).map(([key,label])=>{
    const free=board.free_counts[key]
    const total=key==='operators'?board.operators.length:board.assets.filter(a=>a.kind===key).length
    return `<div><span>${label}s</span><mark class="${free?'':'wait'}">${free} free</mark><small>of ${total}</small></div>`
  }).join('')+(board.reapers?.length?
    '<div><span>Straw reapers</span><small class="inventory-count">'+board.reapers.length+' registered · offers only</small></div>':'')+'</div>'
}

export function queueSummary(ticket,board,escape,time,india){
  const required=ticket.service==='HARVEST'?['COMBINE','operators']:['TRACTOR',ticket.service,'operators']
  const missing=required.filter(key=>board.free_counts[key]===0).map(key=>resources[key])
  const start=india(new Date(ticket.window_start_at)).slice(0,10)
  const end=india(new Date(ticket.window_end_at)).slice(0,10)
  const state=Date.parse(ticket.window_end_at)<=Date.now()?'Window ended':
    board.day<start||board.day>end?'Outside selected date':
    missing.length?'Unavailable this shift · '+missing.join(', '):''
  const service=ticket.service==='HARVEST'?'Harvest':resources[ticket.service]||ticket.service
  return `<span class="queue-summary"><span><b>${escape(ticket.ticket)}</b> ${escape(ticket.farmer)}</span>
    <small>${escape(service)} · ${Number(ticket.agreed_acres)} ac · ${escape(ticket.zone)} · ${escape(time(ticket.window_start_at))}</small>
    ${state?'<small class="shortage">'+escape(state)+'</small>':''}</span>`
}

export function shiftPicker(field,day,india){
  const buttons=['Today','Tomorrow'].map((label,index)=>{
    const date=india(new Date(Date.now()+index*86400000)).slice(0,10)
    return `<button type="button" data-shift="${date}" aria-pressed="${day===date}">${label}</button>`
  })
  return '<div class="shift">'+field+'<div class="quick-options">'+buttons.join('')+'</div></div>'
}

export function windowShortcuts(){
  return '<div class="quick-options" role="group" aria-label="Booking window">'+
    '<button type="button" data-window="am">Tomorrow AM</button>'+
    '<button type="button" data-window="pm">Tomorrow PM</button>'+
    '<button type="button" data-window="day">Full day tomorrow</button></div>'
}

function fill(input,value){
  input.value=value
  input.dispatchEvent(new Event('input',{bubbles:true}))
  input.dispatchEvent(new Event('change',{bubbles:true}))
}

export function enhanceForms(main,data,india){
  for(const shortcut of main.querySelectorAll('[data-shift]')){
    shortcut.onclick=()=>{
      const day=main.querySelector('[name=day]')
      if(day.value!==shortcut.dataset.shift)fill(day,shortcut.dataset.shift)
    }
  }
  const book=main.querySelector('form[data-action=book]')
  if(book){
    for(const control of book.querySelectorAll('[data-window]')){
      control.onclick=()=>{
        const tomorrow=india(new Date(Date.now()+86400000)).slice(0,10)
        const period=control.dataset.window
        fill(book.elements.start,tomorrow+(period==='pm'?'T12:00':'T06:00'))
        fill(book.elements.end,tomorrow+(period==='am'?'T12:00':'T18:00'))
      }
    }
    const field=main.querySelector('form[data-action=field]')
    field.elements.village_id.addEventListener('change',event=>{
      if(event.isTrusted)field.elements.village_id.dataset.edited='true'
    })
    field.elements.farmer_id.addEventListener('change',()=>{
      const farmer=data.farmers.find(f=>f.id===Number(field.elements.farmer_id.value))
      if(farmer && !field.elements.village_id.dataset.edited)fill(field.elements.village_id,farmer.village_id)
    })
    const farmer=main.querySelector('form[data-action=farmer]')
    const reuse=document.createElement('button')
    reuse.type='button'
    reuse.className='use-number'
    farmer.elements.phone.closest('label').after(reuse)
    const request=()=>data.requests.find(r=>r.id===Number(book.elements.request.value))
    const offerNumber=()=>{
      const call=request()
      reuse.dataset.request=call?.id||''
      reuse.hidden=!call||!!farmer.elements.phone.value
      reuse.textContent=call?'Use caller number · '+call.phone:''
    }
    reuse.onclick=()=>{
      const call=request()
      if(call && reuse.dataset.request===String(call.id))fill(farmer.elements.phone,call.phone)
      offerNumber()
    }
    farmer.elements.phone.oninput=offerNumber
    book.elements.request.addEventListener('change',offerNumber)
    main.querySelector('[data-action="setup:farmer"]').addEventListener('click',offerNumber)
    offerNumber()
  }
  const due=main.querySelector('[name=due_at]')
  if(due){
    const choices=document.createElement('div')
    choices.className='quick-options'
    for(const days of [1,2,3,7]){
      const control=document.createElement('button')
      control.type='button'
      control.textContent=days===1?'1 day':days+' days'
      control.onclick=()=>fill(due,india(new Date(Date.now()+days*86400000)))
      choices.append(control)
    }
    due.closest('.fields').after(choices)
  }
  for(const input of main.querySelectorAll('input[name=phone]')){
    input.placeholder='10 digits or +91 followed by 10 digits'
  }
}

let feedbackId=0
export function showFieldFeedback(input){
  if(!input.matches('input[name=phone],input[name=login],input[type=datetime-local],input[name=due_on],input[name=damage]'))return
  const label=input.closest('label')
  let hint=label.querySelector('.field-feedback')
  if(!hint){
    hint=document.createElement('span')
    hint.className='field-feedback'
    hint.id='field-feedback-'+(++feedbackId)
    hint.setAttribute('aria-live','polite')
    input.setAttribute('aria-describedby',hint.id)
    label.append(hint)
  }
  const mobile=input.name==='phone'||input.name==='login'&&/^[+\d]/.test(input.value)&&!input.value.includes('@')
  const invalid=!!input.value&&!input.validity.valid&&(mobile||input.name!=='login')
  input.setAttribute('aria-invalid',String(invalid))
  hint.textContent=invalid?input.validationMessage:mobile&&input.value?'Valid mobile format':''
}
