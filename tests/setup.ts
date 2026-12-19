import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import pg from 'pg'
import { afterAll, beforeAll } from 'vitest'
import { migrate } from '../database/runner.js'
import '../server/src/lib/config.js'

const testUrl = process.env.TEST_DATABASE_URL
if (!testUrl) throw new Error('Set TEST_DATABASE_URL to a dedicated PostgreSQL test database.')

// Compare live connections, since a socket URL and a TCP URL can refer to the same database.
const live = new pg.Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 3000 })
const scratch = new pg.Client({ connectionString: testUrl, connectionTimeoutMillis: 3000 })
const identify = `SELECT current_database() AS name,
                         (SELECT oid FROM pg_database WHERE datname = current_database()) AS oid,
                         pg_postmaster_start_time() AS started_at`
try {
  await live.connect()
  await scratch.connect()
  const [liveIdentity, testIdentity] = await Promise.all([live.query(identify), scratch.query(identify)])
  assert.notDeepEqual(testIdentity.rows[0], liveIdentity.rows[0], 'The test and live databases must be separate.')
} finally {
  await Promise.all([live.end(), scratch.end()])
}

// Each test file owns one temporary schema, including its migration ledger and sequences.
const schema = 'test_' + randomUUID().replaceAll('-', '')
const url = new URL(testUrl)
url.searchParams.set('options', '-c search_path=' + schema)
process.env.DATABASE_URL = url.toString()
const { pool, withTx } = await import('../server/src/lib/db.js')
let initialized = false

beforeAll(async () => {
  await withTx(async (tx) => {
    await tx.query(`CREATE SCHEMA ${schema}`)
    const result = await tx.query('SELECT current_schema() AS name')
    assert.equal(result.rows[0].name, schema)
    await migrate(tx)
  })
  initialized = true
})

afterAll(async () => {
  try {
    if (initialized) await pool.query(`DROP SCHEMA ${schema} CASCADE`)
  } finally {
    await pool.end()
  }
})
