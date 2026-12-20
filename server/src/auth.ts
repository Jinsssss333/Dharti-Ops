import { randomBytes, randomUUID } from 'node:crypto'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import { Router, type RequestHandler, type Response } from 'express'
import { z } from 'zod'
import { actor, pool, withTx, type Tx } from './lib/db.js'
import { ApiError } from './lib/errors.js'
import { id, mobile, queryId, text } from './lib/validate.js'
import { decideRequest, inbox } from './modules/inbox.js'

const roles = z.enum(['OWNER','DESK_MANAGER','FIELD_OPERATOR','STORE_MECHANIC'])
type Role = z.infer<typeof roles>
export type User = { id: number; name: string; login: string; role: Role; operator_id: number | null }
declare global {
  namespace Express {
    interface Request { user: User; sessionId: string }
  }
}

// Local signing key rotates on process restart. PostgreSQL revokes individual sessions immediately.
// Authentication time is independent of the scheduling clock.
const sessionTime = () => Math.floor((performance.timeOrigin + performance.now()) / 1000)
const key = randomBytes(32)
const cookie = { httpOnly: true, sameSite: 'strict' as const, secure: process.env.COOKIE_SECURE === 'true', path: '/' }
const password = z.string().min(10).refine(p => Buffer.byteLength(p) <= 72 && !p.includes('\0'), 'Use at most 72 bytes.')
const credentials = z.strictObject({
  login: text.toLowerCase().pipe(z.union([z.email(),z.string().regex(/^\+?\d{7,15}$/)])),
  password,
})
// Existing staff can still sign in with their original identifier.
const profile = z.strictObject({
  ...credentials.shape,
  login: text.toLowerCase().pipe(z.union([z.email(), mobile])),
  name: text.min(1).max(100),
})
const access = z.strictObject({role: roles, operator_id: id.nullable().default(null)})
const publicFields = 'id,name,login,role,operator_id,active'
const denied = () => new ApiError(403,'FORBIDDEN','Access denied for this account.')
const unauthorized = () => new ApiError(401,'SIGN_IN','Sign in to continue.')
const limits = new Map<string, { count: number; until: number }>()
const local = (address?: string) => ['127.0.0.1','::1','::ffff:127.0.0.1'].includes(address ?? '')

async function issueSession(tx: Tx, user: User, res: Response) {
  const sid = randomUUID()
  await tx.query('DELETE FROM sessions WHERE expires_at <= now()')
  await tx.query("INSERT INTO sessions VALUES ($1,$2,now()+interval '12 hours')",[sid,user.id])
  const token = jwt.sign({sid,iat:sessionTime()},key,{algorithm:'HS256',expiresIn:'12h'})
  res.cookie('dharti',token,{...cookie,maxAge:43200000})
  return user
}

export const requireAuth: RequestHandler = async (req,res,next) => {
  let sid: string
  try {
    const payload = jwt.verify(req.cookies.dharti,key,{algorithms:['HS256'],clockTimestamp:sessionTime()})
    if (typeof payload === 'string') throw unauthorized()
    sid = z.uuid().parse(payload.sid)
  } catch { throw unauthorized() }
  const result = await pool.query<User>(
    `SELECT u.id,u.name,u.login,u.role,u.operator_id FROM sessions s JOIN users u ON u.id=s.user_id
     WHERE s.id=$1 AND s.expires_at>now() AND u.active`, [sid])
  if (!result.rowCount) throw unauthorized()
  req.user = result.rows[0]
  req.sessionId = sid
  actor.run({ ...req.user, write: req.method !== 'GET' && !req.path.endsWith('/preview') && !req.path.endsWith('/auto-match'), path:req.path },next)
}

