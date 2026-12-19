import { loadEnvFile } from 'node:process'

try {
  loadEnvFile()
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
}

export const demoMode = process.env.DEMO_MODE === 'true'
export const demoStart = new Date(process.env.DEMO_START ?? '2026-06-18T10:00:00+05:30')
if (demoMode && Number.isNaN(demoStart.getTime())) throw new Error('DEMO_START must be a valid timestamp')
