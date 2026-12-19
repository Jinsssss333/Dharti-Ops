import { Router } from 'express'
import { z } from 'zod'
import * as repo from './repo.js'
import { farmerInput, fieldInput, requestInput, requestState } from './schemas.js'

export const router = Router()

router.get('/villages', async (_req, res) => {
  res.json({ items: await repo.listVillages() })
})

router.get('/requests', async (req, res) => {
  const state = requestState.optional().parse(req.query.state)
  res.json({ items: await repo.listRequests(state) })
})

router.post('/requests', async (req, res) => {
  const { request, replay } = await repo.createRequest(requestInput.parse(req.body))
  res.status(replay ? 200 : 201).json(request)
})

router.get('/farmers', async (req, res) => {
  const search = z.string().trim().max(200).default('').parse(req.query.q)
  res.json({ items: await repo.listFarmers(search) })
})

router.post('/farmers', async (req, res) => {
  res.status(201).json(await repo.createFarmer(farmerInput.parse(req.body)))
})

router.post('/fields', async (req, res) => {
  res.status(201).json(await repo.createField(fieldInput.parse(req.body)))
})
