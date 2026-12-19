const title = code => ({
  'jobs.all':'View all operators’ jobs', 'jobs.view':'View assigned jobs', 'jobs.photos':'Upload field photos',
  'farmers.view':'View farmers, villages and calls', 'insights.view':'View map and operational queries',
  'reports.view':'View financial reports', 'exports.download':'Download CSV and report files',
  'payments.collect':'Record payments', 'audit.view':'View full audit history'
}[code] || code.split('.').reverse().join(' ').replace(/^./,c=>c.toUpperCase()))
const workspace={
  'farmers.view':['farmers.create','fields.create','villages.manage','bookings.create','calls.create','insights.view'],
  'dispatch.view':['bookings.cancel','dispatch.assign','dispatch.rain','operators.create'],
  'jobs.view':['jobs.start','jobs.finish','jobs.fuel','jobs.breakdown','jobs.photos'],
  'inventory.view':['rentals.issue','rentals.return','parts.update','parts.create','repairs.create','repairs.resolve','equipment.create','claims.manage','instalments.manage'],
  'invoices.view':['payments.collect','khata.manage'],
  'reports.view':['payroll.view','claims.manage','instalments.manage'],
  'disputes.view':['disputes.accept'],
  'jobs.photos':['jobs.finish']
}
const applicable=(code,role)=>!code.startsWith('jobs.') || code==='jobs.all' || role==='FIELD_OPERATOR'
const period=n=>n===null?'Permanent':n%1440===0?n/1440+' days':n%60===0?n/60+' h':n+' min'

