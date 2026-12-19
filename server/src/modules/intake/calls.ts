import express, { Router } from 'express'
import { timingSafeEqual } from 'node:crypto'
import { ApiError } from '../../lib/errors.js'
import { createRequest } from './repo.js'
import { requestInput } from './schemas.js'

// Install before session middleware. Only a trusted provider adapter may deliver events here.
export const incoming = Router()
incoming.post('/inbox/webhook',express.urlencoded({extended:false,limit:'16kb'}),async (req,res)=>{
  const secret = process.env.CALL_WEBHOOK_SECRET
  if (!secret || secret.length<32) throw new ApiError(503,'DISABLED','Call integration is disabled.')
  const expected = Buffer.from('Bearer '+secret)
  const provided = Buffer.from(req.get('Authorization') ?? '')
  if (expected.length!==provided.length || !timingSafeEqual(expected,provided))
    throw new ApiError(403,'CALL_AUTH','Invalid call credentials.')
  const body = req.body ?? {}
  const event = body.CallSid ?? body.call_id
  if (typeof event!=='string' || !event.trim()) throw new ApiError(400,'EVENT','Provide a unique call identifier.')
  const status = String(body.CallStatus ?? body.status).toLowerCase()
  const input = requestInput.parse({
    source:['no-answer','busy','missed','failed','canceled'].includes(status)?'MISSED':'CALL',
    phone:body.From ?? body.Caller ?? body.phone,
    transcript:body.transcript,
    batch_key:'provider:'+event
  })
  const {request,replay} = await createRequest(input)
  res.status(replay?200:201).json(request)
})
