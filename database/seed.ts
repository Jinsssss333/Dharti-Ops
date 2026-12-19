import { readdir, readFile } from 'node:fs/promises'
import { pool, withTx } from '../server/src/lib/db.js'

const directory = new URL('./seeds/', import.meta.url)
try {
  if (process.env.DEMO_MODE !== 'true') throw new Error('Set DEMO_MODE=true to load demo fixtures.')
  const files = (await readdir(directory)).filter((file) => /^\d+_.+\.sql$/.test(file)).sort()
  await withTx(async (tx) => {
    await tx.query('SELECT pg_advisory_xact_lock(42000)')
    for (const file of files) {
      await tx.query(await readFile(new URL(file, directory), 'utf8'))
      console.log(`Loaded ${file}`)
    }
  })
} finally {
  await pool.end()
}
