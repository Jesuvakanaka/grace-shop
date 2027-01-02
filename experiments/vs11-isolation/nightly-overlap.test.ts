// ZP-979: the nightly work running twice at the same moment for one business (two copies of the job during a release, or last
// night's run still going), and running while a release changes tables. One throwaway PostgreSQL database, made-up visits.
//   npx tsx --test --test-force-exit experiments/vs11-isolation/nightly-overlap.test.ts
import { hasPooler, startPooler } from './pooler'
import assert from 'node:assert'
import { execFileSync, spawn } from 'node:child_process'
import os from 'node:os'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { after, before, beforeEach, test } from 'node:test'
import { PrismaClient } from '@prisma/client'
import { parseRollupArgs, ROLLUP_TABLES, runRollup } from '@/lib/analytics/rollup'
import { runRanking } from '@/lib/ranking/job'

const ROOT = path.resolve(__dirname, '../..'), ADMIN = process.env.VS11_ADMIN_URL ?? 'postgresql://grace:grace_ci_only@localhost:5432/postgres', DB = 'vs11_nightly_overlap'
const url = (d: string) => { const u = new URL(ADMIN); u.pathname = `/${d}`; return u.toString() }
const admin = async (sql: string) => { const db = new PrismaClient({ datasources: { db: { url: ADMIN } } }); try { await db.$executeRawUnsafe(sql) } finally { await db.$disconnect() } }
const open = () => new PrismaClient({ datasources: { db: { url: url(DB) } }, log: [] })
let a: PrismaClient
const at = (days: number) => new Date(Date.now() - days * 86_400_000), day = (d: Date) => new Date(new Date(d.getTime() + 2 * 3600_000).toISOString().slice(0, 10))
/** Everything the nightly counting writes, in a fixed order, without the moment it was written. */
async function counted(db: PrismaClient): Promise<string> {
  const out: Record<string, unknown> = {}
  for (const t of ROLLUP_TABLES) out[t] = (await db.$queryRawUnsafe<{ r: string }[]>(`SELECT (to_jsonb(x) - 'id' - 'createdAt' - 'updatedAt')::text AS r FROM "${t}" x ORDER BY 1`)).map((x) => x.r)
  return JSON.stringify(out)
}
async function seed() {
  const events: object[] = []
  for (const d of [1, 2]) for (let v = 0; v < 40; v++) {
    const visitId = randomUUID(), deviceId = randomUUID(), base = { visitId, deviceId, occurredAt: at(d), day: day(at(d)), websiteId: v % 2 ? 'style' : 'tech' }
    events.push({ ...base, eventId: randomUUID(), type: 'visit_start', page: '/', props: { deviceClass: v % 3 ? 'phone' : 'desktop', source: v % 4 ? 'direct' : 'whatsapp' } })
    events.push({ ...base, eventId: randomUUID(), type: 'piece_view', page: '/', props: { pieceId: 1 + (v % 5), dwellSeconds: 3 + (v % 7) } })
  }
  await a.analyticsEvent.createMany({ data: events as never })
}
const plan = () => parseRollupArgs([])

before(async () => {
  await admin(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`); await admin(`CREATE DATABASE ${DB}`)
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], { cwd: ROOT, env: { ...process.env, DATABASE_URL: url(DB), DIRECT_URL: url(DB) }, stdio: 'pipe' })
  a = open()
})
after(async () => { await a?.$disconnect(); await admin(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`) })
beforeEach(async () => { await a.$executeRawUnsafe(`TRUNCATE "AnalyticsEvent", ${ROLLUP_TABLES.map((t) => `"${t}"`).join(', ')} RESTART IDENTITY CASCADE`); await seed() })

/** The nightly program itself, as its own process, for the one business of this test. */
function night(more: Record<string, string> = {}): Promise<{ code: number; out: string }> {
  const env = { ...process.env, GRACE_MULTI_BUSINESS: 'true', GRACE_IMAGE_STORAGE: 'local', VYRA_DIRECTORY: JSON.stringify([{ id: 'moyo', name: 'Moyo', office: 'office.moyo.example', websites: { style: 'style.moyo.example', tech: 'tech.moyo.example' }, photos: path.join(os.tmpdir(), 'vs11-nightly-overlap-photos') }]), VYRA_DB_MOYO: url(DB), ...more }
  return new Promise((done) => { const p = spawn('npx', ['tsx', 'server/nightly.ts'], { cwd: ROOT, env }); let out = ''; p.stdout.on('data', (d) => { out += d }); p.stderr.on('data', (d) => { out += d }); p.on('close', (code) => done({ code: code ?? 1, out })) })
}

