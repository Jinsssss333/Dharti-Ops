// Search only static navigation targets. A role's records are never suggestion data.
export function featureList(allowed,pages){
  const entries=allowed.map(key=>({key,label:pages[key][1],terms:pages[key][0]}))
  function add(key,label,terms,target){
    if(allowed.includes(key))entries.push({key,label,terms,target})
  }
  add('desk','Find a farmer or village','phone search survey field lookup','[name=search]')
  add('desk','New booking ticket','create add farmer request hire','[data-action=book] .booking-picker input')
  add('desk','Log a call','phone missed voice request','[data-action=call] [name=phone]')
  add('desk','Add village','new location pin map','setup:village')
  add('desk','Add farmer','new register phone','setup:farmer')
  add('desk','Add field','new survey crop acres bigha','setup:field')
  add('desk','Zone summary','village fleet travel khata operations','[data-action=zones]')
  if(allowed.includes('jobs'))add(allowed.includes('desk')?'desk':'jobs','Rental map','locations pins machinery rentals contact','[data-section=rentals]')
  if(allowed.includes('desk')){
    add('dispatch','Machine and crew roster','equipment availability operator tractor drill combine','[data-section=roster]')
    add('dispatch','Dispatch queue','schedule slot assign booking match','[data-section=queue]')
    add('dispatch','Confirmed assignments','delay rain reschedule','[data-section=assigned]')
  }
  add('jobs','Shift date','jobs operator schedule','[name=day]')
  add('store','Tool checkout','rent issue pump sprayer deposit serial','[name=serial]')
  add('store','Tool returns','inspection loan overdue damage','[data-section=returns]')
  add('store','Schedule repair','open maintenance equipment mechanic','[data-action=maintenance] select')
  add('store','Register spare part','stock inventory add','[data-action=part] input')
  add('billing','Record payment','receipt invoices cash upi','[name=invoice]')
  add('billing','Mandi Khata','deferred credit dues reminder','[data-section=khata]')
  add('billing','Billing on hold','dispute review','[data-section=held]')
  add('access','Create staff account','user new role password login','[data-action=account] [name=name]')
  add('access','Edit access','manage staff user role permissions disable reset password directory','[data-action=chooseStaff]')
  add('access','Audit history','activity changes logs','[data-section=audit]')
  if(allowed.includes('access')){
    add('dispatch','Register operator','new driver add wage','[data-action=operator] [name=name]')
    add('store','Register equipment','new machine asset tractor add','[data-action=asset] input')
    add('billing','Owner reports','dates income cost revenue export pdf','[name=from]')
    add('billing','Balances by village and farmer','dues outstanding overdue','[data-section=balances]')
    add('billing','Machine performance','income diesel repairs operating costs utilization usage idle','[data-section=machines]')
    add('billing','Operator payroll','salary pay wages','[data-section=payroll]')
    add('billing','Tractor instalments','emi loan','[data-action=emi] select')
    add('billing','Harvester subsidy','claim combine','[data-action=claim] select')
  }
  if(!allowed.includes('access'))entries.push({label:'Request access',terms:'permission ask',target:'requestAccess'})
  entries.push({label:'Inbox',terms:'notifications requests',target:'inbox'},
    {label:'My account',terms:'password sign out profile',target:'account'},
    {label:'Dharti Copilot',terms:'support help chat faq',target:'help'})
  return entries
}

export function mountSearch(allowed,pages,jump){
  const entries=featureList(allowed,pages)
  const input=document.querySelector('#feature-query')
  const list=document.querySelector('#feature-options')
  const status=document.querySelector('#feature-status')
  let matches=[], index=-1
  function hide(){
    index=-1
    matches=[]
    input.removeAttribute('aria-activedescendant')
    input.setAttribute('aria-expanded','false')
    list.hidden=true
    list.replaceChildren()
    status.textContent=''
  }
  function suggest(){
    hide()
    const term=input.value.trim().toLowerCase()
    if(!term)return
    const words=term.split(/\s+/)
    matches=entries.filter(e=>{
      const source=(e.label+' '+e.terms).toLowerCase()
      return words.every(word=>source.includes(word))
    }).sort((a,b)=>Number(b.label.toLowerCase().startsWith(term))-Number(a.label.toLowerCase().startsWith(term)))
    if(!matches.length){status.textContent='No matching features';return}
    matches.forEach((entry,i)=>{
      const item=document.createElement('div')
      item.setAttribute('role','option')
      item.id='feature-'+i
      item.dataset.index=i
      item.textContent=entry.label
      if(entry.key && entry.target){
        const section=document.createElement('small')
        section.textContent=pages[entry.key][0]
        item.append(section)
      }
      list.append(item)
    })
    list.hidden=false
    input.setAttribute('aria-expanded','true')
  }
  function select(i){
    const chosen=matches[i]
    if(!chosen)return
    input.value=''
    hide()
    input.blur()
    jump(chosen)
  }
  input.oninput=suggest
  input.onfocus=suggest
  input.onblur=hide
  list.onmousedown=e=>e.preventDefault()
  list.onclick=e=>select(e.target.closest('[role=option]')?.dataset.index)
  input.onkeydown=e=>{
    if(e.key==='Escape'){e.preventDefault();input.value='';hide()}
    if(!matches.length)return
    if(e.key==='Enter'){e.preventDefault();select(index<0?0:index)}
    if(!['ArrowDown','ArrowUp'].includes(e.key))return
    e.preventDefault()
    index=index===-1 && e.key==='ArrowUp'?matches.length-1:(index+(e.key==='ArrowDown'?1:-1)+matches.length)%matches.length
    Array.from(list.children).forEach((option,i)=>option.setAttribute('aria-selected',String(index===i)))
    const active=list.children[index]
    input.setAttribute('aria-activedescendant',active.id)
    active.scrollIntoView({block:'nearest'})
  }
  document.addEventListener('keydown',e=>{
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'&&!document.querySelector('dialog[open]')){
      e.preventDefault()
      input.focus()
      input.select()
    }
  })
}
