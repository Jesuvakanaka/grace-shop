// ZP-1558: for the person who runs Vyra: saves one business (its whole database and its photos and videos) in a folder, and
// brings it back. It never reaches another business: it uses only that business's own login and photo storage.
//   npx tsx server/backup.ts save <business id> <new folder>
//   npx tsx server/backup.ts check <folder>
//   npx tsx server/backup.ts restore <business id> <folder> [--replace] [--other-server] [--without-missing-photos]
// restore stops, before it changes anything, when the saved database names a photo or video that is neither in the backup nor
// in the shop's photo storage. --other-server also stops unless the backup was saved from another database than the one it goes into.
// The steps to follow, and what to look at afterwards: docs/deployment/vyra-backup.md. Needs psql and pg_dump of the same
// version as the database. The folder holds customer details: keep it as private as the shop itself.
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { copyFile, mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { Prisma, PrismaClient } from '@prisma/client'
import { isValidImageKey } from '../src/lib/storage/keys'
import { isValidPosterKey, isValidVideoKey } from '../src/lib/storage/video-keys'
import { readDirectory, type DirectoryEntry } from './directory'

interface Backup {
  kind: 'vyra-backup-1'
  business: string
  savedAt: string
  /** The last database update it has; server/migrate.ts adds later ones after a restore. */
  update: string
  /** SHA-256 of database.sql. */
  database: string
  /** Table name to "rows:hash of all rows"; sequence name to its position. All read at the same moment as database.sql. */
  tables: Record<string, string>
  sequences: Record<string, string>
  /** Photo or video key to the SHA-256 of its bytes. */
  photos: Record<string, string>
  /** Where it was saved from: the database's server and name, never its login. Backups made before 31 December 2026 have none. */
  from?: string
  /** Keys (folder and name) the saved database names that the photo storage did not have at that moment. Backups of 31 December 2026 have names without folders. */
  missing?: string[]
}
class Stop extends Error {} // a reason that is safe to print
/** A database's server and name, without its login. */
const place = (b: DirectoryEntry) => { const u = new URL(b.databaseUrl); return `${u.searchParams.get('host') ?? u.host}${u.pathname}` }

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex')
const isKey = (k: string) => isValidImageKey(k) || isValidVideoKey(k) || isValidPosterKey(k)
const NAME = /^[A-Za-z_][A-Za-z0-9_]{0,62}$/, HASH = /^[a-f0-9]{64}$/, ROWS = /^\d+:[a-f0-9]{32}$/
const rowsHash = (table: string) => `SELECT count(*) || ':' || md5(coalesce(string_agg(h, '' ORDER BY h), '')) FROM (SELECT md5(x::text) AS h FROM public."${table}" x) r`
const position = (sequence: string) => `SELECT last_value || ':' || is_called FROM public."${sequence}"`
/** x::text depends on these, so they are the same when saving and when comparing. */
const PLAIN = `SET LOCAL TimeZone = 'UTC'; SET LOCAL DateStyle = 'ISO, YMD'; SET LOCAL IntervalStyle = 'postgres'; SET LOCAL extra_float_digits = 1; SET LOCAL bytea_output = 'hex'`

async function fileSha(file: string): Promise<string> {
  const h = createHash('sha256')
  for await (const part of createReadStream(file)) h.update(part as Buffer)
  return h.digest('hex')
}

/** Runs a Postgres program. The login goes in the environment, never on the command line, where other programs can read it. */
async function postgres(program: 'pg_dump' | 'psql', b: DirectoryEntry, args: string[]): Promise<string> {
  const u = new URL(b.databaseUrl), q = u.searchParams, ssl = q.get('sslmode')
  const env = { ...process.env, PGHOST: q.get('host') ?? u.hostname, PGPORT: u.port || '5432', PGUSER: decodeURIComponent(u.username), PGPASSWORD: decodeURIComponent(u.password), PGDATABASE: decodeURIComponent(u.pathname.slice(1)), PGCONNECT_TIMEOUT: '15', ...(ssl ? { PGSSLMODE: ssl } : {}) }
  return new Promise((resolve, reject) => {
    const p = spawn(program, args, { env, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = '', err = ''
    p.stdout.on('data', (d) => { out += d }); p.stderr.on('data', (d) => { err += d })
    p.on('error', () => reject(new Stop(`${program} is not installed on this machine.`)))
    // Only the ERROR line: the lines after it can quote a customer's row.
    p.on('close', (code) => (code === 0 ? resolve(out) : reject(new Stop(`${program} stopped: ${err.split('\n').find((l) => /error|fatal/i.test(l))?.slice(0, 300) ?? `code ${code}`}`))))
  })
}
async function sameVersion(db: PrismaClient, b: DirectoryEntry): Promise<void> {
  const [{ v }] = await db.$queryRaw<{ v: number }[]>`SELECT current_setting('server_version_num')::int / 10000 AS v`
  for (const program of ['pg_dump', 'psql'] as const) {
    const mine = Number(/(\d+)/.exec(await postgres(program, b, ['--version']))?.[1])
    if (mine !== v) throw new Stop(`${program} here is version ${mine} and the database is version ${v}. Use the same version.`)
  }
}

/** The business's photo storage: every finished photo and video. Pieces of a video still being sent are left out. */
async function photoStore(b: DirectoryEntry) {
  const kind = (process.env.GRACE_IMAGE_STORAGE ?? '').trim().toLowerCase()
  if (kind === 'local') {
    const at = (key: string) => path.join(path.resolve(b.photos), ...key.split('/'))
    return {
      async list() {
        const found = await readdir(path.resolve(b.photos), { recursive: true, withFileTypes: true }).catch((e: NodeJS.ErrnoException) => { if (e.code === 'ENOENT') return []; throw e })
        return found.filter((f) => f.isFile()).map((f) => path.relative(path.resolve(b.photos), path.join(f.parentPath, f.name)).split(path.sep).join('/')).filter(isKey).sort()
      },
      read: (key: string) => readFile(at(key)),
      async write(key: string, bytes: Buffer) {
        await mkdir(path.dirname(at(key)), { recursive: true })
        await writeFile(`${at(key)}.back.tmp`, bytes); await rename(`${at(key)}.back.tmp`, at(key))
      },
    }
  }
  if (kind !== 'gcs') throw new Stop('GRACE_IMAGE_STORAGE must be gcs or local.')
  const { Storage } = await import('@google-cloud/storage'), bucket = new Storage().bucket(b.photos)
  return {
    list: async () => (await bucket.getFiles())[0].map((f) => f.name).filter(isKey).sort(),
    read: async (key: string) => (await bucket.file(key).download())[0],
    write: (key: string, bytes: Buffer) => bucket.file(key).save(bytes, { contentType: key.endsWith('.mp4') ? 'video/mp4' : 'image/webp', resumable: false, metadata: { cacheControl: 'private, max-age=86400' } }),
  }
}

async function save(b: DirectoryEntry, folder: string): Promise<void> {
  const db = new PrismaClient({ datasources: { db: { url: b.databaseUrl } }, log: [] })
  try {
    await sameVersion(db, b)
    if (!(await tablesIn(db))) throw new Stop(`${b.id}: its database is empty, so there is nothing to save.`)
    const store = await photoStore(b)
    await mkdir(path.dirname(folder), { recursive: true })
    await mkdir(folder, { mode: 0o700 }).catch(() => { throw new Stop('The folder exists already, or cannot be made. Name a new one.') })
    const sql = path.join(folder, 'database.sql')
    // One moment for everything: pg_dump reads the same snapshot as the counts, while the shop stays open.
    const read = await db.$transaction(async (tx) => {
      for (const s of PLAIN.split('; ')) await tx.$executeRawUnsafe(s)
      const [{ snapshot }] = await tx.$queryRaw<{ snapshot: string }[]>`SELECT pg_export_snapshot() AS snapshot`
      await postgres('pg_dump', b, ['--schema=public', '--no-owner', '--no-privileges', `--snapshot=${snapshot}`, '-f', sql])
      const names = async (kind: string) => (await tx.$queryRaw<{ n: string }[]>`SELECT relname::text AS n FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind::text = ${kind} ORDER BY 1`).map((r) => r.n)
      const all = async (list: string[], query: (n: string) => string) => { const out: Record<string, string> = {}; for (const n of list) out[n] = Object.values((await tx.$queryRawUnsafe<Record<string, string>[]>(query(n)))[0])[0]; return out }
      const [last] = await tx.$queryRaw<{ name: string }[]>`SELECT migration_name AS name FROM public._prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name DESC LIMIT 1`
      return { tables: await all(await names('r'), rowsHash), sequences: await all(await names('S'), position), update: last?.name ?? '' }
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, maxWait: 15_000, timeout: 30 * 60_000 })
    const photos: Record<string, string> = {}
    for (const key of await store.list()) {
      const bytes = await store.read(key), to = path.join(folder, 'photos', ...key.split('/'))
      await mkdir(path.dirname(to), { recursive: true }); await writeFile(to, bytes); photos[key] = sha(bytes)
    }
    const missing = (await named(sql)).filter((key) => !Object.hasOwn(photos, key))
    const backup: Backup = { kind: 'vyra-backup-1', business: b.id, savedAt: new Date().toISOString(), ...read, database: await fileSha(sql), photos, from: place(b), missing }
    await writeFile(path.join(folder, 'backup.json'), JSON.stringify(backup, null, 1)) // last: without it the folder is not a backup
    await open(folder)
    console.log(`${b.id}: saved from ${backup.from}. ${describe(backup)}`)
    if (missing.length) console.log(`LOOK AT THIS: the database names ${missing.length} photo or video file(s) that the photo storage does not have. Bringing this backup back is refused until they are in the photo storage again.`)
  } finally { await db.$disconnect() }
}
const describe = (x: Backup) => `${Object.keys(x.tables).length} tables, ${Object.values(x.tables).reduce((n, t) => n + Number(t.split(':')[0]), 0)} rows, ${Object.keys(x.photos).length} photos and videos, saved at ${x.savedAt}.`

/** The storage key (folder and name) for each way the saved database can name a photo or video: the key itself, or the address
 *  the shop's pages use. /api/images/<name> is products/<name>; /api/videos/<name> and /api/videos/public/<name> are videos/<name>. */
const REFERENCE = /(products\/|videos\/|\/api\/images\/|\/api\/videos\/(?:public\/)?)([a-f0-9]{32}\.(?:webp|mp4))(?![A-Za-z0-9])/g
const FOLDER: Record<string, string> = { 'products/': 'products/', 'videos/': 'videos/', '/api/images/': 'products/', '/api/videos/': 'videos/', '/api/videos/public/': 'videos/' }
function keysIn(line: string): string[] {
  return [...line.matchAll(REFERENCE)].map(([, how, name]) => `${FOLDER[how]}${name}`).filter(isKey)
}
/** Every photo and video the saved database names, as its full storage key. The same name in another folder is another file.
 *  The Analytics tables are left out: what is in them was sent by visitors' browsers and is history, not something a page shows.
 *  A name with no folder or address in front of it (only those tables have such) is not a reference either. */
async function named(sql: string): Promise<string[]> {
  const keys = new Set<string>()
  let visitors = false
  for await (const line of createInterface({ input: createReadStream(sql), crlfDelay: Infinity })) {
    const table = /^COPY public\."?([A-Za-z0-9_]+)"? \(/.exec(line)
    if (table) { visitors = table[1].startsWith('Analytics'); continue }
    if (line === '\\.') { visitors = false; continue }
    if (!visitors) for (const key of keysIn(line)) keys.add(key)
  }
  return [...keys].sort()
}

/** Reads a backup and proves that every file in it is whole. */
async function open(folder: string): Promise<Backup> {
  let x: Backup
  try { x = JSON.parse(await readFile(path.join(folder, 'backup.json'), 'utf8')) as Backup } catch { throw new Stop('This folder is not a finished backup: backup.json is missing or damaged.') }
  const fits = (o: unknown, value: RegExp, key: (k: string) => boolean) => !!o && typeof o === 'object' && Object.entries(o).every(([k, v]) => key(k) && typeof v === 'string' && value.test(v))
  if (x.kind !== 'vyra-backup-1' || !HASH.test(x.database) || !fits(x.tables, ROWS, (k) => NAME.test(k)) || !Object.keys(x.tables).length || !fits(x.sequences, /^\d+:(true|false)$/, (k) => NAME.test(k)) || !fits(x.photos, HASH, isKey) || (x.from !== undefined && typeof x.from !== 'string') || (x.missing !== undefined && !(Array.isArray(x.missing) && x.missing.every((m) => typeof m === 'string' && (isKey(m) || /^[a-f0-9]{32}\.(webp|mp4)$/.test(m)))))) throw new Stop('backup.json is not of the expected kind.')
  if (await fileSha(path.join(folder, 'database.sql')).catch(() => '') !== x.database) throw new Stop('The backup is damaged: database.sql is not what was saved.')
  for (const [key, was] of Object.entries(x.photos)) if (await fileSha(path.join(folder, 'photos', ...key.split('/'))).catch(() => '') !== was) throw new Stop(`The backup is damaged: ${key} is not what was saved.`)
  return x
}
const tablesIn = async (db: PrismaClient) => (await db.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM pg_class c JOIN pg_namespace s ON s.oid = c.relnamespace WHERE s.nspname = 'public'`)[0].n

async function restore(b: DirectoryEntry, folder: string, replace: boolean, otherServer: boolean, withoutMissing: boolean): Promise<void> {
  const x = await open(folder)
  if (x.business !== b.id) throw new Stop(`This is a backup of ${x.business}, not of ${b.id}. Nothing was changed.`)
  if (otherServer && !x.from) throw new Stop('This backup does not say where it was saved from, so it cannot be shown to come from another server. Nothing was changed.')
  if (otherServer && x.from === place(b)) throw new Stop(`This backup was saved from the database it would go into (${x.from}), not from another server. Nothing was changed.`)
  const db = new PrismaClient({ datasources: { db: { url: b.databaseUrl } }, log: [] }), work = await mkdtemp(path.join(os.tmpdir(), 'vyra-restore-'))
  try {
    await sameVersion(db, b)
    const full = await tablesIn(db) > 0
    if (full && !replace) throw new Stop(`${b.id}: its database is not empty. Nothing was changed. With --replace, what is there now is put aside, not deleted.`)
    // Photos first, so the shop never shows a product without its photo. A photo made after the backup stays.
    const store = await photoStore(b), there = new Set(await store.list())
    // Before anything is written: every photo the saved database names must be in the backup or already in the shop's storage.
    // Else the shop would come back showing products whose photos are gone.
    const gone = (await named(path.join(folder, 'database.sql'))).filter((key) => !Object.hasOwn(x.photos, key) && !there.has(key))
    if (gone.length && !withoutMissing) throw new Stop(`${b.id}: NOT brought back. Nothing was changed. The saved database names ${gone.length} photo or video file(s) that are neither in this backup nor in the photo storage: ${gone.slice(0, 5).join(', ')}${gone.length > 5 ? ', …' : ''}. Bring them back into the photo storage and save again, or, if they are lost for good, say so with --without-missing-photos.`)
    if (gone.length) console.log(`LOOK AT THIS: brought back without ${gone.length} photo or video file(s) that the saved database names: ${gone.join(', ')}`)
    let back = 0
    for (const [key, was] of Object.entries(x.photos)) {
      if (there.has(key) && sha(await store.read(key)) === was) continue
      await store.write(key, await readFile(path.join(folder, 'photos', ...key.split('/')))); back++
      if (sha(await store.read(key)) !== was) throw new Stop(`${key} did not arrive whole. The database was not changed.`)
    }
    // All in one transaction: put the present data aside, load the backup, compare every table. Any difference undoes it all.
    const aside = `before_restore_${new Date().toISOString().replace(/\D/g, '').slice(0, 14)}`
    const start = path.join(work, 'start.sql'), compare = path.join(work, 'compare.sql'), sql = path.join(work, 'database.sql')
    await writeFile(start, `${full ? `ALTER SCHEMA public RENAME TO ${aside}` : 'DROP SCHEMA IF EXISTS public'};\n`) // database.sql makes the new one
    await copyFile(path.join(folder, 'database.sql'), sql)
    if (await fileSha(sql) !== x.database) throw new Stop('The backup changed while it was read. The database was not changed.')
    const same = (name: string, query: string, was: string) => `IF (${query}) IS DISTINCT FROM '${was}' THEN RAISE EXCEPTION '% is not what was saved', '${name}'; END IF;\n`
    const checks = [...Object.entries(x.tables).map(([t, was]) => same(t, rowsHash(t), was)), ...Object.entries(x.sequences).map(([s, was]) => same(s, position(s), was)),
      same('the number of tables', `SELECT count(*)::text FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r'`, String(Object.keys(x.tables).length))]
    await writeFile(compare, `ALTER SCHEMA public OWNER TO pg_database_owner;\n${PLAIN};\nDO $vyra$ BEGIN\n${checks.join('')}END $vyra$;\n`)
    await postgres('psql', b, ['-X', '-q', '-o', '/dev/null', '-v', 'ON_ERROR_STOP=1', '--single-transaction', '-f', start, '-f', sql, '-f', compare]).catch((e: Error) => { throw new Stop(`${b.id}: NOT brought back, and its database is as it was. ${e.message}`) })
    console.log(`${b.id}: brought back and compared. ${describe(x)} ${back} photo(s) were missing or damaged and are back.`)
    if (full) console.log(`What was there before is kept in the same database, under the name ${aside}.`)
    console.log('Now run server/migrate.ts, then start the server again so that it forgets the pages it remembers.')
  } finally { await db.$disconnect(); await rm(work, { recursive: true, force: true }) }
}

async function main() {
  const FLAGS = ['--replace', '--other-server', '--without-missing-photos']
  const [what, ...rest] = process.argv.slice(2), flag = (f: string) => rest.includes(f), replace = flag('--replace'), anyFlag = FLAGS.some(flag), [first, second, more] = rest.filter((a) => !FLAGS.includes(a))
  if (what === 'check' && first && !second && !anyFlag) { const x = await open(first); console.log(`Whole. A backup of ${x.business}. ${describe(x)}`); return }
  if (!['save', 'restore'].includes(what) || !first || !second || more || (what === 'save' && anyFlag) || rest.some((a) => a.startsWith('--') && !FLAGS.includes(a))) throw new Stop('Use: save <business id> <new folder>, check <folder>, or restore <business id> <folder> [--replace] [--other-server] [--without-missing-photos]')
  const b = readDirectory(process.env).find((e) => e.id === first)
  if (!b) throw new Stop(`There is no business "${first}".`)
  await (what === 'save' ? save(b, path.resolve(second)) : restore(b, path.resolve(second), replace, flag('--other-server'), flag('--without-missing-photos')))
}
main().catch((e: unknown) => {
  // A failed statement can carry the login or a customer's row in its text: say only what kind of failure it was.
  const code = (e as { code?: string })?.code
  const known = e instanceof Error && !e.name.startsWith('PrismaClient') && (e instanceof Stop || !code)
  console.error(known ? (e as Error).message : `It failed (${code ?? 'no code'}).`)
  process.exit(1)
})
