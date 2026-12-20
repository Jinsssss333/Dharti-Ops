import { Router } from 'express'
import { z } from 'zod'
import { pool, withTx, type Tx } from '../lib/db.js'
import { ApiError } from '../lib/errors.js'
import { id, queryId, text } from '../lib/validate.js'

export const inbox = Router()

inbox.post('/access-requests', async (req,res)=>{
  if(req.user.role==='OWNER')throw new ApiError(403,'OWNER','Owners already have full access.')
  const {description}=z.strictObject({description:text.min(1).max(500)}).parse(req.body)
  const result=await withTx(async tx=>tx.query(
    `INSERT INTO access_requests(user_id,description)
     SELECT id,$2 FROM users WHERE id=$1 AND active AND role<>'OWNER'
     ON CONFLICT DO NOTHING RETURNING id,status`,[req.user.id,description]))
  if(!result.rowCount)throw new ApiError(409,'PENDING','An access request is already awaiting review.')
  res.status(201).json(result.rows[0])
})

// Approval runs inside the user edit transaction, including role validation and session revocation.
export async function decideRequest(tx:Tx,requestId:number,target:number,reviewer:number,role:string|null){
  const result=await tx.query(
    `UPDATE access_requests SET status=$4,reviewed_by=$3,reviewed_at=now(),granted_role=$5
     WHERE id=$1 AND user_id=$2 AND user_id<>$3 AND status='PENDING'`,
    [requestId,target,reviewer,role?'APPROVED':'DECLINED',role])
  if(!result.rowCount)throw new ApiError(409,'STALE_REQUEST','This request is no longer available. Refresh the inbox.')
}

inbox.post('/access-requests/:id/decline',async(req,res)=>{
  const requestId=queryId.parse(req.params.id)
  const {user_id}=z.strictObject({user_id:id}).parse(req.body)
  await withTx(tx=>decideRequest(tx,requestId,user_id,req.user.id,null))
  res.json({status:'DECLINED'})
})

inbox.get('/inbox',async(req,res)=>{
  const {id:userId,role,operator_id}=req.user
  // Keep every outstanding request reachable, independent of the recent activity limit.
  const requests=await pool.query(`
    SELECT r.id,r.user_id,r.description,r.status,r.granted_role,r.created_at,
           coalesce(r.reviewed_at,r.created_at) AS occurred_at,u.name AS requester
    FROM access_requests r JOIN users u ON u.id=r.user_id
    WHERE $1 OR r.user_id=$2
    ORDER BY (r.status='PENDING') DESC,occurred_at DESC,r.id DESC
    LIMIT (SELECT count(*)+20 FROM access_requests WHERE status='PENDING' AND ($1 OR user_id=$2))`,
    [role==='OWNER',userId])
  const activity=await pool.query(`
    SELECT kind,reference,occurred_at,day FROM (
      SELECT 'call' AS kind, 'Missed call' AS reference,created_at AS occurred_at,NULL::text AS day
        FROM requests WHERE $1 IN ('OWNER','DESK_MANAGER') AND state='OPEN' AND source='MISSED'
      UNION ALL
      SELECT 'repair',m.code,r.opened_at,NULL
        FROM repairs r JOIN assets m ON m.id=r.asset_id
        WHERE $1 IN ('OWNER','STORE_MECHANIC') AND r.state='OPEN'
      UNION ALL
      SELECT 'dispute',b.ticket,s.ended_at,NULL FROM segments s
        JOIN assignments a ON a.id=s.assignment_id JOIN bookings b ON b.id=a.booking_id
        WHERE $1 IN ('OWNER','DESK_MANAGER') AND s.decision='DISPUTED'
      UNION ALL
      SELECT 'job',b.ticket,a.created_at,(a.start_at AT TIME ZONE 'Asia/Kolkata')::date::text
        FROM assignments a JOIN bookings b ON b.id=a.booking_id
        WHERE $1='FIELD_OPERATOR' AND a.operator_id=$2 AND a.state IN ('RESERVED','ACTIVE')
    ) events ORDER BY occurred_at DESC LIMIT 20`,[role,operator_id])
  res.json({requests:requests.rows,activity:activity.rows})
})
