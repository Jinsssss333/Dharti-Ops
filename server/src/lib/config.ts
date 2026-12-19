import { loadEnvFile } from 'node:process'
import { timestamp } from './validate.js'

try {
  loadEnvFile()
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
}

export const demoMode = process.env.DEMO_MODE === 'true'
const start = process.env.DEMO_START ?? '2026-06-18T10:00:00+05:30'
if (demoMode && !timestamp.safeParse(start).success) throw new Error('DEMO_START needs an ISO timestamp with a UTC offset.')
export const demoStart = new Date(start)
