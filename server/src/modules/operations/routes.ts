import { randomUUID } from 'node:crypto'
import { mkdir, unlink, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { Router } from 'express'
import multer from 'multer'
import { z } from 'zod'
import type { FieldDependencies } from '../field-api.js'
import { amount, ApiError, decimal, entryKey, note, pathId, required } from '../validation.js'
import { requireAssigned, acceptDispute, finishInput, finishJob, startJob } from './service.js'

const upload = multer({ limits: { files: 1, fileSize: 5 * 1024 * 1024, fields: 0 } })
const dieselInput = z.strictObject({
  entry_key: entryKey,
  liters: decimal.refine((value) => Number(value) > 0),
  cost_p: amount,
})

export function operationsRouter(deps: FieldDependencies) {
  const router = Router()
  const { withTx } = deps

  router.get('/job-operators', async (_req,res) => {
    res.json({items:await withTx(async tx => (await tx.query('SELECT id,name,code FROM operators ORDER BY name')).rows)})
  })
  router.get('/jobs', async (req, res) => {
    const { operator_id, day } = z
      .strictObject({ operator_id: pathId, day: z.iso.date() })
      .parse({ ...req.query, operator_id: req.query.operator_id ?? String(req.user.operator_id) })
    if (!req.user.permissions.includes('jobs.all') && operator_id !== req.user.operator_id)
      throw new ApiError(403,'OWN_JOBS','Choose your own jobs.')
    const items = await withTx(
      async (tx) =>
        (
          await tx.query(
            `
      SELECT a.id AS assignment_id,a.start_at,a.end_at,a.state,b.id AS booking_id,b.ticket,b.status,
        b.service,b.unit,b.rate_p,b.agreed_acres,f.name AS farmer,fd.label AS field,
        p.code AS power_code,p.meter,m.code AS implement_code,s.id AS segment_id,
        greatest(0,b.agreed_acres-coalesce((SELECT sum(done.acres) FROM segments done
          JOIN assignments old ON old.id=done.assignment_id WHERE old.booking_id=b.id),0)) AS remaining_acres
      FROM assignments a JOIN bookings b ON b.id=a.booking_id JOIN farmers f ON f.id=b.farmer_id
      JOIN fields fd ON fd.id=b.field_id JOIN assets p ON p.id=a.power_id
      LEFT JOIN assets m ON m.id=a.implement_id LEFT JOIN segments s ON s.assignment_id=a.id
      WHERE a.operator_id=$1 AND (a.start_at AT TIME ZONE 'Asia/Kolkata')::date=$2
        AND a.state<>'RELEASED' ORDER BY a.start_at,a.id`,
            [operator_id, day],
          )
        ).rows,
    )
    if (req.user.role!=='OWNER') for (const item of items) delete item.rate_p
    res.json({ items })
  })

  router.post('/assignments/:id/start', async (req, res) => {
    const assignmentId = pathId.parse(req.params.id)
    const { meter_start } = z.strictObject({ meter_start: decimal }).parse(req.body)
    const { replay, ...job } = await withTx((tx) => startJob(tx, assignmentId, meter_start, deps))
    res.status(replay ? 200 : 201).json(job)
  })

  router.post('/media', upload.single('photo'), async (req, res) => {
    const bytes = req.file?.buffer
    if (!bytes) throw new ApiError(400, 'MISSING_PHOTO', 'Choose a photo to upload.')
    const jpeg = bytes.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))
    const png = bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
    const mime = jpeg ? 'image/jpeg' : png ? 'image/png' : null
    if (!mime || mime !== req.file?.mimetype)
      throw new ApiError(422, 'BAD_PHOTO', 'Use a JPEG or PNG photo.')
    const key = randomUUID()
    await mkdir(deps.uploadDir, { recursive: true })
    const path = resolve(deps.uploadDir, key)
    await writeFile(path, bytes, { flag: 'wx', mode: 0o600 })
    try {
      const photo = await withTx(
        async (tx) =>
          (
            await tx.query(
              `
        INSERT INTO media(storage_key,mime,bytes,uploaded_by) VALUES ($1,$2,$3,$4) RETURNING id AS photo_id`,
              [key, mime, bytes.length,req.user.id],
            )
          ).rows[0],
      )
      res.status(201).json(photo)
    } catch (error) {
      await unlink(path)
      throw error
    }
  })

  router.get('/media/:id', async (req, res) => {
    const photoId = pathId.parse(req.params.id)
    const photo = await withTx(async (tx) =>
      required(
        (await tx.query('SELECT storage_key,mime FROM media WHERE id=$1 AND ($2::int IS NULL OR uploaded_by=$2)', [photoId,req.user.operator_id ? req.user.id : null])).rows[0],
        'Photo',
      ),
    )
    res.type(photo.mime).set('X-Content-Type-Options', 'nosniff')
    res.sendFile(photo.storage_key, { root: resolve(deps.uploadDir) })
  })

  router.post('/segments/:id/diesel', async (req, res) => {
    const segmentId = pathId.parse(req.params.id)
    const input = dieselInput.parse(req.body)
    const { replay, ...entry } = await withTx(async (tx) => {
      const segment = required(
        (
          await tx.query(
            `SELECT s.decision,a.power_id,a.operator_id FROM segments s
        JOIN assignments a ON a.id=s.assignment_id WHERE s.id=$1 FOR UPDATE OF s`,
            [segmentId],
          )
        ).rows[0],
        'Segment',
      )
      requireAssigned(segment.operator_id)
      const previous = (await tx.query('SELECT * FROM diesel WHERE entry_key=$1', [input.entry_key]))
        .rows[0]
      if (previous) {
        if (
          previous.segment_id !== segmentId ||
          Number(previous.liters) !== Number(input.liters) ||
          previous.cost_p !== input.cost_p
        )
          throw new ApiError(409, 'KEY_REUSED', 'This fuel entry key was already used.')
        return { replay: true, id: previous.id, asset_id: previous.asset_id }
      }
      if (segment.decision !== 'OPEN')
        throw new ApiError(409, 'JOB_CLOSED', 'Fuel can only be recorded on an open job.')
      const result = await tx.query(
        `INSERT INTO diesel(segment_id,asset_id,liters,cost_p,entry_key,created_at)
        VALUES ($1,$2,$3,$4,$5,$6) RETURNING id,asset_id`,
        [segmentId, segment.power_id, input.liters, input.cost_p, input.entry_key, deps.now()],
      )
      return { replay: false, ...result.rows[0] }
    })
    res.status(replay ? 200 : 201).json(entry)
  })

  router.post('/segments/:id/finish', async (req, res) => {
    const segmentId = pathId.parse(req.params.id)
    const input = finishInput.parse(req.body)
    res.json(await withTx((tx) => finishJob(tx, segmentId, input, deps)))
  })

  router.post('/segments/:id/accept', async (req, res) => {
    const segmentId = pathId.parse(req.params.id)
    const input = z
      .strictObject({ note, variance_confirmed: z.boolean().default(false) })
      .parse(req.body)
    res.json(
      await withTx((tx) => acceptDispute(tx, segmentId, input.note, input.variance_confirmed, deps)),
    )
  })

  return router
}
