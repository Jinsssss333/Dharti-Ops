const clusters={SAN:'Sanwer',DEP:'Depalpur',MHO:'Mhow',HAT:'Hatod',RAU:'Rau'}
export function clusterMap({items,fleet},credit,{escape,money,row,badge}){
  const peak=Math.max(1,...items.map(v=>Number(v.due_p)))
  function village(v){
    const tone=credit ? (Number(v.due_p)>0?'due':'quiet') : v.paused?'paused':v.active?'working':v.queued?'queued':'quiet'
    const summary=credit ? money(v.due_p) : [v.active+' active',v.queued+' waiting',v.paused+' paused'].join(' · ')
    const travel=v.nearest ? v.nearest.code+' · '+(v.nearest.minutes!=null?v.nearest.minutes+' min est.':'45 min default') : 'None idle'
    return '<details class="village '+tone+'"><summary>'+escape(v.name)+'<small>'+summary+'</small>'+
      (credit?'<meter min="0" max="'+peak+'" value="'+Number(v.due_p)+'"></meter>':'<small class="travel">'+escape(travel)+'</small>')+
      '</summary>'+(credit?row('Closest idle tractor',travel):row('Outstanding Khata',money(v.due_p)))+'</details>'
  }
  const groups=Object.entries(clusters).map(([code,name])=>{
    const villages=items.filter(v=>v.zone===code)
    return '<div class="cluster"><h3><svg aria-hidden="true" width="18" height="18" viewBox="0 0 20 20"><path fill="currentColor" d="M10 0A8 8 0 0 0 2 8Q2 12 10 20Q18 12 18 8A8 8 0 0 0 10 0"/><circle cx="10" cy="8" r="3" fill="white"/></svg> '+
      name+' · '+villages.length+'</h3>'+villages.map(village).join('')+'</div>'
  })
  return '<div class="actions"><button type="button" data-action="fleet" aria-pressed="'+!credit+'">Fleet</button>'+
    '<button type="button" data-action="credit" aria-pressed="'+credit+'">Khata</button></div>'+
    '<p>'+(credit?'Outstanding Khata by village':'Nearest idle tractor · estimated from last job or home zone')+'</p>'+
    '<div class="clusters">'+groups.join('')+'</div>'+
    fleet.map(m=>row(m.code,m.kind+' · '+clusters[m.zone],badge(m.state,m.state!=='IDLE'))).join('')
}
