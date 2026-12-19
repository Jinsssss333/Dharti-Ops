import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { expect, test } from 'vitest'
import { createApp } from '../../server/src/app.js'
import { pool } from '../../server/src/lib/db.js'
import { ownerSession } from '../session.js'

test('role templates, delegated approvals, denies and expiry affect existing sessions', async ()=>{
  const server=createApp().listen(0,'127.0.0.1')
  try {
    await once(server,'listening')
    const address=server.address()
    if(!address || typeof address==='string') throw Error('Missing TCP address')
    const base='http://127.0.0.1:'+address.port+'/api'
    const owner=await ownerSession(base)
    type Client=typeof owner
    async function call(client:Client,path:string,body?:unknown,method='POST',status=200){
      const response=await client(base+path,body===undefined?undefined:{
        method,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
      const result=await response.json()
      expect(response.status,path+' '+JSON.stringify(result)).toBe(status)
      return result
    }
    async function staff(role:string) {
      const credentials={login:randomUUID()+'@example.test',password:randomUUID()}
      const {id}=await call(owner,'/users',{...credentials,name:role,role},'POST',201)
      const response=await owner(base+'/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(credentials)})
      const cookie=response.headers.get('set-cookie')!.split(';')[0]
      const client:Client=(url,init)=>{
        const headers=new Headers(init?.headers)
        headers.set('cookie',cookie)
        headers.set('X-Dharti','1')
        return fetch(url,{...init,headers})
      }
      return {id,client}
    }
    const desk=await staff('DESK_MANAGER')
    const admin=await staff('ADMIN')
    const {code}=await call(owner,'/access/roles',{name:'Collector',permissions:['invoices.view']},'PUT')
    const employee=await staff(code)
    const person='/access/users/'+employee.id
    const grant={permission:'payments.collect',duration_minutes:60}
    const changes=[{...grant,effect:'allow'}]
    await call(desk.client,'/invoices')
    await call(employee.client,'/invoices')
    await call(employee.client,'/invoices/1/payments',{},'POST',403)
    await call(employee.client,person,changes,'PUT',403)
    await call(admin.client,'/users/'+employee.id,{role:'OWNER'},'PATCH',403)
    await call(admin.client,person,changes,'PUT',403)
    const request={...grant,reason:'Cash collection'}
    const {id}=await call(employee.client,'/access/requests',request,'POST',201)
    await call(employee.client,'/access/requests',request,'POST',409)
    const review='/access/requests/'+id+'/review'
    const decision={status:'approved',duration_minutes:30}
    await call(admin.client,review,decision,'POST',403)
    await call(owner,'/access/delegation',{permissions:[grant.permission]},'PUT')
    await call(admin.client,'/access/users/'+admin.id,changes,'PUT',403)
    await call(admin.client,review,decision)
    await call(admin.client,review,decision,'POST',409)
    await call(employee.client,'/invoices/1/payments',{},'POST',400)
    expect((await call(employee.client,'/access')).requests[0]).toMatchObject({status:'approved',reviewer:admin.id})
    await pool.query("UPDATE user_permissions SET expires_at=now()-interval '1 minute' WHERE user_id=$1",[employee.id])
    await call(employee.client,'/invoices/1/payments',{},'POST',403)
    await call(owner,person,[{permission:'invoices.view',effect:'deny',duration_minutes:null}],'PUT')
    await call(employee.client,'/invoices',undefined,'GET',403)
    await call(owner,person,[{permission:'invoices.view',effect:'inherit',duration_minutes:null}],'PUT')
    await call(employee.client,'/invoices')
    await call(owner,'/access/roles',{code,name:'Collector',permissions:[]},'PUT')
    await call(employee.client,'/invoices',undefined,'GET',403)
    // A rejected request must not create a grant or expose another user's request history.
    const second=await call(employee.client,'/access/requests',request,'POST',201)
    expect((await call(desk.client,'/access')).requests).toHaveLength(0)
    expect((await call(admin.client,'/auth/me')).pending).toBe(1)
    await call(admin.client,'/access/requests/'+second.id+'/review',{status:'rejected',note:'Shift ended'})
    expect((await call(employee.client,'/auth/me')).last_review).toBeTruthy()
    await call(employee.client,'/invoices/1/payments',{},'POST',403)
    const adminRequest=await call(admin.client,'/access/requests',{...request,permission:'reports.view'},'POST',201)
    await call(admin.client,'/access/requests/'+adminRequest.id+'/review',decision,'POST',403)
    await call(admin.client,'/access/delegation',{permissions:['audit.view']},'PUT',403)
    await call(owner,'/access/users/'+(await call(owner,'/auth/me')).id,changes,'PUT',403)
    await call(owner,'/access/roles',{code:'OWNER',name:'Owner',permissions:[]},'PUT',403)
    await call(admin.client,person,[...changes,{...changes[0],permission:'audit.view'}],'PUT',403)
    await call(employee.client,'/invoices/1/payments',{},'POST',403)
    const audit=await call(owner,'/audit')
    expect(audit.items.some((a:{action:string})=>a.action==='PERMISSION_REQUESTS_UPDATE')).toBe(true)
  } finally { await server[Symbol.asyncDispose]() }
},30000)
