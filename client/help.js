// Static help and the existing read-only reports. No text leaves this workspace.
const topics=[
  ['desk','How do I book a machine?',/book|ticket|request|missed call|voice note/, 'Check Village & farmer setup first. Find the farmer and select their field. Choose the service and a future window, then queue the ticket. For a logged call, use the request in Calls and requests.'],
  ['desk','Add a farmer or field',/farmer|field|village|bigha|survey|acre|phone/, 'Search by name, village, mobile or survey number before adding anyone. Add the village, then the farmer and field. Bigha needs a local acres-per-bigha factor.'],
  ['desk','What are the hire rates?',/rates?|prices?|rent|how much/, 'Rotavator ₹1,000/hour, seed drill ₹900/acre, combine ₹2,000/acre. Pumps and sprayers cost ₹300/day with a ₹1,000 deposit.'],
  ['desk','How do I assign a crew?',/dispatch|crew|queue|slot|\bschedule/, 'In Dispatch, pick a shift and expand a waiting ticket. Check duration, then choose Auto-match crew. Review travel, crew and time before confirming. Earlier eligible tickets take priority.'],
  ['desk','Rain delay',/rain|reschedule|delay/, 'Under Confirmed assignments, preview a delay on one ticket or move future reservations for a village by one day. Review the change before confirming.'],
  ['billing','Collect a payment',/payment|cash|upi|invoice|bill|khata|receipt|remind/, 'In Billing, choose the invoice and enter the amount collected. For UPI, verify the 12-digit reference first. Use Mandi Khata to agree a later due date or record a reminder.'],
  ['jobs','Start or finish a job',/job|start|finish|meter|photo|wet soil|signature|dispute/, 'Open the assignment and verify the opening meter. At finish enter the closing meter, excluded minutes and acres, attach the photo and record the farmer’s decision. A dispute holds billing.'],
  ['jobs','Record a diesel fill',/diesel|fuel/, 'Open the active job, expand Record diesel and enter litres and total cost for that fill.'],
  ['jobs','Report a breakdown',/breakdown|broke|fault|interrupt/, 'In the active job enter the meter, downtime, completed acres and farmer review. Include a photo for completed work. Fill in Breakdown issue and confirm the interruption.'],
  ['store','Check out or return a tool',/tool|sprayer|pump|deposit|damage|return|checkout/, 'Find the serial, choose the borrower and enter condition and due time. On return record condition and damage. The deposit covers up to ₹1,000 in damage. Late fees are separate.'],
  ['store','Repair or service equipment',/repair|parts?|service|maintenance|stock/, 'Review Repairs and Scheduled service due in Store. Check spare parts, then record the repair cost and next service meter when required.'],
  ['access','Manage operator availability',/operator|away|absent|roster|wage/, 'Open Dispatch, expand View equipment and operators, then choose the operator. Change availability or hourly wage and save. Reschedule existing assignments before marking someone away.'],
  ['access','Add equipment',/register|add equipment|new machine|rotavator/, 'In Store, expand Register equipment. Enter a unique code, type, home zone and current meter. Add a service target to track maintenance.'],
  ['access','Manage staff access',/staff|permission|role|account|access/, 'Open Team & access. In Staff directory, select Edit access and choose a staff member. Set their role and account status. Field operator accounts need a linked operator. Saving signs that person out.'],
  ['access','Owner reports',/report|profit|income|cost|export|payroll|emi|subsidy|utili[sz]ation/, 'In Billing, choose a date range. Under Payment recording, select Related details for machine performance, village balances, payroll, instalments or subsidy claims. Download the report PDF to share machine costs and usage.'],
  ['all','Change my password',/password|sign out|logout/, 'Open your initials at the top of the screen. Choose Change password or Sign out.'],
]