test('the nightly program, four copies at the same moment, twice over: none reports a failure, and the counts are those of one run', async () => {
  const first = await night(); assert.strictEqual(first.code, 0, first.out); const alone = await counted(a); assert.ok(alone.length > 500, 'something was counted')
  for (let round = 0; round < 2; round++) {
    const ends = await Promise.all([night(), night(), night(), night()])
    assert.deepStrictEqual(ends.map((e) => e.code), [0, 0, 0, 0], `round ${round}:\n${ends.map((e) => e.out.trim()).join('\n---\n')}`)
    assert.strictEqual(await counted(a), alone, `round ${round}: the counts are not those of one run`)
    assert.ok(ends.every((e) => /Done: 1 of 1\./.test(e.out))); assert.ok(ends.filter((e) => /"job":"analytics-rollup"/.test(e.out)).length >= 1, 'at least one did the counting')
  }
  // Afterwards a run alone works as before: the hold of the earlier copies is gone.
  const later = await night(); assert.strictEqual(later.code, 0, later.out); assert.match(later.out, /"job":"analytics-rollup"/); assert.strictEqual(await counted(a), alone)
})

test('a copy that is stopped in the middle does not keep the next night out', async () => {
  const hold = open(); let letGo!: () => void; const gate = new Promise<void>((r) => { letGo = r }); let held!: () => void; const isHeld = new Promise<void>((r) => { held = r })
  // The counting cannot finish while this is held, so the copy is stopped while it is at work.
  const lock = hold.$transaction(async (tx) => { await tx.$executeRawUnsafe('LOCK TABLE "AnalyticsDailyVisits" IN ACCESS EXCLUSIVE MODE'); held(); await gate }, { timeout: 60_000 }); await isHeld
  const env = { ...process.env, GRACE_MULTI_BUSINESS: 'true', GRACE_IMAGE_STORAGE: 'local', VYRA_DIRECTORY: JSON.stringify([{ id: 'moyo', name: 'Moyo', office: 'office.moyo.example', websites: { style: 'style.moyo.example' }, photos: path.join(os.tmpdir(), 'vs11-nightly-overlap-photos') }]), VYRA_DB_MOYO: url(DB) }
  const p = spawn('npx', ['tsx', 'server/nightly.ts'], { cwd: ROOT, env, detached: true }); await new Promise((r) => setTimeout(r, 7_000)); process.kill(-p.pid!, 'SIGKILL'); await new Promise((r) => p.on('close', r))
  letGo(); await lock; await hold.$disconnect(); await new Promise((r) => setTimeout(r, 1_000))
  const next = await night(); assert.strictEqual(next.code, 0, next.out); assert.match(next.out, /"job":"analytics-rollup"/); assert.doesNotMatch(next.out, /another run/)
})

test('the counting while new visits arrive: a run that overlaps never leaves half a day, and the run that comes last has them all', async () => {
  const more = { eventId: randomUUID(), visitId: randomUUID(), deviceId: randomUUID(), type: 'visit_start', occurredAt: at(1), day: day(at(1)), page: '/', websiteId: 'style', props: { deviceClass: 'phone', source: 'direct' } }
  const [x, y] = await Promise.all([night(), night(), a.analyticsEvent.create({ data: more as never })]); assert.deepStrictEqual([x.code, y.code], [0, 0], `${x.out}\n${y.out}`)
  const visits = async () => (await a.analyticsDailyVisits.findUnique({ where: { day: day(at(1)) } }))?.visits ?? 0
  assert.ok([40, 41].includes(await visits()), `a whole day, with or without the new visit: ${await visits()}`)
  assert.strictEqual((await night()).code, 0); assert.strictEqual(await visits(), 41)
})

