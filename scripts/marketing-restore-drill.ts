// ZP-1120 (MM-15-AC6): backup and restore drill for the marketing data. Local databases only.
//
//   npm run marketing:restore-drill
//
// What it does, on the Postgres server that DATABASE_URL points at (which must be localhost):
//  1. makes two throwaway databases, grace_drill_src_<time> and grace_drill_restore_<time>
//  2. builds the source with `prisma migrate deploy` (the same migrations production runs)
//  3. adds a small made-up fixture: an approved post, its audit rows, a sale and the sale's attribution
//  4. backs the source up with `pg_dump -Fc` (the format a Cloud SQL export or a nightly dump uses)
//  5. restores the backup into the second database with `pg_restore`
//  6. compares every table's row count and a checksum of its rows, the migration history, and the
//     revision triggers (a restore that misses them would let stale edits overwrite newer ones)
//  7. drops both databases, whatever happened, and prints how long each step took
//
// It never touches the database DATABASE_URL names, only the two it creates. No customer data is used.
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { PrismaClient } from '@prisma/client'
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { assertDestructiveDbAllowed, loadDotEnv } = require('./lib/db-safety.js') as {
  assertDestructiveDbAllowed: (op: string, env?: Record<string, string | undefined>) => void
  loadDotEnv: () => void
}

export interface DrillResult {
  ok: boolean
  tables: number
  rows: number
  mismatches: string[]
  timingsMs: Record<string, number>
}

/** The URL of another database on the same server. */
export function databaseUrl(base: string, name: string): string {
  const u = new URL(base)
  u.pathname = `/${name}`
  u.searchParams.delete('schema')
  return u.toString()
}

/** Throwaway database names: only these may be dropped by the drill. */
export const DRILL_NAME = /^grace_drill_(src|restore)_\d{8,}$/

function psql(adminUrl: string, sql: string) {
  execFileSync('psql', [adminUrl, '-v', 'ON_ERROR_STOP=1', '-q', '-c', sql], { stdio: ['ignore', 'pipe', 'pipe'] })
}

/**
 * Errors pg_restore may report that change nothing in the data: a pg_dump newer than the server writes settings the
 * server does not know (pg_dump 17 adds `SET transaction_timeout`, which a Postgres 16 server refuses).
 */
export const HARMLESS_RESTORE_ERROR = /unrecognized configuration parameter "transaction_timeout"/

/** The error lines pg_restore printed that are not harmless. Exported for tests. */
export function restoreErrors(stderr: string): string[] {
  return stderr.split('\n').filter((l) => /\berror\b/i.test(l) && !/^pg_restore: warning: errors ignored on restore/.test(l))
    .filter((l) => !HARMLESS_RESTORE_ERROR.test(l))
}

/** pg_restore into `url`. Fails on any error except the harmless ones; the table comparison then checks the data. */
function restore(url: string, dump: string) {
  const r = spawnSync('pg_restore', ['--no-owner', '--no-acl', '-d', url, dump], { encoding: 'utf8' })
  if (r.error) throw r.error
  const bad = restoreErrors(r.stderr ?? '')
  if (bad.length > 0) throw new Error(`pg_restore failed: ${bad.slice(0, 5).join(' | ')}`)
}

async function seed(db: PrismaClient) {
  const content = await db.marketingContent.create({ data: { title: 'Drill pinafore', createdBy: 'drill' } })
  const post = await db.marketingPost.create({ data: { contentId: content.id, channelKind: 'FACEBOOK_PAGE', text: 'Drill: our denim pinafore is in.', trackingTag: `drill-${Date.now()}`, status: 'APPROVED', createdBy: 'drill', approvedBy: 'drill', approvedAt: new Date() } })
  await db.marketingPost.update({ where: { id: post.id }, data: { text: 'Drill: our denim pinafore is in. Two front pockets.' } })
  for (const action of ['post.update', 'post.approve']) {
    await db.marketingAuditLog.create({ data: { actor: 'drill', action, entity: 'post', entityId: post.id, detail: { changes: { text: { from: 'a', to: 'b' } } }, revisionBefore: 1, revisionAfter: 2, reason: 'drill' } })
  }
  const sale = await db.sale.create({ data: { saleDate: new Date(), paymentType: 'CASH', totalAmount: 30, cashAmount: 30, externalRef: `drill-${Date.now()}`, createdBy: 'drill' } })
  await db.marketingSaleAttribution.create({ data: { saleId: sale.id, source: 'TRACKED_LINK', postId: post.id, channelKind: 'FACEBOOK_PAGE', evidence: 'drill tag', createdBy: 'drill', updatedBy: 'drill' } })
}

interface Snapshot { tables: Map<string, { rows: number; sum: string }>; migrations: string; triggers: number }

