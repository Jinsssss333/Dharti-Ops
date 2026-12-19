import { pool, withTx } from '../server/src/lib/db.js'
import { migrate } from './runner.js'

try {
  const applied = await withTx(migrate)
  for (const file of applied) console.log(`Applied ${file}`)
  if (!applied.length) console.log('Database is up to date.')
} finally {
  await pool.end()
}