test('the ordering of products by interest, six runs at the same moment: one after the other, the same result', async () => {
  await runRollup(a, plan()); const first = await runRanking(a)
  const dbs = Array.from({ length: 6 }, open), ends = await Promise.allSettled(dbs.map((db) => runRanking(db))); await Promise.all(dbs.map((db) => db.$disconnect()))
  assert.strictEqual(ends.filter((e) => e.status === 'rejected').length, 0)
  for (const e of ends) if (e.status === 'fulfilled') { assert.strictEqual(e.value.day, first.day); assert.strictEqual(e.value.ranked, first.ranked); assert.deepStrictEqual(e.value.featuredChanged, []) }
})

test('a release changes a table while the counting runs: the counting waits, then finishes with the right counts', async () => {
  await runRollup(a, plan()); const alone = await counted(a)
  await a.$executeRawUnsafe(`TRUNCATE ${ROLLUP_TABLES.map((t) => `"${t}"`).join(', ')} RESTART IDENTITY`)
  const release = open(); let letGo!: () => void; const gate = new Promise<void>((r) => { letGo = r }); let held!: () => void; const isHeld = new Promise<void>((r) => { held = r })
  // As a release does: the table is locked against everybody, a column is added, and it takes a moment.
  const migration = release.$transaction(async (tx) => { await tx.$executeRawUnsafe('LOCK TABLE "AnalyticsDailyVisits" IN ACCESS EXCLUSIVE MODE'); await tx.$executeRawUnsafe('ALTER TABLE "AnalyticsDailyVisits" ADD COLUMN "addedByARelease" INTEGER'); held(); await gate }, { timeout: 60_000 })
  await isHeld; const job = open(), run = runRollup(job, plan()); let done = false; void run.then(() => { done = true }, () => { done = true })
  await new Promise((r) => setTimeout(r, 2_500)); assert.strictEqual(done, false, 'it waits for the release'); letGo(); await migration; await release.$disconnect()
  await run; await job.$disconnect()
  await a.$executeRawUnsafe('ALTER TABLE "AnalyticsDailyVisits" DROP COLUMN "addedByARelease"'); assert.strictEqual(await counted(a), alone)
})

// Review of checkpoint 21: the turn is refused while the database can be reached. Nothing may run then.
test('the turn cannot be taken (another copy has it and the database cuts the wait short): nothing is run or written, it says so, and a later run does the work', async () => {
  const empty = await counted(a)
  let free!: () => void; const gate = new Promise<void>((r) => { free = r }); let has!: () => void; const holding = new Promise<void>((r) => { has = r })
  const other = a.$transaction(async (tx) => { await tx.$executeRaw`SELECT pg_advisory_xact_lock(979, 1)`; has(); await gate }, { timeout: 120_000, maxWait: 20_000 }); await holding
  // Every statement of a new connection is cut off after two seconds: the wait for the turn ends with a refusal.
  await admin(`ALTER DATABASE ${DB} SET statement_timeout = '2s'`)
  try {
    const r = await night()
    assert.strictEqual(await counted(a), empty, `the work ran without its turn:\n${r.out}`)
    assert.strictEqual(r.code, 1, r.out); assert.match(r.out, /moyo analytics-rollup failed, not run, the turn could not be taken/); assert.match(r.out, /moyo ranking failed, not run, the turn could not be taken/); assert.match(r.out, /moyo reviews-cleanup failed, not run, the turn could not be taken/); assert.match(r.out, /Done: 0 of 1\. FAILED: moyo\./); assert.doesNotMatch(r.out, /"job":/)
    const again = await night(); assert.strictEqual(again.code, 1, again.out); assert.strictEqual(await counted(a), empty)
  } finally { await admin(`ALTER DATABASE ${DB} RESET statement_timeout`); free(); await other }
  const later = await night(); assert.strictEqual(later.code, 0, later.out); assert.match(later.out, /"job":"analytics-rollup"/); assert.notStrictEqual(await counted(a), empty)
})

