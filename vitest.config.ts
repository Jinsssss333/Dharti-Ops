import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    setupFiles: ['./tests/setup.ts'],
    env: {
      DEMO_MODE: 'true',
      DEMO_START: '2026-06-18T10:00:00+05:30',
    },
  },
})
