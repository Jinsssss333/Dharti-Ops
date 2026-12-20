import { pool, withTx } from '../server/src/lib/db.js'
import { registerFleet } from './fleet.js'

try {
  const [home, mode, ...extra] = process.argv.slice(2)
  if (!home || (mode && mode !== '--rain-rush') || extra.length)
    throw Error('Usage: npm run db:fleet -- SAN [--rain-rush]')
  const codes = await withTx(tx => registerFleet(tx,home,mode==='--rain-rush'))
  console.log(codes.length ? 'Registered ' + codes.join(', ') : 'Fleet targets already met.')
} finally {
  await pool.end()
}
