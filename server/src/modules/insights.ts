import { Router } from 'express'
import { z } from 'zod'
import { now } from '../lib/clock.js'
import { pool, withTx } from '../lib/db.js'
import { ApiError } from '../lib/errors.js'
import { text, zone } from '../lib/validate.js'
import { calendar } from './dispatch/repo.js'
import { localDay, plan } from './dispatch/planner.js'

export const insights = Router()
const prompt = z.strictObject({text:text.min(1).max(2000)})

// A map pin represents an allocation, never a queued request or an idle asset.
// Opening a zone repeats the access check before returning its contact details.
insights.get('/rental-map', async (req,res)=>{
  const filter = z.strictObject({zone:zone.optional(),day:z.iso.date().optional()}).parse(req.query)
  const owner = req.user.role==='OWNER'
  if (!owner && (req.user.role!=='FIELD_OPERATOR' || !req.user.operator_id))
    throw new ApiError(403,'FORBIDDEN','A linked operator or owner account is required.')
  const result = await pool.query(`
    WITH allocated AS (
      SELECT b.farmer_id,fd.village_id,a.state,asset.id
      FROM assignments a JOIN bookings b ON b.id=a.booking_id JOIN fields fd ON fd.id=b.field_id
      CROSS JOIN LATERAL unnest(ARRAY[a.power_id,a.implement_id]) AS asset(id)
      WHERE ($1::boolean OR a.operator_id=$2)
        AND (a.state='ACTIVE' OR (a.state='RESERVED' AND a.end_at>$3))
        AND ($4::date IS NULL OR (a.start_at AT TIME ZONE 'Asia/Kolkata')::date=$4)
      UNION ALL
      SELECT r.farmer_id,f.village_id,r.state,r.tool_id
      FROM rentals r JOIN farmers f ON f.id=r.farmer_id
      WHERE $1 AND r.state='OUT'
    )
    SELECT v.zone,v.name AS village,f.name AS farmer,
      array_agg(DISTINCT m.code ORDER BY m.code) AS machines,
      array_agg(DISTINCT a.state ORDER BY a.state) AS states,
      CASE WHEN $5::text IS NOT NULL THEN f.phone END AS phone,
      v.latitude,v.longitude,v.district
    FROM allocated a JOIN villages v ON v.id=a.village_id
      JOIN farmers f ON f.id=a.farmer_id JOIN assets m ON m.id=a.id
    WHERE ($5 IS NULL OR v.zone=$5)
    GROUP BY v.id,f.id ORDER BY v.name,f.name,f.id`,
    [owner,req.user.operator_id,now(),filter.day,filter.zone])
  res.json({items:result.rows})
})

insights.get('/map', async (_req,res)=>{
  const result = await withTx(async tx=>{
    await tx.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY')
    const villages = await tx.query(`WITH work AS (
      SELECT f.village_id,count(*) FILTER(WHERE b.status='ACTIVE') AS active,
        count(*) FILTER(WHERE b.status='QUEUED') AS queued,
        count(*) FILTER(WHERE b.status='PAUSED') AS paused
      FROM fields f JOIN bookings b ON b.field_id=f.id GROUP BY f.village_id
    ), credit AS (
      SELECT f.village_id,sum(b.due_p) AS due FROM invoice_balances b
      JOIN invoices i USING(id) JOIN farmers f ON f.id=i.farmer_id WHERE i.khata GROUP BY f.village_id
    )
    SELECT v.id,v.name,v.zone,coalesce(w.active,0)::int AS active,coalesce(w.queued,0)::int AS queued,
      coalesce(w.paused,0)::int AS paused,coalesce(c.due,0) AS due_p
    FROM villages v LEFT JOIN work w ON w.village_id=v.id LEFT JOIN credit c ON c.village_id=v.id ORDER BY v.name`)
    const fleet = await tx.query(`SELECT m.code,m.kind,coalesce(last_job.zone,m.home_zone) AS zone,
      CASE WHEN m.condition<>'READY' THEN m.condition
        WHEN EXISTS(SELECT FROM assignments WHERE power_id=m.id AND state='ACTIVE') THEN 'ACTIVE'
        WHEN EXISTS(SELECT FROM assignments WHERE power_id=m.id AND state='RESERVED' AND start_at<=$1 AND end_at>$1) THEN 'RESERVED'
        ELSE 'IDLE' END AS state
      FROM assets m LEFT JOIN LATERAL (
        SELECT a.zone FROM assignments a JOIN segments s ON s.assignment_id=a.id
        WHERE a.power_id=m.id AND a.state IN ('ACTIVE','FINISHED','INTERRUPTED')
        ORDER BY s.started_at DESC LIMIT 1
      ) last_job ON true WHERE m.kind IN ('TRACTOR','COMBINE') ORDER BY m.code`,[now()])
    const travel = (await tx.query('SELECT * FROM travel')).rows
    const items = villages.rows.map(v=>{
      const nearest = fleet.rows.filter(m=>m.kind==='TRACTOR' && m.state==='IDLE')
        .map(m=>({code:m.code,minutes:travel.find(t=>t.from_zone===m.zone && t.to_zone===v.zone)?.minutes}))
        .sort((a,b)=>(a.minutes??45)-(b.minutes??45))[0]
      return {...v,nearest}
    })
    return {items,fleet:fleet.rows}
  })
  res.json(result)
})