// Found by the separate fresh check of 1 Jan 2027: the turn was a transaction left open, and a database set to end idle
// transactions ended it while the steps ran; a second copy then ran beside the first.
const turnHolders = () => a.$queryRaw<{ pid: number }[]>`SELECT l.pid FROM pg_locks l JOIN pg_database d ON d.oid = l.database WHERE d.datname = current_database() AND l.locktype = 'advisory' AND l.classid = 979 AND l.granted`
const stepsWaiting = () => a.$queryRaw<{ pid: number }[]>`SELECT pid FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query ILIKE '%Analytics%' AND pid <> pg_backend_pid()`
test('the database ends idle work after 3 seconds while the counting is made to wait: the turn stays, and a second copy waits for it', async () => {
  const first0 = await night(); assert.strictEqual(first0.code, 0, first0.out); const alone = await counted(a)
  await admin(`ALTER DATABASE ${DB} SET idle_in_transaction_session_timeout = '3s'`)
  try {
    let free!: () => void; const gate = new Promise<void>((r) => { free = r }); let has!: () => void; const holding = new Promise<void>((r) => { has = r })
    const release = a.$transaction(async (tx) => { await tx.$executeRawUnsafe('SET LOCAL idle_in_transaction_session_timeout = 0'); await tx.$executeRawUnsafe('LOCK TABLE "AnalyticsDailyVisits" IN ACCESS EXCLUSIVE MODE'); has(); await gate }, { timeout: 120_000, maxWait: 20_000 }); await holding
    const first = night(); await new Promise((r) => setTimeout(r, 9_000))
    assert.strictEqual((await turnHolders()).length, 1, 'after 9 seconds the first copy no longer has the turn')
    const second = night(); await new Promise((r) => setTimeout(r, 6_000))
    assert.strictEqual((await turnHolders()).length, 1); assert.strictEqual((await stepsWaiting()).length, 1, 'two copies are in the counting at the same time')
    free(); await release
    const ends = await Promise.all([first, second]); assert.deepStrictEqual(ends.map((e) => e.code), [0, 0], ends.map((e) => e.out.trim()).join('\n---\n')); assert.strictEqual(await counted(a), alone)
  } finally { await admin(`ALTER DATABASE ${DB} RESET idle_in_transaction_session_timeout`) }
})

test('the turn\'s connection is ended in the middle: the step that runs is stopped at its next question (the turn is asked about before each), the steps after it are not run, it is reported as failed, and a later run works', async () => {
  let free!: () => void; const gate = new Promise<void>((r) => { free = r }); let has!: () => void; const holding = new Promise<void>((r) => { has = r })
  const release = a.$transaction(async (tx) => { await tx.$executeRawUnsafe('LOCK TABLE "AnalyticsDailyVisits" IN ACCESS EXCLUSIVE MODE'); has(); await gate }, { timeout: 120_000, maxWait: 20_000 }); await holding
  const run = night(); await new Promise((r) => setTimeout(r, 7_000))
  const held = await turnHolders(); assert.strictEqual(held.length, 1); await a.$executeRaw`SELECT pg_terminate_backend(${held[0].pid}::int)`
  free(); await release; const r = await run
  // (Before checkpoint 25, with the turn asked about only every few seconds, this step could run to its end.)
  assert.doesNotMatch(r.out, /"job":"analytics-rollup"/, 'the step that was running did not go on'); assert.match(r.out, /moyo analytics-rollup failed/)
  assert.strictEqual(r.code, 1, r.out); assert.match(r.out, /moyo ranking failed, not run, the turn was lost in the middle/); assert.match(r.out, /moyo reviews-cleanup failed, not run, the turn was lost in the middle/); assert.doesNotMatch(r.out, /"job":"(ranking|reviews-cleanup)"/); assert.match(r.out, /Done: 0 of 1\. FAILED: moyo\./)
  const later = await night(); assert.strictEqual(later.code, 0, later.out); assert.match(later.out, /"job":"ranking"/)
})

// Found by the second separate check of 1 Jan 2027: the turn's connection has nothing to do while a step runs, and
// something that ends quiet connections ended it.
test('quiet connections are ended after 3 seconds while the counting is made to wait 9: the turn says a word every second and stays; a second copy waits', async () => {
  const first0 = await night(); assert.strictEqual(first0.code, 0, first0.out); const alone = await counted(a)
  const u = new URL(url(DB)); u.searchParams.set('options', '-c idle_session_timeout=3000'); const quiet = { VYRA_DB_MOYO: u.toString(), VYRA_TURN_PING_SECONDS: '1' }
  let free!: () => void; const gate = new Promise<void>((r) => { free = r }); let has!: () => void; const holding = new Promise<void>((r) => { has = r })
  const release = a.$transaction(async (tx) => { await tx.$executeRawUnsafe('LOCK TABLE "AnalyticsDailyVisits" IN ACCESS EXCLUSIVE MODE'); has(); await gate }, { timeout: 120_000, maxWait: 20_000 }); await holding
  const first = night(quiet); await new Promise((r) => setTimeout(r, 9_000))
  assert.strictEqual((await turnHolders()).length, 1, 'after 9 seconds the first copy no longer has the turn')
  const second = night(quiet); await new Promise((r) => setTimeout(r, 6_000)); assert.strictEqual((await stepsWaiting()).length, 1, 'two copies are in the counting at the same time')
  free(); await release
  const ends = await Promise.all([first, second]); assert.strictEqual(ends[0].code, 0, ends[0].out); assert.match(ends[0].out, /"job":"reviews-cleanup"/); assert.strictEqual(await counted(a), alone)
  // The second copy waited for its turn with a quiet connection of its own; whether it then ran or was ended, it never ran beside the first.
  assert.ok(ends[1].code === 0 || /not run/.test(ends[1].out), ends[1].out)
})

