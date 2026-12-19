import { readdir, readFile } from 'node:fs/promises'
import { pool, withTx } from '../server/src/lib/db.js'

const directory = new URL('./migrations/', import.meta.url)
try {
  const files = (await readdir(directory)).filter((file) => /^\d{3}_.+\.sql$/.test(file)).sort()
  await withTx(async (tx) => {
    // Serialize migration runs before checking the applied filenames.
    await tx.query('SELECT pg_advisory_xact_lock(42000)')
    await tx.query('CREATE TABLE IF NOT EXISTS schema_migrations (filename text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())')
    for (const file of files) {
      const existing = await tx.query('SELECT 1 FROM schema_migrations WHERE filename = $1', [file])
      if (existing.rowCount) continue
      await tx.query(await readFile(new URL(file, directory), 'utf8'))
      await tx.query('INSERT INTO schema_migrations (filename) VALUES ($1)', [file])
      console.log(`Applied ${file}`)
    }
  })
} finally {
  await pool.end()
}
