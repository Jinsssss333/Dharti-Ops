import { pool, withTx } from '../server/src/lib/db.js'
import { seed } from './runner.js'

try {
  const loaded = await withTx(seed)
  for (const file of loaded) console.log(`Loaded ${file}`)
} finally {
  await pool.end()
}