export const publicAuth = Router()
publicAuth.use((req,res,next) => {
  res.set('Cache-Control','no-store')
  if (!['GET','HEAD'].includes(req.method) && req.get('X-Dharti') !== '1') throw denied()
  next()
})
publicAuth.get('/auth/status',async (req,res) => {
  const empty = !(await pool.query('SELECT 1 FROM users LIMIT 1')).rowCount
  res.json({ setup: empty, local: local(req.socket.remoteAddress) })
})
publicAuth.post(['/auth/setup','/auth/login'], async (req,res) => {
  if (!req.is('application/json')) throw new ApiError(400,'JSON','Send credentials as JSON.')
  const ip = req.ip ?? 'unknown'
  const now = Date.now()
  for (const [address,limit] of limits) if (limit.until <= now) limits.delete(address)
  const limit = limits.get(ip) ?? {count:0,until:now+60000}
  limits.set(ip,limit)
  if (++limit.count > 12) throw new ApiError(429,'RATE_LIMIT','Too many attempts. Try again in one minute.')
  const setup = req.path.toLowerCase().replace(/\/$/,'') === '/auth/setup'
  const user = await withTx(async tx => {
    if (setup) {
      if (!local(req.socket.remoteAddress)) throw denied()
      const input = profile.parse(req.body)
      await tx.query('SELECT pg_advisory_xact_lock(42002)')
      if ((await tx.query('SELECT 1 FROM users LIMIT 1')).rowCount) throw denied()
      const saved = await tx.query(`INSERT INTO users(name,login,password_hash,role)
        VALUES($1,$2,$3,'OWNER') RETURNING ${publicFields}`,[input.name,input.login,await bcrypt.hash(input.password,12)])
      return issueSession(tx,saved.rows[0],res)
    }
    const input = credentials.parse(req.body)
    const account = (await tx.query(`SELECT ${publicFields},password_hash FROM users
      WHERE login=$1 AND active FOR SHARE`,[input.login])).rows[0]
    if (!account || !await bcrypt.compare(input.password,account.password_hash))
      throw new ApiError(401,'LOGIN_FAILED','Check your login and password.')
    delete account.password_hash
    return issueSession(tx,account,res)
  })
  limits.delete(ip)
  res.json(user)
})

export const accounts = Router()
accounts.use(inbox)
accounts.get('/auth/me',(req,res) => { res.json(req.user) })
accounts.post('/auth/logout',async (req,res) => {
  await pool.query('DELETE FROM sessions WHERE id=$1',[req.sessionId])
  res.clearCookie('dharti',cookie).json({ok:true})
})
accounts.patch('/auth/password',async (req,res) => {
  const input = z.strictObject({current:password,password}).parse(req.body)
  await withTx(async tx => {
    const user = (await tx.query('SELECT password_hash FROM users WHERE id=$1 FOR UPDATE',[req.user.id])).rows[0]
    if (!await bcrypt.compare(input.current,user.password_hash)) throw denied()
    await tx.query('UPDATE users SET password_hash=$1 WHERE id=$2',[await bcrypt.hash(input.password,12),req.user.id])
    await tx.query('DELETE FROM sessions WHERE user_id=$1',[req.user.id])
  })
  res.clearCookie('dharti',cookie).json({ok:true})
})
accounts.get('/borrowers',async (_req,res) => {
  res.json({items:(await pool.query('SELECT f.id,f.name,f.phone,v.name AS village_name FROM farmers f JOIN villages v ON v.id=f.village_id ORDER BY f.name')).rows})
})
accounts.get('/disputes',async (_req,res) => {
  res.json({items:(await pool.query(`SELECT s.id,s.note,s.acres,b.ticket FROM segments s JOIN assignments a ON a.id=s.assignment_id
    JOIN bookings b ON b.id=a.booking_id WHERE s.decision='DISPUTED'`)).rows})
})
accounts.get('/audit',async (req,res) => {
  const before = z.string().regex(/^\d{1,18}$/).optional().parse(req.query.before)
  const result = await pool.query(`SELECT a.*,u.name AS actor_name FROM audit_logs a
    LEFT JOIN users u ON a.actor_user_id=u.id
    WHERE ($1::bigint IS NULL OR a.id<$1) ORDER BY a.id DESC LIMIT 50`,[before])
  res.json({items:result.rows})
})
accounts.get('/users', async (_req,res) => {
  const users = await pool.query(`SELECT ${publicFields} FROM users ORDER BY name,id`)
  const operators = await pool.query('SELECT id,name,code FROM operators ORDER BY code')
  res.json({items:users.rows,operators:operators.rows})
})
accounts.post('/users',async (req,res) => {
  const input = profile.extend(access.shape).parse(req.body)
  if ((input.role === 'FIELD_OPERATOR') !== Boolean(input.operator_id))
    throw new ApiError(422,'OPERATOR','Link a field operator to exactly one operator record.')
  const hash = await bcrypt.hash(input.password,12)
  const saved = await withTx(tx => tx.query(`INSERT INTO users(name,login,password_hash,role,operator_id)
    VALUES($1,$2,$3,$4,$5) RETURNING ${publicFields}`,
    [input.name,input.login,hash,input.role,input.operator_id]))
  res.status(201).json(saved.rows[0])
})
accounts.patch('/users/:id',async (req,res) => {
  const target = queryId.parse(req.params.id)
  if (target===req.user.id) throw new ApiError(409,'SELF_EDIT','Another owner must edit your access.')
  const input = access.partial().extend({active:z.boolean().optional(),password:password.optional(),request_id:id.optional()}).parse(req.body)
  const saved = await withTx(async tx => {
    await tx.query('SELECT pg_advisory_xact_lock(42002)')
    const current = (await tx.query('SELECT role,operator_id,active FROM users WHERE id=$1 FOR UPDATE',[target])).rows[0]
    if (!current) throw new ApiError(404,'USER','Account not found.')
    const role = input.role ?? current.role
    if(input.request_id){
      // Check for a completed decision first, even if both reviewers chose the
      // same role. Any later validation error rolls this update back.
      await decideRequest(tx,input.request_id,target,req.user.id,role)
      if(!current.active || input.active===false || role===current.role)
        throw new ApiError(422,'ROLE_CHANGE','Choose a different role for an active account to approve access.')
    }
    const operator = role === 'FIELD_OPERATOR' ? input.operator_id ?? current.operator_id : null
    if (role === 'FIELD_OPERATOR' && !operator) throw new ApiError(422,'OPERATOR','Choose an operator.')
    const result = await tx.query(`UPDATE users SET role=$2,operator_id=$3,active=coalesce($4,active),
      password_hash=coalesce($5,password_hash) WHERE id=$1 RETURNING ${publicFields}`,
      [target,role,operator,input.active,input.password ? await bcrypt.hash(input.password,12) : null])
    if (!(await tx.query("SELECT 1 FROM users WHERE active AND role='OWNER'")).rowCount)
      throw new ApiError(409,'LAST_OWNER','Keep at least one active owner.')
    await tx.query('DELETE FROM sessions WHERE user_id=$1',[target])
    return result.rows[0]
  })
  res.json(saved)
})

