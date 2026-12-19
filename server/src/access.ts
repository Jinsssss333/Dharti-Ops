import { Router } from 'express'
import { z } from 'zod'
import type { User } from './auth.js'
import { pool, withTx, type Tx } from './lib/db.js'
import { ApiError } from './lib/errors.js'
import { queryId } from './lib/validate.js'

export const accessApi = Router()
const permission = z.string().min(1).max(60)
const duration = z.number().int().positive().max(5256000).nullable()
const forbidden = () => new ApiError(403,'ACCESS','You cannot change this access.')
const conflict = (message:string) => new ApiError(409,'ACCESS',message)
const manager = (user:User) => ['OWNER','ADMIN'].includes(user.role)

// Serialize decisions with role changes and account deactivation.
async function lock(tx:Tx,user:User) {
  await tx.query('SELECT pg_advisory_xact_lock(42002)')
  if (!(await tx.query('SELECT 1 FROM users WHERE id=$1 AND active AND role=$2',[user.id,user.role])).rowCount)
    throw forbidden()
}

accessApi.get('/access',async ({user},res)=>{
  const catalog = (await pool.query('SELECT code,delegable FROM permissions ORDER BY code')).rows
  const requests = (await pool.query(`SELECT q.*,u.name,u.role,v.name AS reviewer_name
    FROM permission_requests q JOIN users u ON q.user_id=u.id LEFT JOIN users v ON q.reviewer=v.id
    JOIN permissions p ON p.code=q.permission
    WHERE q.user_id=$1 OR $2='OWNER' OR ($2='ADMIN' AND p.delegable AND u.role NOT IN ('ADMIN','OWNER'))
    ORDER BY (q.status='pending') DESC,q.id DESC`,[user.id,user.role])).rows
  const overrides = (await pool.query(`SELECT x.* FROM user_permissions x JOIN users u ON u.id=x.user_id
    JOIN permissions p ON p.code=x.permission WHERE effect<>'inherit' AND (expires_at IS NULL OR expires_at>now())
    AND (x.user_id=$1 OR $2='OWNER' OR ($2='ADMIN' AND p.delegable AND u.role NOT IN ('ADMIN','OWNER')))`,
    [user.id,user.role])).rows
  const roles = manager(user) ? (await pool.query(`SELECT code,name,ARRAY(
    SELECT permission FROM role_permissions WHERE role=r.code AND enabled ORDER BY permission
    ) AS permissions FROM roles r ORDER BY name`)).rows : []
  res.json({catalog,requests,overrides,roles})
})

accessApi.put('/access/roles',async ({user,body},res)=>{
  const input=z.strictObject({code:z.string().regex(/^[A-Z][A-Z0-9_]{1,49}$/).optional(),
    name:z.string().trim().min(1).max(60),permissions:z.array(permission).max(100)}).parse(body)
  if(user.role!=='OWNER' || input.code==='OWNER') throw forbidden()
  const code=await withTx(async tx=>{
    await lock(tx,user)
    const role=input.code ?? 'CUSTOM_'+crypto.randomUUID().replaceAll('-','').toUpperCase()
    if(input.code){
      if(!(await tx.query('UPDATE roles SET name=$1 WHERE code=$2',[input.name,role])).rowCount)
        throw conflict('Unknown role.')
    } else await tx.query('INSERT INTO roles(code,name) VALUES ($1,$2)',[role,input.name])
    await tx.query(`UPDATE role_permissions SET enabled=false
      WHERE role=$1 AND enabled AND NOT(permission=ANY($2::text[]))`,[role,input.permissions])
    await tx.query(`INSERT INTO role_permissions(role,permission) SELECT $1,unnest($2::text[])
      ON CONFLICT(role,permission) DO UPDATE SET enabled=true WHERE NOT role_permissions.enabled`,
      [role,[...new Set(input.permissions)]])
    return role
  })
  res.json({code})
})