async function snapshot(db: PrismaClient): Promise<Snapshot> {
  const names = await db.$queryRawUnsafe<{ t: string }[]>(`SELECT tablename AS t FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename`)
  const tables = new Map<string, { rows: number; sum: string }>()
  for (const { t } of names) {
    const q = `SELECT count(*)::int AS rows, coalesce(md5(string_agg(x::text, '|' ORDER BY x::text)), '') AS sum FROM "${t.replace(/"/g, '""')}" x`
    const [r] = await db.$queryRawUnsafe<{ rows: number; sum: string }[]>(q)
    tables.set(t, r)
  }
  const [m] = await db.$queryRawUnsafe<{ s: string }[]>(`SELECT string_agg(migration_name, ',' ORDER BY migration_name) AS s FROM _prisma_migrations WHERE finished_at IS NOT NULL`)
  const [tr] = await db.$queryRawUnsafe<{ n: number }[]>(`SELECT count(*)::int AS n FROM pg_trigger WHERE tgname = 'marketing_revision'`)
  return { tables, migrations: m.s ?? '', triggers: tr.n }
}

export function compare(a: Snapshot, b: Snapshot): string[] {
  const out: string[] = []
  for (const [t, x] of a.tables) {
    const y = b.tables.get(t)
    if (!y) out.push(`${t}: missing after restore`)
    else if (x.rows !== y.rows) out.push(`${t}: ${x.rows} rows before, ${y.rows} after`)
    else if (x.sum !== y.sum) out.push(`${t}: same count, different contents`)
  }
  for (const t of b.tables.keys()) if (!a.tables.has(t)) out.push(`${t}: only in the restored copy`)
  if (a.migrations !== b.migrations) out.push('migration history differs')
  if (a.triggers !== b.triggers) out.push(`revision triggers: ${a.triggers} before, ${b.triggers} after`)
  if (a.triggers !== 6) out.push(`revision triggers: expected 6 on the source, found ${a.triggers}`)
  return out
}

export async function runDrill(env: Record<string, string | undefined> = process.env, log: (s: string) => void = console.log): Promise<DrillResult> {
  assertDestructiveDbAllowed('the marketing restore drill', env)
  const base = env.DATABASE_URL!
  const stamp = new Date().toISOString().replace(/\D/g, '').slice(0, 14)
  const src = `grace_drill_src_${stamp}`
  const dst = `grace_drill_restore_${stamp}`
  const admin = databaseUrl(base, 'postgres')
  const srcUrl = databaseUrl(base, src)
  const dstUrl = databaseUrl(base, dst)
  const dump = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'grace-drill-')), 'marketing.dump')
  const timingsMs: Record<string, number> = {}
  const step = async <T>(name: string, fn: () => T | Promise<T>): Promise<T> => {
    const t0 = Date.now()
    const r = await fn()
    timingsMs[name] = Date.now() - t0
    log(`  ${name}: ${timingsMs[name]} ms`)
    return r
  }
  const clients: PrismaClient[] = []
  const client = (url: string) => { const c = new PrismaClient({ datasources: { db: { url } } }); clients.push(c); return c }
  try {
    log(`Drill databases: ${src}, ${dst}`)
    await step('create databases', () => { psql(admin, `CREATE DATABASE "${src}"`); psql(admin, `CREATE DATABASE "${dst}"`) })
    await step('migrate deploy', () => execFileSync('npx', ['prisma', 'migrate', 'deploy'], { env: { ...env, DATABASE_URL: srcUrl, DIRECT_URL: srcUrl } as unknown as NodeJS.ProcessEnv, stdio: ['ignore', 'pipe', 'pipe'] }))
    const s = client(srcUrl)
    await step('seed fixture', () => seed(s))
    const before = await snapshot(s)
    await step('backup (pg_dump -Fc)', () => execFileSync('pg_dump', ['-Fc', '--no-owner', '--no-acl', '-f', dump, srcUrl], { stdio: ['ignore', 'pipe', 'pipe'] }))
    log(`  backup size: ${fs.statSync(dump).size} bytes`)
    await step('restore (pg_restore)', () => restore(dstUrl, dump))
    const after = await step('compare', () => snapshot(client(dstUrl)))
    const mismatches = compare(before, after)
    const rows = [...before.tables.values()].reduce((n, t) => n + t.rows, 0)
    return { ok: mismatches.length === 0, tables: before.tables.size, rows, mismatches, timingsMs }
  } finally {
    await Promise.all(clients.map((c) => c.$disconnect()))
    for (const name of [src, dst]) {
      if (!DRILL_NAME.test(name)) continue
      try { psql(admin, `DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`) } catch (e) { log(`  could not drop ${name}: ${(e as Error).message}`) }
    }
    fs.rmSync(path.dirname(dump), { recursive: true, force: true })
  }
}

if (require.main === module) {
  loadDotEnv()
  runDrill().then((r) => {
    console.log(r.ok ? `Restore drill passed: ${r.tables} tables, ${r.rows} rows, all identical after restore.` : `Restore drill FAILED:\n- ${r.mismatches.join('\n- ')}`)
    process.exit(r.ok ? 0 : 1)
  }, (e) => { console.error(`Restore drill could not run: ${(e as Error).message}`); process.exit(1) })
}
