import { Router } from 'express'
import { queryId } from '../../lib/validate.js'
import * as repo from './repo.js'
import { bookingInput, farmerInput, farmerSearch, fieldInput, requestInput, requestState, villageInput, villageLocation } from './schemas.js'
import { createBookings } from './service.js'

export const router = Router()

router.get('/villages', async (_req, res) => {
  res.json({ items: await repo.listVillages() })
})

router.post('/villages', async (req, res) => {
  res.status(201).json(await repo.createVillage(villageInput.parse(req.body)))
})

router.put('/villages/:id/location', async (req, res) => {
  res.json(await repo.setVillageLocation(queryId.parse(req.params.id), villageLocation.parse(req.body)))
})

router.get('/requests', async (req, res) => {
  const state = requestState.optional().parse(req.query.state)
  const requestId = queryId.optional().parse(req.query.id)
  res.json({ items: await repo.listRequests(state, requestId) })
})

router.post(['/requests','/inbox/simulate-call'], async (req, res) => {
  const { request, replay } = await repo.createRequest(requestInput.parse(req.body))
  res.status(replay ? 200 : 201).json(request)
})

router.get('/farmers', async (req, res) => {
  const search = farmerSearch.parse(req.query.q)
  res.json({ items: await repo.listFarmers(search) })
})

router.post('/farmers', async (req, res) => {
  res.status(201).json(await repo.createFarmer(farmerInput.parse(req.body)))
})

router.post('/fields', async (req, res) => {
  res.status(201).json(await repo.createField(fieldInput.parse(req.body)))
})

router.post('/requests/:id/bookings', async (req, res) => {
  const requestId = queryId.parse(req.params.id)
  const items = await createBookings(requestId, bookingInput.parse(req.body))
  res.status(201).json({ items })
})

router.get('/outbox', async (req, res) => {
  const bookingId = queryId.optional().parse(req.query.booking_id)
  res.json({ items: await repo.listOutbox(bookingId) })
})
