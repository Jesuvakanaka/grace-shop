// ZP-975: measures many businesses on one Postgres and one program, and restoring one business on its own.
//   npx tsx experiments/vs11-isolation/scale-check.ts [businesses=50]
// Made-up data on this machine only. It makes and drops vs11_spike_* databases, so do not run it beside the tests.
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cp, mkdir, readdir, readFile, rm } from 'node:fs/promises'
import path from 'node:path'
import type { PrismaClient } from '@prisma/client'
import { DATA_DIR, openDb, teardown } from './fixture'
import { setupReal } from './real-fixture'

const N = Number(process.argv[2] ?? 50)
const ADMIN = process.env.VS11_ADMIN_URL ?? 'postgresql://grace:grace_ci_only@localhost:5432/postgres'
const at = (db: string, limit = 1) => { const u = new URL(ADMIN); u.pathname = `/${db}`; u.searchParams.set('connection_limit', String(limit)); return u.toString() }
const plain = (db: string) => { const u = new URL(ADMIN); u.pathname = `/${db}`; return u.toString() }
const rss = () => Math.round(process.memoryUsage().rss / 1048576)
const timed = async <T>(f: () => Promise<T> | T): Promise<[number, T]> => { const t = performance.now(); const v = await f(); return [Math.round(performance.now() - t), v] }
const names = Array.from({ length: N }, (_, i) => `vs11_spike_n${i}`)

/** Every table's rows as one hash, so any difference shows. */
async function fingerprint(db: PrismaClient): Promise<Record<string, string>> {
  const tables = await db.$queryRaw<{ t: string }[]>`SELECT tablename AS t FROM pg_tables WHERE schemaname = 'public' ORDER BY 1`
  const out: Record<string, string> = {}
  for (const { t } of tables) out[t] = (await db.$queryRawUnsafe<{ h: string }[]>(`SELECT count(*) || ':' || md5(coalesce(string_agg(x::text, '|' ORDER BY x::text), '')) AS h FROM "${t}" x`))[0].h
  return out
}
async function files(dir: string): Promise<string[]> {
  const out: string[] = []
  for (const f of (await readdir(dir, { recursive: true, withFileTypes: true })).filter((f) => f.isFile())) {
    const p = path.join(f.parentPath, f.name)
    out.push(`${path.relative(dir, p)} ${createHash('sha256').update(await readFile(p)).digest('hex')}`)
  }
  return out.sort()
}

async function main() {
  const admin = openDb(at('postgres'))
  const state = await setupReal()
  const result: Record<string, unknown> = { businesses: N }
  try {
    // ---- restoring business A alone
    const [a, b] = [openDb(at('vs11_spike_a')), openDb(at('vs11_spike_b'))]
    const [beforeA, beforeB] = [await fingerprint(a), await fingerprint(b)]
    const mediaA = path.join(state.mediaRoot, 'a'), mediaB = path.join(state.mediaRoot, 'b'), backup = path.join(DATA_DIR, 'backup')
    const [filesA, filesB] = [await files(mediaA), await files(mediaB)]
    await mkdir(backup, { recursive: true })
    const [backupMs] = await timed(async () => {
      execFileSync('pg_dump', ['-Fc', '-f', path.join(backup, 'a.dump'), plain('vs11_spike_a')])
      await cp(mediaA, path.join(backup, 'media'), { recursive: true })
    })
    // The accident: products gone, prices wrong, photos lost.
    await a.$executeRawUnsafe('TRUNCATE "Product" CASCADE')
    await rm(mediaA, { recursive: true })
    const damaged = await fingerprint(a)
    await a.$disconnect()
    const [restoreMs] = await timed(async () => {
      await admin.$executeRawUnsafe('CREATE DATABASE vs11_spike_nrestored')
      const r = spawnSync('pg_restore', ['--exit-on-error', '-d', plain('vs11_spike_nrestored'), path.join(backup, 'a.dump')])
      if (r.status !== 0) throw new Error(String(r.stderr))
      await cp(path.join(backup, 'media'), mediaA, { recursive: true })
    })
    const back = openDb(at('vs11_spike_nrestored'))
    const same = (x: unknown, y: unknown) => JSON.stringify(x) === JSON.stringify(y)
    result.restore = { backupMs, restoreMs, tables: Object.keys(beforeA).length, photos: filesA.length, damageSeen: !same(damaged, beforeA), dataBack: same(await fingerprint(back), beforeA), photosBack: same(await files(mediaA), filesA), otherBusinessUnchanged: same(await fingerprint(b), beforeB) && same(await files(mediaB), filesB) }
    await b.$disconnect(); await back.$disconnect()

    // ---- many businesses
    const [createMs] = await timed(async () => { for (const n of names) await admin.$executeRawUnsafe(`CREATE DATABASE ${n} TEMPLATE vs11_spike_b`) })
    const size = await admin.$queryRaw<{ mb: number }[]>`SELECT (pg_database_size('vs11_spike_n0') / 1048576.0)::float8 AS mb`
    const connections = async () => Number((await admin.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM pg_stat_activity WHERE datname LIKE 'vs11_spike_n%'`)[0].n)
    result.create = { perBusinessMs: Math.round(createMs / N), emptyDatabaseMb: Math.round(size[0].mb) }
    for (const limit of [3, 1]) {
      const start = rss()
      const dbs = names.map((n) => openDb(at(n, limit)))
      const [firstMs] = await timed(async () => { for (const d of dbs) await d.product.findMany() })
      // Several visitors at every shop at once.
      const waits: number[] = []
      const [busyMs] = await timed(() => Promise.all(dbs.flatMap((d) => Array.from({ length: 20 }, async () => { const [ms] = await timed(() => d.product.findMany({ include: { images: true, category: true } })); waits.push(ms) }))))
      waits.sort((x, y) => x - y)
      result[`programWith${limit}ConnectionsEach`] = { connections: await connections(), memoryMb: rss() - start, firstVisitMs: Math.round(firstMs / N), reads: waits.length, allReadsMs: busyMs, slowest5PercentMs: waits[Math.floor(waits.length * 0.95)] }
      await Promise.all(dbs.map((d) => d.$disconnect()))
    }
    // ---- changing the shape of every database (an app upgrade)
    const [upgradeMs] = await timed(async () => { for (const n of names.slice(0, 5)) execFileSync('npx', ['prisma', 'migrate', 'deploy'], { env: { ...process.env, DATABASE_URL: at(n), DIRECT_URL: at(n) }, stdio: 'pipe' }) })
    result.upgradeCheckPerBusinessMs = Math.round(upgradeMs / 5)
    console.log(JSON.stringify(result, null, 1))
  } finally {
    for (const n of [...names, 'vs11_spike_nrestored']) await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${n} WITH (FORCE)`)
    await admin.$disconnect()
    await teardown()
  }
}
main().catch((e) => { console.error(e); process.exitCode = 1 })
