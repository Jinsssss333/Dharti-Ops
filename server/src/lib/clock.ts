import { performance } from 'node:perf_hooks'
import { demoMode, demoStart } from './config.js'

const startedAt = performance.now()

export function now(): Date {
  return demoMode ? new Date(demoStart.getTime() + performance.now() - startedAt) : new Date()
}