// Checkpoint 24 (independent review of checkpoint 23).
test('the turn is lost while a step is in the middle (the turn asks every second): that step is stopped at its next question, the steps after it are not run, a later run works', async () => {
  let free!: () => void; const gate = new Promise<void>((r) => { free = r }); let has!: () => void; const holding = new Promise<void>((r) => { has = r })
  const release = a.$transaction(async (tx) => { await tx.$executeRawUnsafe('LOCK TABLE "AnalyticsDailyVisits" IN ACCESS EXCLUSIVE MODE'); has(); await gate }, { timeout: 120_000, maxWait: 20_000 }); await holding
  const run = night({ VYRA_TURN_PING_SECONDS: '1' }); await new Promise((r) => setTimeout(r, 7_000))
  const held = await turnHolders(); assert.strictEqual(held.length, 1); await a.$executeRaw`SELECT pg_terminate_backend(${held[0].pid}::int)`
  await new Promise((r) => setTimeout(r, 3_000)); free(); await release; const r = await run
  assert.strictEqual(r.code, 1, r.out); assert.doesNotMatch(r.out, /"job":"(analytics-rollup|ranking|reviews-cleanup)"/, r.out); assert.match(r.out, /moyo analytics-rollup failed/); assert.match(r.out, /moyo ranking failed, not run, the turn was lost in the middle/); assert.match(r.out, /Done: 0 of 1\. FAILED: moyo\./)
  const later = await night(); assert.strictEqual(later.code, 0, later.out); assert.match(later.out, /"job":"reviews-cleanup"/)
})