// Every new business route is owner-only until its method and path are granted here.
const grants: Record<Exclude<Role,'OWNER'>,RegExp[]> = {
  DESK_MANAGER: [
    /^GET \/(requests|villages|farmers|outbox|dispatch|recovery|invoices(\/\d+)?|disputes|map|upi-qr)$/,
    /^POST \/(requests|villages|farmers|fields|requests\/\d+\/bookings|dispatch\/(preview|confirm|rain|auto-match|rain-shift)|bookings\/\d+\/cancel|segments\/\d+\/accept|invoices\/\d+\/(payments|khata|reminder)|inbox\/simulate-call|copilot\/(parse-booking|query))$/,
    /^PUT \/villages\/\d+\/location$/,
    /^PATCH \/invoices\/\d+\/due$/,
  ],
  FIELD_OPERATOR: [/^GET \/(jobs|rental-map|media\/\d+)$/, /^POST \/(assignments\/\d+\/start|media|segments\/\d+\/(diesel|finish|breakdown))$/],
  STORE_MECHANIC: [
    /^GET \/(store|borrowers|dispatch|tools\/\d+\/qr)$/,
    /^POST \/(rentals|rentals\/\d+\/return|repairs|repairs\/\d+\/resolve|parts)$/,
    /^PATCH \/parts\/\d+$/,
  ],
}
export const authorize: RequestHandler = (req,res,next) => {
  const role = req.user.role
  const path = req.path.toLowerCase().replace(/\/$/,'')
  const route = req.method+' '+path
  if (role !== 'OWNER' && !['GET /auth/me','POST /auth/logout','PATCH /auth/password','GET /inbox','POST /access-requests'].includes(route)
    && !grants[role].some(rule => rule.test(route))) throw denied()
  if (path.startsWith('/dispatch/') && req.body && (req.body.override_actor || req.body.override_reason)) {
    if (role !== 'OWNER') throw denied()
    if (req.body.override_actor && req.body.override_actor !== req.user.name)
      throw new ApiError(req.body.preview_token ? 409 : 400,'ACTOR','Use your signed-in account.')
    if (req.body.override_reason) req.body.override_actor = req.user.name
  }
  next()
}