export function team(data,ui){
  const {user,can,escape,time,form,field,select,fold,card,columns,list,row,link,badge,params,directory,history}=ui
  const {catalog,roles,requests,overrides,items}=data
  const owner=user.role==='OWNER'
  const manager=owner||user.role==='ADMIN'
  const duration=(initial=60)=>{
    const options=[[60,'1 hour'],[1440,'24 hours'],[10080,'7 days'],['always','Permanent'],['custom','Custom duration']]
    if(initial && !options.some(([v])=>v===initial))options.push([initial,period(initial)])
    return select('Duration','duration',options,initial??'always')+
      '<div hidden>'+field('Minutes from approval or save','minutes','number','','disabled min="1" max="5256000"')+'</div>'
  }
  const choices=catalog.filter(p=>applicable(p.code,user.role)&&!can(p.code)&&
    !requests.some(q=>q.user_id===user.id&&q.status==='pending'&&q.permission===p.code))
  function requestLabel(code){
    const missing=Object.keys(workspace).filter(key=>workspace[key].includes(code)&&!can(key))
    return title(code)+(missing.length?' · Also request '+missing.map(title).join(', '):'')
  }
  const ask=choices.length?card('Request access',form('ask',
    select('Permission','permission',choices.map(p=>[p.code,requestLabel(p.code)]))+
    field('Why do you need access?','reason','text','','required maxlength="500"')+duration(),'Send request')):''
  const pending=requests.filter(q=>q.status==='pending'&&q.user_id!==user.id)
  const inbox=card('Access requests',list(requests,q=>{
    const review=q.user_id!==user.id&&q.status==='pending'&&manager
    return row(q.name+' · '+title(q.permission),time(q.created_at)+' · '+period(q.duration_minutes),badge(q.status,review))+
      '<p>'+escape(q.reason)+'</p>'+
      (review?form('review:'+q.id,select('Decision','status',[['approved','Approve'],['rejected','Reject']])+
        duration(q.duration_minutes)+field('Reviewer note (optional)','note','text','','maxlength="500"'),'Save decision'):
        q.reviewer?'<small>'+escape(q.reviewer_name+' · '+time(q.reviewed_at)+(q.expires_at?' · Until '+time(q.expires_at):'')+' '+(q.note||''))+'</small>':'')
  },'No requests yet'))
  const mine=card('My permissions',user.permissions.map(code=>row(title(code),code)).join('')||'<p>No permissions yet.</p>')
  const tabs={requests:'Requests'+(pending.length?' ('+pending.length+')':''),mine:'My permissions',temporary:'Temporary access'}
  if(manager)tabs.people='Employees'
  if(owner)tabs.roles='Roles & permissions'
  if(can('audit.view'))tabs.audit='Activity history'
  const tab=Object.hasOwn(tabs,params.get('tab'))?params.get('tab'):manager?'people':'requests'
  const nav='<div class="actions access-tabs">'+Object.entries(tabs).map(([key,label])=>
    key===tab?badge(label):link('access',label,'?tab='+key)).join('')+'</div>'
  if(tab==='requests')return nav+columns(inbox,ask||mine)
  if(tab==='mine')return nav+columns(mine,ask)
  if(tab==='audit')return nav+history()
  if(tab==='temporary')return nav+card('Temporary access',list(overrides.filter(o=>o.expires_at),o=>
    row((items.find(a=>a.id===o.user_id)?.name||user.name)+' · '+title(o.permission),
      o.effect+' until '+time(o.expires_at),manager?link('access','Manage','?tab=people&staff='+o.user_id):''),'No temporary changes'))
  const hint='<p>Include the workspace view permission for each action. Recording payments needs invoice access. Payroll needs financial reports. Field actions need a linked field operator.</p>'
  const checklist=(values,role)=>'<div class="permission-grid">'+catalog.filter(p=>!role||applicable(p.code,role)).map(p=>
    '<label><input type="checkbox" name="permissions" value="'+escape(p.code)+'" '+(values.includes(p.code)?'checked':'')+'>'+escape(title(p.code))+'</label>').join('')+'</div>'
  if(tab==='roles'){
    const template=r=>form('template:'+(r?.code||''),field('Role name','name','text',r?.name||'','required maxlength="60"')+
      checklist(r?.permissions||[],r?.code||'custom'),r?'Save role':'Create role')
    return nav+card('Role defaults',hint+fold('Create a role',template())+roles.filter(r=>r.code!=='OWNER').map(r=>
      fold(escape(r.name),template(r))).join(''))+
      card('Admin delegation',fold('Choose permissions admins may grant or restrict',form('delegate',
        '<p>Applies to ordinary staff only. Admins cannot change accounts or role defaults.</p>'+
        checklist(catalog.filter(p=>p.delegable).map(p=>p.code)),'Save delegation')))
  }
  const people=items.filter(a=>a.active&&a.id!==user.id&&a.role!=='OWNER'&&(owner||a.role!=='ADMIN'))
  const target=people.find(a=>a.id===Number(params.get('staff')))
  const pick=select('Employee','staff',people.map(a=>[a.id,a.name+' · '+a.login]),target?.id).replace('required','')
  let editor=''
  if(target){
    const role=roles.find(r=>r.code===target.role)
    const controls=catalog.filter(p=>(owner||p.delegable)&&applicable(p.code,target.role)).map(p=>{
      const override=overrides.find(o=>o.user_id===target.id&&o.permission===p.code)
      const base=role.permissions.includes(p.code)?'allowed':'denied'
      return row(title(p.code),role.name+' · '+base+(override?.expires_at?' · Override until '+time(override.expires_at):''),
        select('Override',p.code,[['inherit','Inherit'],['allow','Allow'],['deny','Deny']],override?.effect||'inherit'))
    }).join('')
    editor=controls?form('overrides:'+target.id,hint+controls+'<button type="button" data-action="reset-access">Reset to role defaults</button><p>Duration applies only to changed permissions. Choose Inherit to remove an override.</p>'+
      duration(null),'Save changes'):'<p>The owner has not delegated any applicable permissions.</p>'
  }
  return nav+card('Individual permissions',pick+editor)+(owner?directory():'')
}

export async function saveAccess(kind,id,node,values,api){
  const permissions=new FormData(node).getAll('permissions')
  const minutes=()=>{
    if(values.duration==='always')return null
    const n=values.duration==='custom'?Number(values.minutes):Number(values.duration)
    if(!Number.isInteger(n)||n<1)throw Error('Enter a positive duration in minutes.')
    return n
  }
  if(kind==='template')await api('access/roles',{code:id||undefined,name:values.name,permissions},'PUT')
  if(kind==='delegate')await api('access/delegation',{permissions},'PUT')
  if(kind==='ask')await api('access/requests',{permission:values.permission,reason:values.reason,duration_minutes:minutes()})
  if(kind==='review')await api('access/requests/'+id+'/review',{status:values.status,note:values.note,
    duration_minutes:values.status==='approved'?minutes():undefined})
  if(kind==='overrides'){
    const changes=Array.from(node.querySelectorAll('select')).filter(s=>s.name!=='duration'&&!s.selectedOptions[0].defaultSelected)
    if(!changes.length)throw Error('Change a permission first.')
    await api('access/users/'+id,changes.map(s=>({permission:s.name,effect:s.value,duration_minutes:minutes()})),'PUT')
  }
  return kind==='ask'?'Request sent.':'Access changes saved.'
}
