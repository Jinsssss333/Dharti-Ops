const clusters={SAN:'Sanwer',DEP:'Depalpur',MHO:'Mhow',HAT:'Hatod',RAU:'Rau'}
export function clusterMap({items,fleet},credit,{escape,money,row,badge}){
  const peak=Math.max(1,...items.map(v=>Number(v.due_p)))
  function village(v){
    const tone=credit ? (Number(v.due_p)>0?'due':'quiet') : v.paused?'paused':v.active?'working':v.queued?'queued':'quiet'
    const summary=credit ? money(v.due_p) : [v.active+' active',v.queued+' waiting',v.paused+' paused'].join(' · ')
    const travel=v.nearest ? v.nearest.code+' · '+(v.nearest.minutes?v.nearest.minutes+' min':'45 min default') : 'None idle'
    return '<details class="village '+tone+'"><summary>'+escape(v.name)+'<small>'+summary+'</small>'+
      (credit?'<meter min="0" max="'+peak+'" value="'+Number(v.due_p)+'"></meter>':'')+
      '</summary>'+row('Closest idle tractor',travel)+row('Outstanding Khata',money(v.due_p))+'</details>'
  }
  const groups=Object.entries(clusters).map(([code,name])=>{
    const villages=items.filter(v=>v.zone===code)
    return '<div class="cluster"><h3><svg aria-hidden="true" width="18" height="18" viewBox="0 0 20 20"><path fill="currentColor" d="M10 0A8 8 0 0 0 2 8Q2 12 10 20Q18 12 18 8A8 8 0 0 0 10 0"/><circle cx="10" cy="8" r="3" fill="white"/></svg> '+
      name+' · '+villages.length+'</h3>'+villages.map(village).join('')+'</div>'
  })
  return '<div class="actions"><button type="button" data-action="fleet" aria-pressed="'+!credit+'">Fleet</button>'+
    '<button type="button" data-action="credit" aria-pressed="'+credit+'">Khata</button></div>'+
    '<p>Zone diagram · Select a village for travel estimates. Uses the last job zone or home base. Confirm availability in Dispatch.</p>'+
    '<div class="clusters"><svg aria-hidden="true" viewBox="0 0 600 140" preserveAspectRatio="none"><path d="M60 70Q180 0 300 70T540 70" fill="none" stroke="#8fa580" stroke-dasharray="6 4" stroke-width="3"/></svg>'+groups.join('')+'</div>'+
    fleet.map(m=>row(m.code,m.kind+' · '+clusters[m.zone],badge(m.state,m.state!=='IDLE'))).join('')
}

// Keep search within the signed-in user's grants. Fetch only directories that
// can be opened from the current workspace and discard them on close.
export async function palette({allowed,pages,api,escape,jump}){
  if(document.querySelector('dialog'))return
  const dialog=document.createElement('dialog')
  dialog.setAttribute('aria-label','Quick search')
  dialog.innerHTML='<label>Jump to<input type="search" placeholder="Search your workspace" autofocus></label><div id="hits"></div><button>Close</button>'
  dialog.querySelector('button').onclick=()=>dialog.close()
  dialog.onclose=()=>dialog.remove()
  document.body.append(dialog)
  dialog.showModal()
  const input=dialog.querySelector('input')
  const hits=dialog.querySelector('#hits')
  const entries=allowed.map(key=>({key,label:pages[key][1]}))
  let found=[]
  const choose=i=>{
    const chosen=found[i]
    if(!chosen)return
    dialog.close()
    jump(chosen)
  }
  function search(){
    const term=input.value.trim().toLowerCase()
    found=entries.filter(e=>e.label.toLowerCase().includes(term)).slice(0,12)
    hits.innerHTML=found.map((e,i)=>'<button data-index="'+i+'">'+escape(e.label)+'</button>').join('')||'<p>No matches</p>'
  }
  input.oninput=search
  input.onkeydown=e=>{if(e.key==='Enter')choose(0)}
  hits.onclick=e=>choose(e.target.dataset.index)
  search()
  if(allowed.includes('desk')){
    const {items}=await api('farmers')
    for(const f of items)entries.push({key:'desk',label:f.name+' · '+f.village_name+' · '+f.phone,farmer:f.id})
  }
  if(allowed.includes('store')){
    const stock=await api('store')
    for(const a of stock.assets)entries.push({key:'store',label:a.code+' · '+a.kind,asset:a})
    for(const r of stock.rentals)entries.push({key:'store',label:r.code+' · '+(r.overdue?'Overdue':'On loan'),action:'return:'+r.id})
    for(const r of stock.open_repairs)entries.push({key:'store',label:'Repair · '+r.code+' · '+r.issue,action:'repair:'+r.id})
  }
  search()
}
