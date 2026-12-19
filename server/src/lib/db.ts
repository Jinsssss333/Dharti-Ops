import './config.js'
import pg from 'pg'
import type { PoolClient } from 'pg'

export type Tx = PoolClient
export const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  connectionTimeoutMillis: 3000,
})
pool.on('error', (error) => console.error('Idle PostgreSQL connection failed', error))

export async function withTx<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  const tx = await pool.connect()
  let discard = false
  try {
    await tx.query('BEGIN')
    const result = await fn(tx)
    await tx.query('COMMIT')
    return result
  } catch (error) {
    try {
      await tx.query('ROLLBACK')
    } catch {
      discard = true
    }
    throw error
  } finally {
    tx.release(discard)
  }
}
