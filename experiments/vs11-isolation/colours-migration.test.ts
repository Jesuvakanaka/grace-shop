// ZP-975, review of 86bc02c: the website colours migration goes up, back and up again on throwaway databases. The way back is the one
// written in the migration itself. Needs Postgres on this machine; makes and drops its own databases.
//   npx tsx --test experiments/vs11-isolation/colours-migration.test.ts
import assert from 'node:assert'
import { execFileSync } from 'node:child_process'
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import { openDb } from './fixture'

const ROOT = path.resolve(__dirname, '../..'), ADMIN = process.env.VS11_ADMIN_URL ?? 'postgresql://grace:grace_ci_only@localhost:5432/postgres'
const NAME = '20261229180000_website_colours', DIR = path.join(ROOT, 'prisma/migrations'), DBS = ['vs11_spike_colours_then', 'vs11_spike_colours_now']
const url = (db: string) => { const u = new URL(ADMIN); u.pathname = `/${db}`; return u.toString() }
const UNDO = /^-- Undo: (.+)$/m.exec(readFileSync(path.join(DIR, NAME, 'migration.sql'), 'utf8'))![1].split(';').map((s) => s.trim()).filter(Boolean)
const admin = async (sql: string) => { const db = openDb(ADMIN); try { await db.$executeRawUnsafe(sql) } finally { await db.$disconnect() } }
after(async () => { for (const d of DBS) await admin(`DROP DATABASE IF EXISTS ${d} WITH (FORCE)`) })

for (const [i, when] of ['as it was that day', 'with everything built since'].entries()) test(`${when}: up, back and up again; websites keep what they had`, async () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'colours-')), at = url(DBS[i]), inTmp = path.join(tmp, 'migrations')
  const up = () => execFileSync('npx', ['prisma', 'migrate', 'deploy', '--schema', path.join(tmp, 'schema.prisma')], { cwd: ROOT, env: { ...process.env, DATABASE_URL: at, DIRECT_URL: at }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  await admin(`DROP DATABASE IF EXISTS ${DBS[i]} WITH (FORCE)`); await admin(`CREATE DATABASE ${DBS[i]}`)
  const db = openDb(at)
  try {
    cpSync(path.join(ROOT, 'prisma/schema.prisma'), path.join(tmp, 'schema.prisma')); cpSync(DIR, inTmp, { recursive: true })
    const later = readdirSync(DIR).filter((n) => /^\d/.test(n) && (n === NAME || (i === 0 && n > NAME)))
    for (const n of later) rmSync(path.join(inTmp, n), { recursive: true })
    up()
    const columns = async () => (await db.$queryRaw<{ c: string }[]>`SELECT column_name || ' ' || data_type || ' ' || coalesce(column_default, '-') AS c FROM information_schema.columns WHERE table_schema = 'public' ORDER BY table_name, ordinal_position`).map((r) => r.c)
    const checks = async () => (await db.$queryRaw<{ c: string }[]>`SELECT conname || pg_get_constraintdef(oid) AS c FROM pg_constraint WHERE connamespace = 'public'::regnamespace ORDER BY 1`).map((r) => r.c)
    const rows = async (): Promise<Record<string, unknown>[]> => (await db.$queryRaw<{ r: Record<string, unknown> }[]>`SELECT to_jsonb(w) AS r FROM "Website" w ORDER BY id`).map(({ r }) => { const { mainColour: _c, background: _b, ...rest } = r; return rest })
    await db.$executeRawUnsafe(`INSERT INTO "Website" (id, name, "updatedAt") VALUES ('style', 'Msasa Style', now()), ('tech', 'Msasa Tech', now())`)
    const shape = await columns(), rules = await checks(), kept = await rows(); assert.strictEqual(kept.length, 2)

    cpSync(path.join(DIR, NAME), path.join(inTmp, NAME), { recursive: true }); assert.match(up(), new RegExp(NAME))
    const colours = () => db.$queryRaw<{ c: string }[]>`SELECT "mainColour" || ' ' || "background" AS c FROM "Website" ORDER BY id`
    assert.deepStrictEqual((await colours()).map((r) => r.c), ['#5f7a1f CREAM', '#5f7a1f CREAM'], 'websites that were there keep the colours they had')
    assert.deepStrictEqual(await rows(), kept); await db.$executeRawUnsafe(`UPDATE "Website" SET "mainColour" = '#1d5fd1', "background" = 'WHITE' WHERE id = 'tech'`)
    await assert.rejects(db.$executeRawUnsafe(`UPDATE "Website" SET "mainColour" = 'red;}' WHERE id = 'tech'`)); assert.match(up(), /No pending migrations/)

    for (const sql of UNDO) await db.$executeRawUnsafe(sql)
    await db.$executeRaw`DELETE FROM "_prisma_migrations" WHERE migration_name = ${NAME}`
    assert.deepStrictEqual([await columns(), await checks(), await rows()], [shape, rules, kept], 'going back leaves exactly what was there before')

    assert.match(up(), new RegExp(NAME)); assert.deepStrictEqual((await colours()).map((r) => r.c), ['#5f7a1f CREAM', '#5f7a1f CREAM']); assert.deepStrictEqual(await rows(), kept)
  } finally { await db.$disconnect(); rmSync(tmp, { recursive: true, force: true }) }
})