// Select a fixed report. User text never becomes SQL.
insights.post('/copilot/query',async(req,res)=>{
  const question = prompt.parse(req.body).text.toLowerCase()
  if(question.includes('diesel') && req.user.role==='OWNER'){
    const result=await pool.query(`SELECT a.code AS label,sum(d.cost_p) AS amount_p
      FROM assets a JOIN diesel d ON d.asset_id=a.id WHERE a.kind='TRACTOR'
      GROUP BY a.id ORDER BY amount_p DESC,a.code LIMIT 1`)
    res.json({title:'Highest tractor diesel cost',items:result.rows})
  }else if(/overdue|late/.test(question)){
    const days=Number(question.match(/(\d{1,4})\s*days?/)?.[1]??0)
    const result=await pool.query(`SELECT a.code AS label,r.due_at FROM rentals r
      JOIN assets a ON a.id=r.tool_id WHERE r.state='OUT' AND r.due_at<$1::timestamptz-make_interval(days=>$2)
      ORDER BY r.due_at LIMIT 50`,[now(),days])
    res.json({title:'Tools overdue by more than '+days+' days',items:result.rows})
  }else if(/dues|unpaid|khata/.test(question)){
    const result=await pool.query(`SELECT v.name AS label,sum(b.due_p) AS amount_p
      FROM invoice_balances b JOIN farmers f ON f.id=b.farmer_id JOIN villages v ON v.id=f.village_id
      JOIN invoices i ON i.id=b.id WHERE b.due_p>0 AND (NOT $1::boolean OR i.khata)
      GROUP BY v.id ORDER BY amount_p DESC,v.name LIMIT 5`,[question.includes('khata')])
    res.json({title:'Top villages by outstanding balance',items:result.rows})
  }else throw new ApiError(422,'QUESTION','Ask about overdue tools or unpaid village balances. Owners can also check diesel costs.')
})

insights.post('/copilot/parse-booking',async(req,res)=>{
  const note=prompt.parse(req.body).text.toLowerCase()
  const service=/drill/.test(note)?'DRILL':/harvest|combine/.test(note)?'HARVEST':/rot[ao]vat/.test(note)?'ROTAVATOR':null
  if(!service)throw new ApiError(422,'SERVICE','Include drill, rotavator or harvest in the note.')
  const area=note.match(/(\d+(?:\.\d+)?)\s*(bigha|acre)/)
  const clock=+now()
  const day=localDay(clock+(/tomorrow/.test(note)?86400000:0))
  const start=day+(/afternoon/.test(note)?'T12:00':'T06:00')
  const end=day+(/morning/.test(note)?'T12:00':'T18:00')
  const result=await withTx(async tx=>{
    const matches=await tx.query(`SELECT f.id AS farmer_id,p.id AS field_id,v.zone,v.name AS village,p.acres,p.crop,
      round($2::numeric * CASE WHEN $3='bigha' THEN v.factor ELSE 1 END,4) AS requested_acres
      FROM farmers f JOIN fields p ON p.farmer_id=f.id JOIN villages v ON v.id=p.village_id
      WHERE strpos($1,lower(f.name))>0 AND strpos($1,lower(v.name))>0`,[note,area?.[1],area?.[2]])
    const crops=matches.rows.filter(p=>note.includes(p.crop.toLowerCase()))
    const candidates=crops.length?crops:matches.rows
    if(candidates.length!==1)throw new ApiError(422,'MATCH','Include an unambiguous saved farmer, village and crop, or choose the field manually.')
    const field=candidates[0]
    if(area && (!field.requested_acres || Number(field.requested_acres)!==Number(field.acres)))
      throw new ApiError(422,'AREA','The requested area could not be matched to the saved field. Verify acreage manually.')
    const data=await calendar(tx)
    // Preview only. The actual ticket must pass normal FIFO checks at dispatch.
    const opening=start+':00+05:30'
    data.queue.push({id:-1,ticket:'Draft',status:'QUEUED',service,zone:field.zone,
      window_start_at:new Date(opening),window_end_at:new Date(end+':00+05:30')})
    const preview=plan(data,{booking_ids:[-1],minutes:60,earliest_at:opening},clock)
    return {...field,service,start,end,availability:preview.proposals[0]?.allocation_reason??preview.waiting[0]?.reason}
  })
  res.json(result)
})
