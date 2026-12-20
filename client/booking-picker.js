// Keep the real select as the form value. Typing filters options without
// committing a different record or allowing a typed name to become an ID.
let sequence=0
export function bookingPicker(select,actions,add){
  if(select.closest('.booking-picker'))return
  const label=select.parentElement
  const id='booking-options-'+(++sequence)
  const wrapper=document.createElement('div')
  wrapper.className='booking-picker'
  const input=document.createElement('input')
  input.type='search'
  input.autocomplete='off'
  input.placeholder=select.name==='farmer_id'?'Find a farmer or phone':'Find a village or survey plot'
  input.setAttribute('role','combobox')
  input.setAttribute('aria-autocomplete','list')
  input.setAttribute('aria-expanded','false')
  input.setAttribute('aria-controls',id)
  const list=document.createElement('div')
  list.className='booking-options'
  list.setAttribute('role','listbox')
  list.hidden=true
  list.id=id
  label.replaceWith(wrapper)
  wrapper.append(label,select,list)
  label.append(input)
  select.tabIndex=-1
  select.setAttribute('aria-hidden','true')
  let index=-1
  function close(){
    list.hidden=true
    list.replaceChildren()
    index=-1
    input.setAttribute('aria-expanded','false')
    input.removeAttribute('aria-activedescendant')
    input.value=select.value?select.selectedOptions[0].textContent:''
  }
  function open(term=''){
    list.replaceChildren()
    index=-1
    input.removeAttribute('aria-activedescendant')
    function option(name,action,choose){
      const item=document.createElement('div')
      item.textContent=name
      item.id=id+'-'+list.childElementCount
      item.className=action?'create-option':''
      item.setAttribute('role','option')
      item.onclick=()=>{close();choose()}
      list.append(item)
    }
    for(const [kind,title] of actions)option('+ '+title,true,()=>add(kind,select,term.trim()))
    const words=term.trim().toLowerCase().split(/\s+/)
    for(const item of select.options){
      if(!item.value || !words.every(w=>item.textContent.toLowerCase().includes(w)))continue
      option(item.textContent,false,()=>{
        if(select.value!==item.value){
          select.value=item.value
          select.dispatchEvent(new Event('change',{bubbles:true}))
        }
      })
    }
    list.hidden=false
    list.scrollTop=0
    input.setAttribute('aria-expanded','true')
    if(list.getBoundingClientRect().bottom>innerHeight-85)list.scrollIntoView({block:'nearest'})
  }
  input.oninput=()=>open(input.value)
  input.onclick=()=>{if(list.hidden){input.select();open()}}
  input.onfocus=()=>input.select()
  input.onblur=close
  list.onmousedown=e=>e.preventDefault()
  input.onkeydown=e=>{
    if(e.key==='Escape'&&!list.hidden){e.preventDefault();close();return}
    if(e.key==='Enter'&&!list.hidden){
      e.preventDefault()
      const match=index<0?list.querySelector('[role=option]:not(.create-option)'):list.children[index]
      match?.click()
      return
    }
    if(!['ArrowDown','ArrowUp'].includes(e.key))return
    e.preventDefault()
    if(list.hidden)open()
    const size=list.children.length
    index=index===-1&&e.key==='ArrowUp'?size-1:(index+(e.key==='ArrowUp'?-1:1)+size)%size
    Array.from(list.children).forEach((opt,n)=>opt.setAttribute('aria-selected',String(n===index)))
    const selected=list.children[index]
    input.setAttribute('aria-activedescendant',selected.id)
    selected.scrollIntoView({block:'nearest'})
  }
  select.addEventListener('change',close)
  select.addEventListener('focus',()=>input.focus())
  select.addEventListener('invalid',e=>{
    e.preventDefault()
    if(select.form.querySelector(':invalid')===select){
      input.focus()
      input.setCustomValidity('Select a saved entry or add a new one.')
      input.reportValidity()
      input.setCustomValidity('')
    }
  })
  close()
}

export function syncBookingPickers(form){
  for(const select of form.querySelectorAll('.booking-picker select')){
    const input=select.parentElement.querySelector('input')
    if(input.getAttribute('aria-expanded')==='false')input.value=select.value?select.selectedOptions[0].textContent:''
  }
}

// Native selectors in setup and in the quick-add dialogs share the same actions.
export function creationOption(select,kind,add){
  const option=new Option('+ Add '+kind,'new:'+kind)
  select.add(option,1)
  let previous=select.value
  select.addEventListener('focus',()=>{previous=select.value})
  select.addEventListener('change',e=>{
    if(select.value!==option.value){previous=select.value;return}
    e.stopImmediatePropagation()
    select.value=previous
    add(kind,select,'')
  },true)
}
