// Anchors correspond to the five dispatch zones on the local schematic.
// Actual locations are the saved village pins, accessible from the details.
const zones = {
  DEP:['Depalpur',15,32], HAT:['Hatod',40.5,41], SAN:['Sanwer',71,25],
  MHO:['Mhow',23,81], RAU:['Rau',53,69]
}
const sample = [
  {zone:'DEP',village:'Depalpur',farmer:'Meera Patel',machines:['Tractor','Seed drill'],states:['ACTIVE']},
  {zone:'SAN',village:'Sanwer',farmer:'Ravi Singh',machines:['Combine'],states:['RESERVED']},
  {zone:'RAU',village:'Rau',farmer:'Asha Verma',machines:['Tractor','Rotavator'],states:['ACTIVE']}
]
const labels = {ACTIVE:'In progress', RESERVED:'Reserved', OUT:'On loan'}
const quantity=n=>n+' machine'+(n===1?'':'s')
const count=rows=>new Set(rows.flatMap(row=>row.machines)).size
const phoneIcon='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 3h3l2 5-2 2a15 15 0 0 0 6 6l2-2 5 2v3a2 2 0 0 1-2 2C10 20 4 14 3 5a2 2 0 0 1 2-2Z"/></svg>'

function locationLink(row){
  const query=row.latitude!=null && row.longitude!=null ? row.latitude+','+row.longitude :
    [row.village,row.district,'India'].filter(Boolean).join(', ')
  return 'https://www.google.com/maps/search/?api=1&query='+encodeURIComponent(query)
}

function contactCard(row,demo,escape){
  const phone=String(row.phone||'').trim()
  const callable=/^(?:\+91)?[6-9]\d{9}$/.test(phone)
  const call=callable?'<a class="btn primary" href="tel:'+ (phone.startsWith('+')?phone:'+91'+phone)+'">'+phoneIcon+'Call farmer</a>':
    '<small>Contact number unavailable</small>'
  const location='<a class="btn" target="_blank" rel="noopener noreferrer" href="'+locationLink(row)+'">Google Maps ↗</a>'
  return '<div class="rental-contact"><strong>'+escape(row.farmer)+' · '+escape(row.village)+'</strong>'+
    '<small>'+row.states.map(state=>labels[state]).join(' · ')+' · '+quantity(row.machines.length)+'</small>'+
    '<p>'+escape(row.machines.join(' · '))+'</p><div class="actions">'+
    (demo?'<button type="button" disabled>'+phoneIcon+'Call farmer</button>':call)+location+'</div></div>'
}

export async function mountRentalMap(root,{api,escape,day}){
  const endpoint=zone=>{
    const query=new URLSearchParams()
    if(day)query.set('day',day)
    if(zone)query.set('zone',zone)
    return 'rental-map'+(query.size?'?'+query:'')
  }
  async function details(zone,rows,demo){
    const dialog=document.createElement('dialog')
    dialog.className='rental-details'
    dialog.setAttribute('aria-labelledby','pin-title')
    dialog.innerHTML='<section><h2 id="pin-title">'+zones[zone][0]+' area</h2><button type="button">Close</button></section>'+
      (demo?'<p class="sample-message">Sample rentals · Calls disabled</p>':'')+'<div role="status">Checking allocations…</div>'
    dialog.querySelector('button').onclick=()=>dialog.close()
    dialog.onclose=()=>dialog.remove()
    document.body.append(dialog)
    dialog.showModal()
    const body=dialog.querySelector('[role=status]')
    try{
      const current=demo?rows:(await api(endpoint(zone))).items
      if(!dialog.open)return
      body.innerHTML=current.map(r=>contactCard(r,demo,escape)).join('')||'<p>No current allocations in this area.</p>'
    }catch(error){body.textContent=error.message}
  }

  function draw(items,demo){
    const rows=demo?sample:items
    root.innerHTML='<div class="rental-surface" role="group" aria-label="Indore area schematic">'+
      '<span class="city-name">Indore</span><span class="map-north" aria-hidden="true">N</span>'+
      (demo?'<span class="sample-label">Sample map</span>':'')+
      '<div class="pin-tip" role="tooltip" hidden></div></div>'+
      '<div class="map-key">'+(rows.length?'<span>On hire</span><span>Reserved</span>':'<small>No allocations'+(day?' this shift':' yet')+'</small>')+
      (!items.length && !day?'<button type="button">'+(demo?'Hide sample':'Show sample')+'</button>':'<small>By zone</small>')+'</div>'
    const toggle=root.querySelector('.map-key button')
    if(toggle)toggle.onclick=()=>{draw(items,!demo);root.querySelector('.map-key button').focus({preventScroll:true})}
    const surface=root.querySelector('.rental-surface')
    const tip=root.querySelector('.pin-tip')
    for(const [zone,[name,x,y]] of Object.entries(zones)){
      const group=rows.filter(row=>row.zone===zone)
      const point=document.createElement('div')
      point.className='rental-point'
      point.style.left=x+'%'
      point.style.top=y+'%'
      const caption=document.createElement('span')
      caption.textContent=name
      point.append(caption)
      surface.append(point)
      if(!group.length)continue
      const pin=document.createElement('button')
      const reserved=group.every(r=>r.states.every(s=>s==='RESERVED'))
      pin.className='rental-pin'+(reserved?' reserved':'')
      pin.type='button'
      pin.setAttribute('aria-haspopup','dialog')
      pin.setAttribute('aria-label',name+' · '+quantity(count(group))+' · '+group.map(r=>r.farmer).join(', '))
      pin.innerHTML='<b>'+count(group)+'</b>'
      point.prepend(pin)
      function preview(){
        tip.innerHTML=group.slice(0,3).map(r=>'<div><strong>'+escape(r.village)+'</strong><small>'+
          escape(r.farmer)+' · '+quantity(r.machines.length)+'</small></div>').join('')+
          (group.length>3?'<small>+'+(group.length-3)+' more</small>':'')
        tip.hidden=false
        const left=surface.clientWidth*x/100
        const top=surface.clientHeight*y/100
        tip.style.left=Math.max(6,Math.min(surface.clientWidth-tip.offsetWidth-6,left-tip.offsetWidth/2))+'px'
        tip.style.top=Math.max(6,top>tip.offsetHeight+50?top-tip.offsetHeight-47:
          Math.min(top+22,surface.clientHeight-tip.offsetHeight-6))+'px'
      }
      pin.onmouseenter=pin.onfocus=preview
      pin.onmouseleave=pin.onblur=()=>{tip.hidden=true}
      pin.onkeydown=e=>{if(e.key==='Escape')tip.hidden=true}
      pin.onclick=()=>{tip.hidden=true;details(zone,group,demo)}
    }
  }
  try{
    const {items}=await api(endpoint())
    if(root.isConnected)draw(items,!day && !items.length)
  }catch(error){
    root.innerHTML='<p role="alert">'+escape(error.message)+'</p><button type="button">Retry map</button>'
    root.querySelector('button').onclick=()=>mountRentalMap(root,{api,escape,day})
  }
}
