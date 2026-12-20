import type { Tx } from '../server/src/lib/db.js'
import { lockCalendar } from '../server/src/modules/dispatch/locks.js'
import { zone } from '../server/src/lib/validate.js'

// Only the fleet sizes given in the problem statement, pp. 1 and 3.
// No sample farmers, transactions, travel times, tools or logins.
const targets = [
  ['TRACTOR', 'TR', 8], ['DRILL', 'SD', 5], ['COMBINE', 'CH', 2], ['REAPER', 'SR', 2],
] as const

export async function registerFleet(tx: Tx, homeZone: string, rainRush = false) {
  const home = zone.parse(homeZone)
  await lockCalendar(tx)
  const added: string[] = []
  for (const [kind, prefix, total] of targets) {
    // Count existing assets even while broken, out on hire or in service.
    const result = await tx.query(`
      INSERT INTO assets(code,kind,home_zone)
      SELECT candidate,$1,$2 FROM (
        SELECT $3::text || '-' || lpad(n::text,2,'0') AS candidate
        FROM generate_series(1,$4::int) n ORDER BY n
      ) codes WHERE NOT EXISTS (SELECT 1 FROM assets WHERE code=candidate)
      ORDER BY candidate LIMIT greatest(0,$4::int-(SELECT count(*) FROM assets WHERE kind=$1))
      RETURNING code`, [kind, home, prefix, total])
    added.push(...result.rows.map(r=>r.code))
    const count = await tx.query('SELECT count(*)::int AS n FROM assets WHERE kind=$1',[kind])
    if (count.rows[0].n < total) throw Error('Resolve conflicting ' + prefix + ' codes before importing.')
  }
  // Numbered roster slots only. An owner can enter the names and wages in Dispatch.
  const operators = await tx.query(`
    WITH missing AS (
      SELECT lpad(n::text,2,'0') AS suffix FROM generate_series(1,10) n
      WHERE NOT EXISTS (SELECT 1 FROM operators WHERE code='OP-'||lpad(n::text,2,'0'))
      ORDER BY n LIMIT greatest(0,10-(SELECT count(*) FROM operators))
    )
    INSERT INTO operators(code,name,wage_hour_p,home_zone,available)
    SELECT 'OP-'||suffix,'Operator '||suffix,0,$1,
      NOT $2::boolean OR row_number() OVER (ORDER BY suffix) + (SELECT count(*) FROM operators WHERE available) <= 8
    FROM missing ORDER BY suffix RETURNING code`,[home,rainRush])
  return [...added,...operators.rows.map(r=>r.code)]
}