accessApi.put('/access/delegation',async ({user,body},res)=>{
  if(user.role!=='OWNER') throw forbidden()
  const input=z.strictObject({permissions:z.array(permission).max(100)}).parse(body)
  await withTx(async tx=>{
    await lock(tx,user)
    await tx.query(`UPDATE permissions SET delegable=(code=ANY($1::text[]))
      WHERE delegable<>(code=ANY($1::text[]))`,[input.permissions])
  })
  res.json({ok:true})
})

async function checkTarget(tx:Tx,user:User,target:number,code:string) {
  if(!manager(user) || target===user.id) throw forbidden()
  const row=(await tx.query(`SELECT u.role,u.operator_id,p.delegable FROM users u CROSS JOIN permissions p
    WHERE u.id=$1 AND p.code=$2 AND u.active`,[target,code])).rows[0]
  if(!row || row.role==='OWNER' || (user.role==='ADMIN' && (!row.delegable || row.role==='ADMIN'))) throw forbidden()
  if(code.startsWith('jobs.') && code!=='jobs.all' && !row.operator_id)
    throw conflict('Link a field operator before granting assignment access.')
}

const change=z.strictObject({permission,effect:z.enum(['allow','deny','inherit']),duration_minutes:duration})
async function apply(tx:Tx,target:number,input:z.infer<typeof change>) {
  const result=await tx.query(`INSERT INTO user_permissions(user_id,permission,effect,expires_at)
    VALUES ($1,$2,$3,now()+make_interval(mins=>$4))
    ON CONFLICT(user_id,permission) DO UPDATE SET effect=excluded.effect,expires_at=excluded.expires_at
    RETURNING expires_at`,[target,input.permission,input.effect,input.effect==='inherit'?null:input.duration_minutes])
  return result.rows[0].expires_at
}

accessApi.put('/access/users/:id',async ({user,params,body},res)=>{
  const target=queryId.parse(params.id)
  const changes=z.array(change).min(1).max(100).parse(body)
  await withTx(async tx=>{
    await lock(tx,user)
    for(const input of changes){
      await checkTarget(tx,user,target,input.permission)
      await apply(tx,target,input)
    }
  })
  res.json({ok:true})
})

accessApi.post('/access/requests',async ({user,body},res)=>{
  const input=z.strictObject({permission,reason:z.string().trim().min(1).max(500),duration_minutes:duration}).parse(body)
  if(user.permissions.includes(input.permission)) throw conflict('You already have this permission.')
  if(input.permission.startsWith('jobs.') && input.permission!=='jobs.all' && !user.operator_id) throw forbidden()
  const result=await withTx(tx=>tx.query(`INSERT INTO permission_requests(user_id,permission,reason,duration_minutes)
    VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING id`,
    [user.id,input.permission,input.reason,input.duration_minutes]))
  if(!result.rowCount) throw conflict('You already have a pending request for this permission.')
  res.status(201).json(result.rows[0])
})

accessApi.post('/access/requests/:id/review',async ({user,params,body},res)=>{
  const id=queryId.parse(params.id)
  const input=z.strictObject({status:z.enum(['approved','rejected']),duration_minutes:duration.optional(),
    note:z.string().trim().max(500).optional()}).parse(body)
  await withTx(async tx=>{
    await lock(tx,user)
    const request=(await tx.query("SELECT * FROM permission_requests WHERE id=$1 AND status='pending' FOR UPDATE",[id])).rows[0]
    if(!request) throw conflict('Request is no longer pending.')
    await checkTarget(tx,user,request.user_id,request.permission)
    const expires=input.status==='approved' ? await apply(tx,request.user_id,{
      permission:request.permission,effect:'allow',
      duration_minutes:input.duration_minutes===undefined?request.duration_minutes:input.duration_minutes
    }) : null
    await tx.query(`UPDATE permission_requests SET status=$2,reviewer=$3,reviewed_at=now(),
      expires_at=$4,note=$5 WHERE id=$1`,[id,input.status,user.id,expires,input.note])
  })
  res.json({ok:true})
})
