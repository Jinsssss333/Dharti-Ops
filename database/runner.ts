import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Tx } from '../server/src/lib/db.js'

export async function migrate(tx: Tx): Promise<string[]> {
  const directory = join('database', 'migrations')
  const files = (await readdir(directory)).filter((name) => /^\d{3}_.+\.sql$/.test(name)).sort()
  const applied: string[] = []

  // A second migration run must wait for the entire transaction to commit.
  await tx.query('SELECT pg_advisory_xact_lock(42000)')
  await tx.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    filename text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now()
  )`)
  for (const file of files) {
    const existing = await tx.query('SELECT 1 FROM schema_migrations WHERE filename = $1', [file])
    if (existing.rowCount) continue
    await tx.query(await readFile(join(directory, file), 'utf8'))
    await tx.query('INSERT INTO schema_migrations (filename) VALUES ($1)', [file])
    applied.push(file)
  }
  return applied
}
