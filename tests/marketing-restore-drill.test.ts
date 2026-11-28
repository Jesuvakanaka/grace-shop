// ZP-1120 (MM-15-AC6): the backup and restore drill runs, and refuses anything but a local database.
// The full run makes and drops its own two databases (grace_drill_*); it never touches DATABASE_URL's database.
import { describe, test } from 'node:test'
import assert from 'node:assert'
import fs from 'node:fs'
import path from 'node:path'
import { compare, databaseUrl, DRILL_NAME, restoreErrors, runDrill } from '../scripts/marketing-restore-drill'

const snap = (rows: Record<string, [number, string]>, triggers = 6, migrations = 'a,b') => ({
  tables: new Map(Object.entries(rows).map(([t, [n, sum]]) => [t, { rows: n, sum }])), migrations, triggers,
})

describe('ZP-1120 MM-15-AC6: restore drill', () => {
  test('a restore that loses rows, changes them, misses a table, a migration or the triggers is reported', () => {
    const good = snap({ MarketingPost: [1, 'x'], Sale: [1, 'y'] })
    assert.deepStrictEqual(compare(good, snap({ MarketingPost: [1, 'x'], Sale: [1, 'y'] })), [])
    assert.deepStrictEqual(compare(good, snap({ MarketingPost: [0, ''], Sale: [1, 'y'] })), ['MarketingPost: 1 rows before, 0 after'])
    assert.deepStrictEqual(compare(good, snap({ MarketingPost: [1, 'z'], Sale: [1, 'y'] })), ['MarketingPost: same count, different contents'])
    assert.deepStrictEqual(compare(good, snap({ MarketingPost: [1, 'x'] })), ['Sale: missing after restore'])
    assert.deepStrictEqual(compare(good, snap({ MarketingPost: [1, 'x'], Sale: [1, 'y'] }, 0)), ['revision triggers: 6 before, 0 after'])
    assert.deepStrictEqual(compare(good, snap({ MarketingPost: [1, 'x'], Sale: [1, 'y'] }, 6, 'a')), ['migration history differs'])
  })

  test('a newer pg_dump\'s unknown setting is the only restore error let through; any other error fails the drill', () => {
    const harmless = 'pg_restore: error: could not execute query: ERROR:  unrecognized configuration parameter "transaction_timeout"\nCommand was: SET transaction_timeout = 0;\npg_restore: warning: errors ignored on restore: 1\n'
    assert.deepStrictEqual(restoreErrors(harmless), [])
    assert.deepStrictEqual(restoreErrors(''), [])
    const real = 'pg_restore: error: could not execute query: ERROR:  relation "MarketingPost" already exists\nCommand was: CREATE TABLE ...\npg_restore: warning: errors ignored on restore: 1\n'
    assert.deepStrictEqual(restoreErrors(real), ['pg_restore: error: could not execute query: ERROR:  relation "MarketingPost" already exists'])
  })

  test('only its own throwaway databases can be dropped, on the same server', () => {
    assert.ok(DRILL_NAME.test('grace_drill_src_20261128214015') && DRILL_NAME.test('grace_drill_restore_20261128214015'))
    for (const n of ['grace_shop', 'grace_shop_test', 'grace_drill_src_', 'grace_drill_x_20261128']) assert.ok(!DRILL_NAME.test(n), n)
    assert.strictEqual(databaseUrl('postgresql://u:p@localhost:5433/grace_shop_test?schema=public', 'grace_drill_src_1'), 'postgresql://u:p@localhost:5433/grace_drill_src_1')
  })

  test('refuses before connecting when the database is not local, or in production', async () => {
    await assert.rejects(() => runDrill({ DATABASE_URL: 'postgresql://u:p@10.0.0.5:5432/grace' }, () => {}), /Refusing to run the marketing restore drill/)
    await assert.rejects(() => runDrill({ DATABASE_URL: 'postgresql://u:p@localhost:5432/grace', NODE_ENV: 'production' }, () => {}), /NODE_ENV=production/)
    await assert.rejects(() => runDrill({ DATABASE_URL: 'postgresql://u:p@localhost:5432/grace', K_SERVICE: 'grace-shop' }, () => {}), /Cloud Run/)
  })

  test('a real backup and restore of a freshly migrated database comes back identical, and both copies are dropped', async () => {
    const lines: string[] = []
    const r = await runDrill(process.env, (s) => lines.push(s))
    assert.deepStrictEqual(r.mismatches, [])
    assert.ok(r.ok && r.tables > 50 && r.rows > 0, JSON.stringify(r))
    for (const s of ['create databases', 'migrate deploy', 'backup (pg_dump -Fc)', 'restore (pg_restore)']) assert.ok(s in r.timingsMs, s)
    assert.ok(!lines.some((l) => l.includes('could not drop')), lines.join('\n'))
  })

  test('the runbook names the drill command and the halt switch', () => {
    const book = fs.readFileSync(path.join(__dirname, '..', 'docs', 'marketing', 'runbook.md'), 'utf8')
    assert.match(book, /npm run marketing:restore-drill/)
    assert.match(book, /Stop all marketing/)
  })
})