export function mountHelp({allowed,api,india,money,time,activePage,applyDraft}){
  const can=key=>allowed.includes(key)
  const faq=topics.filter(([key])=>key==='all'||can(key))
  const panel=document.querySelector('#help-panel')
  const toggle=document.querySelector('#help-toggle')
  const form=panel.querySelector('form')
  const input=form.elements.text
  const draftMode=panel.querySelector('#draft-mode')
  const log=panel.querySelector('#conversation')
  const presets=panel.querySelector('.help-presets')
  const scroll=panel.querySelector('.help-body')
  const send=form.querySelector('[type=submit]')
  const reveal=()=>{scroll.scrollTop=scroll.scrollHeight}
  let busy=false
  function message(text,kind='reply'){
    const bubble=document.createElement('div')
    bubble.className='bubble '+kind
    bubble.textContent=text
    log.append(bubble)
    reveal()
    return bubble
  }
  function option(parent,text,handler){
    const button=document.createElement('button')
    button.type='button'
    button.textContent=text
    button.onclick=()=>{if(!busy)handler()}
    parent.append(button)
    return button
  }
  function setDraft(on){
    draftMode.hidden=!on
    input.placeholder=on?'Enter call notes…':'Type a question…'
    send.textContent=on?'Preview':'Send'
    input.maxLength=2000
  }
  function beginDraft(){
    if(activePage()!=='desk'){
      message('Open Desk & Booking to prepare a draft.')
      return
    }
    setDraft(true)
    presets.replaceChildren()
    message('Enter the saved farmer, village, crop, service and timing. For example, use “seed drill tomorrow morning” after the farmer and field details.')
    input.focus()
  }
  function showTopics(all=false){
    presets.replaceChildren()
    setDraft(false)
    const askPreset=label=>option(presets,label,()=>ask(label))
    if(can('dispatch'))askPreset('Which machines are free?')
    if(can('desk')){
      askPreset('Overdue tools')
      askPreset('Village dues')
      if(can('access'))askPreset('Highest tractor diesel cost')
      if(activePage()==='desk')option(presets,'Draft from call notes',beginDraft)
    }
    if(can('store')&&!can('desk'))askPreset('Which tools are overdue?')
    if(can('jobs')&&!can('desk'))askPreset('My jobs today')
    const choices=all?faq:faq.filter(([key])=>key===activePage()).slice(0,3)
    for(const [,title,,answer] of choices)option(presets,title,()=>{
      message(title,'question')
      message(answer)
      presets.replaceChildren()
      reveal()
    })
    if(log.childElementCount===1)scroll.scrollTop=0
    else presets.scrollIntoView({block:'start'})
  }
  async function answer(question){
    const q=question.toLowerCase()
    const day=india(new Date(Date.now()+(/tomorrow/.test(q)?86400000:0))).slice(0,10)
    if(can('jobs')&&!can('desk') && /my jobs|my shift|my assignments/.test(q)){
      const {items}=await api('jobs?day='+day)
      return items.map(j=>j.ticket+' · '+j.service+' · '+time(j.start_at)).join('\n')||'No assigned jobs on '+day+'.'
    }
    if(can('dispatch') && /free|availability|available|how many/.test(q) && /machine|fleet|tractor|drill|rotavator|combine|crew|operator/.test(q) && !/operator availability/.test(q)){
      const board=await api('dispatch?day='+day)
      const n=board.free_counts
      return 'Free on '+day+' (IST)\n'+n.TRACTOR+' tractors · '+n.DRILL+' drills · '+n.COMBINE+' combines · '+n.ROTAVATOR+' rotavators · '+n.operators+' operators.\nCheck the specific slot in Dispatch.'
    }
    const overdue=/overdue|late (tools|pumps|sprayers)|tools.*late/.test(q)
    if(can('store')&&!can('desk')&&overdue){
      const stock=await api('store')
      return stock.rentals.filter(r=>r.overdue).map(r=>r.code+' · '+r.days_overdue+' days late').join('\n')||'No overdue tools.'
    }
    if(can('desk') && (overdue || /dues|unpaid|khata/.test(q)&&!/^how (to|do)/.test(q) ||
        can('access')&&/diesel/.test(q)&&!/record|log|enter/.test(q))){
      const report=await api('copilot/query',{text:question})
      return report.title+'\n'+(report.items.map(i=>i.label+' · '+(i.due_at?time(i.due_at)+' IST':money(i.amount_p))).join('\n')||'No matching records.')
    }
    const specific=q.match(/\b(rain|delay|reschedule|dispute|breakdown|repair|password|payroll|subsidy|price|rates?|diesel|damage)\b/)?.[0]
    const topic=faq.find(([,title])=>title.toLowerCase()===q)||
      (specific && faq.find(([,,pattern])=>pattern.test(specific)))||
      faq.find(([,,pattern])=>pattern.test(q))
    return topic?.[3]||'I couldn’t match that question. Choose Show topics to see the help available for your role.'
  }
  async function ask(text){
    const question=text.trim()
    if(!question||busy)return
    const draft=!draftMode.hidden
    input.value=''
    presets.replaceChildren()
    message(question,'question')
    if(!draft && can('desk') && /^(draft|prepare)( a)? booking$/.test(question.toLowerCase()))return beginDraft()
    busy=send.disabled=true
    const reply=message('Checking…')
    try{
      if(!draft){
        reply.textContent=await answer(question)
      }else{
        const result=await api('copilot/parse-booking',{text:question})
        reply.textContent=[result.village+' · '+result.crop+' · '+Number(result.acres)+' acres',result.service+' · '+result.start.replace('T',' ')+' IST','60-minute preview · '+result.availability].join('\n')
        option(reply,'Review in booking form',()=>{
          try{
            applyDraft(result)
            close(false)
          }catch(error){message(error.message)}
        })
        setDraft(false)
      }
    }catch(error){
      reply.textContent=error.message
      if(!input.value)input.value=question
    }finally{
      busy=send.disabled=false
      reveal()
    }
  }
  function close(restore=true){
    panel.hidden=true
    toggle.setAttribute('aria-expanded','false')
    if(restore)toggle.focus({preventScroll:true})
  }
  toggle.onclick=()=>{
    if(!panel.hidden)return close()
    panel.hidden=false
    toggle.setAttribute('aria-expanded','true')
    if(!log.childElementCount)message('What do you need help with?')
    if(draftMode.hidden && !busy)showTopics()
    input.focus({preventScroll:true})
  }
  panel.querySelector('#help-close').onclick=()=>close()
  panel.querySelector('.help-topics').onclick=()=>{if(!busy)showTopics(true)}
  draftMode.querySelector('button').onclick=()=>{if(!busy)showTopics()}
  panel.onkeydown=e=>{if(e.key==='Escape')close()}
  document.addEventListener('pointerdown',e=>{
    if(!panel.hidden&&!panel.contains(e.target)&&!toggle.contains(e.target))close(false)
  })
  form.onsubmit=e=>{e.preventDefault();ask(input.value)}
}
