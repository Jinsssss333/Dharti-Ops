import { loadEnvFile } from 'node:process'

try {
  loadEnvFile()
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
}

if (process.env.DEMO_MODE === 'true') {
  throw new Error('Select a live database in .env and remove DEMO_MODE before starting Dharti Ops.')
}
