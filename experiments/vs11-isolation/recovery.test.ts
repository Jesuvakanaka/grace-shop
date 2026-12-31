// ZP-975: keeps the recovery rehearsal (recovery.ts) in the tests of this folder: wrong-folder files, both page addresses, names sent by
// visitors, a backup saved from its own target, and the other shops unchanged. Needs what recovery.ts needs: root, Postgres 16 in
// /usr/lib/postgresql/16/bin, and `GRACE_MULTI_BUSINESS=true npx next build`. Where Postgres 16 is not installed it is skipped, and says so.
import assert from 'node:assert'
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'

const ROOT = path.resolve(__dirname, '../..'), ready = existsSync('/usr/lib/postgresql/16/bin/initdb') && process.getuid?.() === 0
test('one shop is brought back and one shop moves, with every condition of the rehearsal right', { skip: ready ? false : 'needs root and Postgres 16 on this machine', timeout: 280_000 }, () => {
  const { DATABASE_URL: _a, DIRECT_URL: _b, ...env } = process.env
  const r = spawnSync(process.execPath, ['--import', 'tsx', 'experiments/vs11-isolation/recovery.ts'], { cwd: ROOT, env, encoding: 'utf8' }), out = r.stdout + r.stderr
  assert.strictEqual(r.status, 0, out.slice(-2000)); assert.match(out, /\nAll right\.\n/); assert.doesNotMatch(out, /NOT RIGHT/)
  const right = out.match(/ right: /g)?.length ?? 0
  assert.ok(right >= 31, `only ${right} conditions were checked`)
  for (const must of ['same name among the videos', 'same name among the product photos', 'named as /api/videos/:', 'named as /api/videos/public/:', 'saved from the damaged database itself is refused', 'the names a visitor sent do not stop it', 'in its own folder, byte for byte']) assert.ok(out.includes(must), `missing: ${must}`)
})
