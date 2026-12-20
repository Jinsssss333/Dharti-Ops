const actions={
  call:['Missed call awaiting follow-up','#desk'],
  repair:['Open repair','#store'],
  dispute:['Billing on hold','#billing?view=held'],
  job:['Field assignment','#jobs?day=']
}

export function mountInbox({user,api,escape,time,roleNames,review}){
  const owner=user.role==='OWNER'
  const trigger=document.querySelector('#inbox-button')
  const panel=document.querySelector('#inbox-panel')
  const badge=trigger.querySelector('span')
  const feed=panel.querySelector('.inbox-feed')
  const ask=panel.querySelector('.request-access')
  const storageKey='dharti:inbox-seen:'+user.id
  let seen=0,version=0
  try{seen=Number(localStorage.getItem(storageKey))||0}catch{}
  function close(){
    panel.hidden=true
    trigger.setAttribute('aria-expanded','false')
  }
  function draw({requests,activity}){
    const pending=requests.filter(r=>r.status==='PENDING')
    const latest=[...requests.filter(r=>r.status!=='PENDING'),...activity]
      .sort((a,b)=>Date.parse(b.occurred_at)-Date.parse(a.occurred_at)).slice(0,20)
    if(!panel.hidden){
      seen=Math.max(seen,...latest.map(r=>Date.parse(r.occurred_at)))
      try{localStorage.setItem(storageKey,String(seen))}catch{}
    }
    const count=(owner?pending.length:0)+latest.filter(r=>Date.parse(r.occurred_at)>seen).length
    badge.hidden=!count
    badge.textContent=count>99?'99+':String(count)
    trigger.setAttribute('aria-label',count?'Inbox · '+count+' new or pending':'Inbox')
    ask.hidden=owner||!!pending.length
    if(panel.hidden)return
    const when=r=>'<small>'+escape(time(r.occurred_at))+' IST</small>'
    const entry=r=>{
      if(r.kind){
        const [title,path]=actions[r.kind]
        return '<a href="'+path+(r.kind==='job'?encodeURIComponent(r.day):'')+'"><strong>'+title+
          (r.kind==='call'?'':' · '+escape(r.reference))+'</strong>'+when(r)+'</a>'
      }
      const title=r.status==='PENDING'?(owner?escape(r.requester)+' requested access':'Waiting for owner review'):
        (owner?escape(r.requester)+' · ':'')+(r.status==='APPROVED'?'Approved · '+roleNames[r.granted_role]:'Request declined')
      const content='<strong>'+title+'</strong><p>'+escape(r.description)+'</p>'+when(r)
      return owner&&r.status==='PENDING'?'<button type="button" data-request="'+r.id+'">'+content+'</button>':
        '<div>'+content+'</div>'
    }
    feed.innerHTML=(pending.length?'<h3>Pending review</h3>'+pending.map(entry).join(''):'')+
      (latest.length?'<h3>Recent</h3>'+latest.map(entry).join(''):'')||'<p>No notifications yet.</p>'
    feed.onclick=event=>{
      const button=event.target.closest('[data-request]')
      const request=pending.find(r=>r.id===Number(button?.dataset.request))
      if(owner&&request){close();review(request)}
      if(event.target.closest('a'))close()
    }
  }
  async function refresh(){
    const current=++version
    try{
      const result=await api('inbox')
      if(current===version)draw(result)
    }catch(error){
      if(current!==version)return
      feed.innerHTML='<p role="alert">'+escape(error.message)+'</p><button type="button">Retry</button>'
      feed.querySelector('button').onclick=refresh
    }
  }
  function open(){
    panel.hidden=false
    ask.hidden=true
    trigger.setAttribute('aria-expanded','true')
    feed.innerHTML='<p>Loading…</p>'
    refresh()
  }
  function request(){
    if(owner)return
    close()
    const dialog=document.createElement('dialog')
    dialog.className='access-request'
    dialog.setAttribute('aria-labelledby','request-title')
    dialog.innerHTML='<section><h2 id="request-title">Request access</h2><button type="button">Cancel</button></section>'+
      '<form><label>What access do you need and why?<textarea rows="4" required maxlength="500" name="description" placeholder="Describe the task you need to complete…"></textarea></label>'+
      '<small>Your current role is '+roleNames[user.role]+'. An owner will review your request.</small>'+
      '<p role="alert"></p><button class="primary">Send request</button></form>'
    const cancel=dialog.querySelector('button')
    const submit=dialog.querySelector('.primary')
    cancel.onclick=()=>dialog.close()
    dialog.oncancel=e=>{if(submit.disabled)e.preventDefault()}
    dialog.onclose=()=>dialog.remove()
    dialog.onsubmit=async event=>{
      event.preventDefault()
      if(submit.disabled)return
      const description=event.target.elements.description.value.trim()
      const error=dialog.querySelector('[role=alert]')
      if(!description){error.textContent='Enter what you need access to.';return}
      submit.disabled=cancel.disabled=true
      try{
        await api('access-requests',{description})
        dialog.close()
        trigger.focus()
        open()
      }catch(err){
        error.textContent=err.message
        submit.disabled=cancel.disabled=false
      }
    }
    document.body.append(dialog)
    dialog.showModal()
    dialog.querySelector('textarea').focus()
  }
  ask.onclick=request
  trigger.onclick=()=>panel.hidden?open():close()
  panel.querySelector('.inbox-close').onclick=()=>{close();trigger.focus()}
  document.addEventListener('keydown',event=>{
    if(event.key==='Escape'&&!panel.hidden){close();trigger.focus()}
  })
  const outside=event=>{
    if(!panel.hidden&&!panel.contains(event.target)&&!trigger.contains(event.target))close()
  }
  document.addEventListener('pointerdown',outside)
  document.addEventListener('focusin',outside)
  window.addEventListener('hashchange',close)
  setInterval(()=>{if(!document.hidden && panel.hidden)refresh()},30000)
  refresh()
  return {refresh,open,request}
}