/** Other programs using the same pooler all the time, as on a busy day. */
const traffic = (address: string, clients = 6) => { const all = Array.from({ length: clients }, () => new PrismaClient({ datasources: { db: { url: address } }, log: [] })); let on = true; const loops = all.map(async (c) => { while (on) { await c.$queryRaw`SELECT 1`.catch(() => {}); await new Promise((r) => setTimeout(r, Math.random() * 15)) } }); return async () => { on = false; await Promise.all(loops); await Promise.all(all.map((c) => c.$disconnect())) } }
const turnsLeft = async () => (await a.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM pg_locks l JOIN pg_database d ON d.oid = l.database WHERE d.datname = current_database() AND l.locktype = 'advisory'`)[0].n

test('through a real pooler that hands connections on after every statement, with other programs busy on it: four copies at once never work beside each other, the counts are those of one run, and no turn is left behind', { skip: !hasPooler() && 'pgbouncer is not installed' }, async () => {
  const first = await night(); assert.strictEqual(first.code, 0, first.out); const alone = await counted(a)
  const shared = await startPooler(ADMIN, 'transaction', 6432)
  try {
    const pooled = `${shared.url(DB)}?pgbouncer=true`, stop = traffic(pooled)
    try {
      for (let round = 0; round < 2; round++) {
        let most = 0; const watch = setInterval(() => { void stepsWaiting().then((w) => { most = Math.max(most, w.length) }).catch(() => {}) }, 50)
        const runs = await Promise.all([0, 1, 2, 3].map(() => night({ VYRA_DB_MOYO: pooled }))); clearInterval(watch)
        for (const r of runs) assert.strictEqual(r.code, 0, r.out)
        assert.strictEqual(await counted(a), alone, `round ${round}`); assert.ok(most <= 1, `at most one copy was in the counting at a time (saw ${most})`)
      }
      // One copy holds the turn through the pooler while its counting is made to wait: a second copy does not begin.
      let free!: () => void; const gate = new Promise<void>((r) => { free = r }); let has!: () => void; const holding = new Promise<void>((r) => { has = r })
      const release = a.$transaction(async (tx) => { await tx.$executeRawUnsafe('LOCK TABLE "AnalyticsDailyVisits" IN ACCESS EXCLUSIVE MODE'); has(); await gate }, { timeout: 120_000, maxWait: 20_000 }); await holding
      const one = night({ VYRA_DB_MOYO: pooled }); await new Promise((r) => setTimeout(r, 7_000)); const two = night({ VYRA_DB_MOYO: pooled }); await new Promise((r) => setTimeout(r, 7_000))
      assert.strictEqual((await stepsWaiting()).length, 1, 'only the copy that has the turn is in the counting'); assert.strictEqual((await turnHolders()).length, 1)
      free(); await release; const ends = await Promise.all([one, two]); for (const r of ends) assert.strictEqual(r.code, 0, r.out)
    } finally { await stop() }
    assert.strictEqual(await turnsLeft(), 0, 'no turn stays behind on a shared connection')
    // The same address without the word that tells the database client it is a pooler: it works or it says it did not run; it never leaves a turn behind.
    const plain = await night({ VYRA_DB_MOYO: shared.url(DB) }); assert.ok(plain.code === 0 || /not run/.test(plain.out), plain.out); assert.strictEqual(await turnsLeft(), 0)
  } finally { shared.stop() }
})

test('the older nightly script (scripts/analytics-rollup.ts) takes the same turn: while the nightly program of the business has it, the script waits and runs after it; with the turn held for good it gives up and runs nothing', async () => {
  const script = (more: Record<string, string> = {}) => new Promise<{ code: number; out: string }>((done) => { const p = spawn('npx', ['tsx', 'scripts/analytics-rollup.ts'], { cwd: ROOT, env: { ...process.env, DATABASE_URL: url(DB), GRACE_IMAGE_STORAGE: 'local', ...more } }); let out = ''; p.stdout.on('data', (d) => { out += d }); p.stderr.on('data', (d) => { out += d }); p.on('close', (code) => done({ code: code ?? 1, out })) })
  const holder = open(); let letGo!: () => void; const gate = new Promise<void>((r) => { letGo = r }); let has!: () => void; const holding = new Promise<void>((r) => { has = r })
  const turn = holder.$transaction(async (tx) => { await tx.$executeRaw`SELECT pg_advisory_xact_lock(979::int, 1)`; has(); await gate }, { timeout: 120_000, maxWait: 20_000 }); await holding
  const waiting = script(); await new Promise((r) => setTimeout(r, 8_000)); assert.strictEqual((await stepsWaiting()).length, 0, 'the script has not begun its counting')
  letGo(); await turn; const ran = await waiting; assert.strictEqual(ran.code, 0, ran.out); assert.match(ran.out, /"job":"analytics-rollup"/)
  await holder.$disconnect()
  // Its turn is ended in the middle (as a database that ends quiet or slow work would): the step in the middle stops, the others are not run.
  let free!: () => void; const wait = new Promise<void>((r) => { free = r }); let locked!: () => void; const isLocked = new Promise<void>((r) => { locked = r })
  const table = a.$transaction(async (tx) => { await tx.$executeRawUnsafe('LOCK TABLE "AnalyticsDailyVisits" IN ACCESS EXCLUSIVE MODE'); locked(); await wait }, { timeout: 120_000, maxWait: 20_000 }); await isLocked
  const cut = script({ VYRA_TURN_PING_SECONDS: '1' }); await new Promise((r) => setTimeout(r, 7_000))
  const owner = await turnHolders(); assert.strictEqual(owner.length, 1); await a.$executeRaw`SELECT pg_terminate_backend(${owner[0].pid}::int)`
  await new Promise((r) => setTimeout(r, 3_000)); const beside = night(); await new Promise((r) => setTimeout(r, 6_000)); free(); await table
  const ended = await cut; assert.strictEqual(ended.code, 1, ended.out); assert.doesNotMatch(ended.out, /"job":"(analytics-rollup|ranking|reviews-cleanup)"/, ended.out); assert.match(ended.out, /the turn was lost in the middle/)
  assert.strictEqual((await beside).code, 0)
  // With the turn held for good (and the wait cut to 3 seconds by the database) it gives up and runs nothing.
  const holder2 = open(); let go2!: () => void; const gate2 = new Promise<void>((r) => { go2 = r }); let has2!: () => void; const holding2 = new Promise<void>((r) => { has2 = r })
  const turn2 = holder2.$transaction(async (tx) => { await tx.$executeRaw`SELECT pg_advisory_xact_lock(979::int, 1)`; has2(); await gate2 }, { timeout: 120_000, maxWait: 20_000 }); await holding2
  const short = new URL(url(DB)); short.searchParams.set('options', '-c statement_timeout=3000'); const gaveUp = await script({ DATABASE_URL: short.toString() })
  assert.strictEqual(gaveUp.code, 1, gaveUp.out); assert.match(gaveUp.out, /not run, the turn could not be taken/); assert.doesNotMatch(gaveUp.out, /"job":/); go2(); await turn2; await holder2.$disconnect()
})

// Checkpoint 25 (review of checkpoint 24, found by the third separate check): the turn is lost while a statement of the
// first copy is still at the database. A second copy could take the turn at once and work beside that statement.
test('a copy loses its turn while its statement is still at the database: a second copy takes the turn and waits until that statement has ended before it asks the database for anything of its own', async () => {
  let free!: () => void; const gate = new Promise<void>((r) => { free = r }); let has!: () => void; const holding = new Promise<void>((r) => { has = r })
  const release = a.$transaction(async (tx) => { await tx.$executeRawUnsafe('LOCK TABLE "AnalyticsDailyVisits" IN ACCESS EXCLUSIVE MODE'); has(); await gate }, { timeout: 120_000, maxWait: 20_000 }); await holding
  // How many statements wait for that table: each is one copy's work.
  const waiting = async () => (await a.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM pg_locks l JOIN pg_database d ON d.oid = l.database WHERE d.datname = current_database() AND l.locktype = 'relation' AND NOT l.granted`)[0].n
  const first = night({ VYRA_TURN_PING_SECONDS: '1' }); await new Promise((r) => setTimeout(r, 7_000))
  assert.strictEqual(await waiting(), 1, 'the first copy\'s statement waits for the table')
  const held = await turnHolders(); assert.strictEqual(held.length, 1); await a.$executeRaw`SELECT pg_terminate_backend(${held[0].pid}::int)`
  const second = night({ VYRA_TURN_PING_SECONDS: '1' }); await new Promise((r) => setTimeout(r, 8_000))
  assert.strictEqual((await turnHolders()).length, 1, 'the second copy has the turn')
  assert.strictEqual(await waiting(), 1, 'and only the first copy\'s statement is at the table: the second has not begun')
  free(); await release; const [r1, r2] = await Promise.all([first, second])
  assert.strictEqual(r1.code, 1, r1.out); assert.match(r1.out, /moyo ranking failed, not run, the turn was lost in the middle/)
  assert.strictEqual(r2.code, 0, r2.out); assert.match(r2.out, /"job":"analytics-rollup"/); assert.match(r2.out, /"job":"reviews-cleanup"/)
})

test('a connection of an earlier copy is left in the middle of a transaction: the next run waits half its time, runs nothing, and says why', async () => {
  const stale = new PrismaClient({ datasources: { db: { url: (() => { const u = new URL(url(DB)); u.searchParams.set('application_name', 'vyra-turn-work'); return u.toString() })() } }, log: [] })
  let free!: () => void; const gate = new Promise<void>((r) => { free = r }); let has!: () => void; const holding = new Promise<void>((r) => { has = r })
  const open = stale.$transaction(async (tx) => { await tx.$queryRaw`SELECT 1`; has(); await gate }, { timeout: 60_000, maxWait: 20_000 }); await holding
  try {
    const r = await night({ VYRA_NIGHTLY_SECONDS: '8' }); assert.strictEqual(r.code, 1, r.out)
    assert.match(r.out, /moyo analytics-rollup failed, not run, work of an earlier copy is still at the database/); assert.doesNotMatch(r.out, /"job":/)
  } finally { free(); await open; await stale.$disconnect() }
  const later = await night(); assert.strictEqual(later.code, 0, later.out)
})
