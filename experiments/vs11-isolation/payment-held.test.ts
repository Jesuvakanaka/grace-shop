// ZP-1676 / ZP-992 / ZP-1556, Michael's two decisions of 1 Jan 2027 and the review of checkpoint 21:
//  1. the same payment number at two businesses into DIFFERENT accounts is HELD until a person at Vyra has written down two
//     different receipts; another NAME for the same destination is the same account, and that is refused whatever is written;
//  2. a number written down by hand blocks the number at every other business, until the same written review.
// Real operator commands as their own processes, four throwaway PostgreSQL databases, made-up data, no provider.
//   npx tsx --test --test-force-exit experiments/vs11-isolation/payment-held.test.ts
import { hasPooler, startPooler } from './pooler'
import assert from 'node:assert'
import { execFileSync, spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, before, beforeEach, test } from 'node:test'
import { PrismaClient } from '@prisma/client'
import { periodEnd } from '@/lib/plans/bill'
import { makeBill, readBills, type Want } from '@/lib/plans/bills'
import { planDay, readPlans } from '@/lib/plans/service'
import { readBalance } from '@/lib/studio/credits'

const ROOT = path.resolve(__dirname, '../..'), ADMIN = process.env.VS11_ADMIN_URL ?? 'postgresql://grace:grace_ci_only@localhost:5432/postgres'
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const IDS = ['moyo', 'kuda', 'zuva', 'nora'] as const
type Id = (typeof IDS)[number]
const name = (id: Id) => `vs11_held_${id}`
const seller = { name: 'Vyra (made up)', address: '1 Example Road, Harare' }
const eco = { id: 'ecocash', name: 'EcoCash', to: '077 000 0000', holder: 'Vyra Example' }, bank = { id: 'bank', name: 'Bank', to: '000111', holder: 'Vyra Example' }
/** The same bank account under a new name, typed a little differently. */
const bankNew = { id: 'bank-new', name: 'Bank (new name)', to: '000 111', holder: 'VYRA EXAMPLE' }
const OLD = JSON.stringify({ seller, accounts: [eco, bank], test: true }), NEW = JSON.stringify({ seller, accounts: [eco, bankNew], test: true })
process.env.VYRA_BILLING = OLD
const url = (d: string) => { const u = new URL(ADMIN); u.pathname = `/${d}`; return u.toString() }
const admin = async (sql: string) => { const db = new PrismaClient({ datasources: { db: { url: ADMIN } } }); try { await db.$executeRawUnsafe(sql) } finally { await db.$disconnect() } }
const hosts = (id: Id) => ({ s: `s.${id}.example`, t: `t.${id}.example` })
const DIRECTORY = JSON.stringify(IDS.map((id) => ({ id, name: id[0].toUpperCase() + id.slice(1), office: `office.${id}.example`, websites: hosts(id), photos: `p-${id}` })))
const ENV = (billing: string | null, more: Record<string, string> = {}) => { const e: NodeJS.ProcessEnv = { ...process.env, VYRA_DIRECTORY: DIRECTORY, GRACE_IMAGE_STORAGE: 'local' }; for (const id of IDS) e[`VYRA_DB_${id.toUpperCase()}`] = url(name(id)); Object.assign(e, more); if (billing) e.VYRA_BILLING = billing; else delete e.VYRA_BILLING; return e }
const db = {} as Record<Id, PrismaClient>
const S = 'website:s', T = 'website:t', today = planDay(), month = periodEnd(today, 1)
const one = (service: string): Want => ({ kind: 'period', months: 1, websites: [{ service, tier: 'essential' }] })
/** A bill printed while `billing` was Vyra's set-up. */
const bill = async (id: Id, billing = OLD, want: Want = one(S)) => { process.env.VYRA_BILLING = billing; try { return await makeBill(db[id], { id, name: id, hosts: hosts(id) }, want, 'owner') } finally { process.env.VYRA_BILLING = OLD } }
const cents = async (id: Id, number: string) => ((await readBills(db[id])).find((x) => x.number === number)!.cents / 100).toFixed(2)
type End = { code: number; out: string }
function run(program: 'bills' | 'plans' | 'studio-credits', args: string[], billing: string | null = NEW, more: Record<string, string> = {}): Promise<End> {
  return new Promise((done) => {
    const p = spawn('npx', ['tsx', `server/${program}.ts`, ...args], { cwd: ROOT, env: ENV(billing, more) }); let out = ''
    p.stdout.on('data', (d) => { out += d }); p.stderr.on('data', (d) => { out += d }); p.on('close', (code) => done({ code: code ?? 1, out }))
  })
}
const paid = async (id: Id, number: string, reference: string, account: string, more: Record<string, string> = {}) => run('bills', [id, 'paid', number, await cents(id, number), 'USD', account, today, reference, 'desk'], NEW, more)
const distinct = (id: Id, reference: string, other: Id, mine = 'EcoCash message of 1 Jan, $15.00, from 0771 111 111', theirs = 'Bank statement line of 1 Jan, $15.00, from M. Example') => run('bills', [id, 'distinct', reference, other, mine, theirs, 'second person'])
const byHandSite = (id: Id, reference: string, service = 's') => run('plans', [id, service, 'paid', month, reference, 'USD 15.00', 'desk'], null)
const byHandCredits = (id: Id, reference: string) => run('studio-credits', [id, 'fund', '50', reference, 'desk'], null)
const until = async (id: Id, service = S) => (await readPlans(db[id])).get(service)?.paidUntil ?? null
/** Everything that says money was counted. Refusals and reviews are not in it: they are allowed to be added. */
const journal = async (id: Id) => JSON.stringify([await db[id].servicePlanChange.findMany({ orderBy: { id: 'asc' } }), await db[id].servicePlan.findMany({ orderBy: { service: 'asc' } }), await db[id].studioEntry.findMany({ orderBy: { id: 'asc' } }), await db[id].vyraBillEntry.findMany({ where: { kind: { not: 'REFUSED' } }, orderBy: { id: 'asc' } }), await db[id].studioAccount.findMany()])
const refusals = (id: Id) => db[id].vyraBillEntry.findMany({ where: { kind: 'REFUSED' }, orderBy: { id: 'asc' }, select: { note: true, reference: true } })
const wins = (rs: End[]) => rs.filter((r) => r.code === 0).length
const said = (rs: End[]) => rs.map((r) => r.out.trim()).join('\n---\n')

before(async () => {
  for (const id of IDS) {
    await admin(`DROP DATABASE IF EXISTS ${name(id)} WITH (FORCE)`); await admin(`CREATE DATABASE ${name(id)}`)
    execFileSync('npx', ['prisma', 'migrate', 'deploy'], { cwd: ROOT, env: { ...process.env, DATABASE_URL: url(name(id)), DIRECT_URL: url(name(id)) }, stdio: 'pipe' })
    db[id] = new PrismaClient({ datasources: { db: { url: url(name(id)) } } })
  }
})
after(async () => { for (const id of IDS) { await db[id]?.$disconnect(); await admin(`DROP DATABASE IF EXISTS ${name(id)} WITH (FORCE)`) } })
const clear = async () => {
  for (const id of IDS) {
    await db[id].$executeRawUnsafe('TRUNCATE "VyraBillEntry", "VyraBill", "ServicePlan", "ServicePlanChange", "StudioCreditRequest", "StudioEntry", "ServiceAgreement", "Website" RESTART IDENTITY CASCADE')
    await db[id].$executeRawUnsafe('DO $$ BEGIN IF to_regclass(\'"PaymentReview"\') IS NOT NULL THEN TRUNCATE "PaymentReview" RESTART IDENTITY; END IF; END $$')
    await db[id].studioAccount.upsert({ where: { id: 1 }, create: { id: 1 }, update: { available: 0, held: 0 } })
    for (const [i, w] of ['s', 't'].entries()) await db[id].website.create({ data: { id: w, name: w === 's' ? 'Style' : 'Tech', sortOrder: 90 + i, openedAt: new Date(), openedBy: 'test' } })
  }
}
beforeEach(clear)

test('one bank account under two names (renamed between an old bill and a new one): the second business is refused, and no written review lifts it', async () => {
  const m = await bill('moyo', OLD), k = await bill('kuda', NEW)
  assert.strictEqual((await paid('moyo', m, 'MP 12', 'bank')).code, 0)
  const was = await journal('kuda'), r = await paid('kuda', k, 'mp12', 'bank-new')
  assert.strictEqual(r.code, 1, `the second business was switched on:\n${r.out}`); assert.match(r.out, /into the same account[\s\S]*Nothing was switched on/)
  assert.deepStrictEqual([await until('moyo'), await until('kuda')], [month, null]); assert.strictEqual(await journal('kuda'), was)
  assert.strictEqual((await refusals('kuda')).length, 1, 'written on the bill')
  // A review is written down; it is still the same account, so it changes nothing. A retry is refused again, nothing moves.
  const d = await distinct('kuda', 'MP12', 'moyo'); assert.strictEqual(d.code, 0, d.out)
  for (let i = 0; i < 2; i++) { const again = await paid('kuda', k, ' Mp 12 ', 'bank-new'); assert.strictEqual(again.code, 1, again.out); assert.match(again.out, /into the same account/) }
  assert.strictEqual(await journal('kuda'), was); assert.strictEqual(await until('kuda'), null)
  // The other way round too: new name first, old bill second.
  const z = await bill('zuva', NEW), n = await bill('nora', OLD)
  assert.strictEqual((await paid('zuva', z, 'MP 13', 'bank-new')).code, 0); const no = await paid('nora', n, 'MP13', 'bank'); assert.strictEqual(no.code, 1, no.out); assert.strictEqual(await until('nora'), null)
  const check = await run('bills', ['check']); assert.strictEqual(check.code, 0, check.out)
})

test('Vyra\'s set-up cannot name one destination twice', async () => {
  const two = JSON.stringify({ seller, accounts: [eco, bank, bankNew], test: true }), r = await run('bills', ['moyo', 'make', '1', 's=essential', 'desk'], two)
  assert.strictEqual(r.code, 1, r.out); assert.match(r.out, /two accounts lead to the same place/); assert.strictEqual(await db.moyo.vyraBill.count(), 0)
})

test('the same number into two truly different accounts: held, then freed only by a written review of two different receipts, and only for what was reviewed', async () => {
  const m = await bill('moyo'), k = await bill('kuda'), z = await bill('zuva')
  assert.strictEqual((await paid('moyo', m, 'MP 12', 'ecocash')).code, 0)
  const was = await journal('kuda'), held = await paid('kuda', k, 'mp12', 'bank')
  assert.strictEqual(held.code, 1, `not held:\n${held.out}`); assert.match(held.out, /HELD until two different receipts are seen[\s\S]*Nothing was switched on/)
  assert.strictEqual(await until('kuda'), null); assert.strictEqual(await journal('kuda'), was)
  assert.match((await refusals('kuda'))[0].note ?? '', /HELD/)
  // What is not a review: the same receipt twice, a receipt with nothing in it, a business that never counted this number.
  const same = await distinct('kuda', 'MP12', 'moyo', 'Bank line 1 Jan $15.00', 'bank line  1 jan $15.00'); assert.strictEqual(same.code, 1, same.out); assert.match(same.out, /same receipt twice/)
  assert.strictEqual((await distinct('kuda', 'MP12', 'moyo', 'x', 'y')).code, 1)
  const none = await distinct('kuda', 'MP12', 'nora'); assert.strictEqual(none.code, 1, none.out); assert.match(none.out, /nothing to review/)
  assert.strictEqual((await paid('kuda', k, 'mp12', 'bank')).code, 1, 'still held'); assert.strictEqual(await journal('kuda'), was)
  // The review, then the payment. A repeat of either changes nothing.
  const d = await distinct('kuda', 'mp 12', 'moyo'); assert.strictEqual(d.code, 0, d.out); assert.match(d.out, /Written down/)
  assert.match((await distinct('kuda', 'MP12', 'moyo')).out, /Already written before/)
  const ok = await paid('kuda', k, 'mp12', 'bank'); assert.strictEqual(ok.code, 0, ok.out); assert.deepStrictEqual([await until('moyo'), await until('kuda')], [month, month])
  const after = await journal('kuda'), again = await paid('kuda', k, 'MP12', 'bank'); assert.match(again.out, /Already written before/); assert.strictEqual(await journal('kuda'), after)
  assert.strictEqual(await db.kuda.vyraBillEntry.count({ where: { kind: 'PAID' } }), 1)
  const check = await run('bills', ['check']); assert.strictEqual(check.code, 0, check.out); assert.match(check.out, /look: payment number MP12[\s\S]*second person wrote down two different receipts/)
  // A third business: the review at kuda is not its review. Reviewing one of the two is not enough either.
  const zwas = await journal('zuva'); assert.strictEqual((await paid('zuva', z, 'MP12', 'bank')).code, 1)
  assert.strictEqual((await distinct('zuva', 'MP12', 'moyo')).code, 0); const half = await paid('zuva', z, 'MP12', 'bank'); assert.strictEqual(half.code, 1, half.out); assert.match(half.out, /kuda/)
  assert.strictEqual(await journal('zuva'), zwas); assert.strictEqual(await until('zuva'), null)
  // The first business's own later bill cannot use the number again, reviewed or not.
  const m2 = await bill('moyo', OLD, one(T)); assert.strictEqual((await distinct('moyo', 'MP12', 'kuda')).code, 0); assert.strictEqual((await paid('moyo', m2, 'MP12', 'bank')).code, 1); assert.strictEqual(await until('moyo', T), null)
})

test('two different accounts, two businesses, the same moment, nobody has reviewed: one is switched on and the other is held (three rounds)', async () => {
  for (let round = 0; round < 3; round++) {
    await db.moyo.$executeRawUnsafe('TRUNCATE "VyraBillEntry", "VyraBill", "ServicePlan", "ServicePlanChange" RESTART IDENTITY CASCADE'); await db.kuda.$executeRawUnsafe('TRUNCATE "VyraBillEntry", "VyraBill", "ServicePlan", "ServicePlanChange" RESTART IDENTITY CASCADE')
    const m = await bill('moyo'), k = await bill('kuda'), ref = `TWO ${round}`
    const ends = await Promise.all([paid('moyo', m, ref, 'ecocash'), paid('kuda', k, ref, 'bank')])
    assert.strictEqual(wins(ends), 1, `round ${round}: ${wins(ends)} won\n${said(ends)}`); assert.match(said(ends), /HELD/)
    assert.strictEqual([await until('moyo'), await until('kuda')].filter((x) => x !== null).length, 1)
  }
})

test('by hand, every pair across two businesses (website, credits, bill; both orders): held, unchanged, and freed by the written review', async () => {
  // [first use at moyo, second use at kuda]
  const bills = { m: '', k: '' }
  const first: Record<string, (ref: string) => Promise<End>> = { site: (r) => byHandSite('moyo', r), credits: (r) => byHandCredits('moyo', r), bill: async (r) => paid('moyo', bills.m, r, 'bank') }
  const second: Record<string, (ref: string) => Promise<End>> = { site: (r) => byHandSite('kuda', r), credits: (r) => byHandCredits('kuda', r), bill: async (r) => paid('kuda', bills.k, r, 'ecocash') }
  const counted = async () => [await until('kuda'), (await readBalance(db.kuda)).available]
  let n = 0
  for (const a of ['site', 'credits', 'bill']) for (const b of ['site', 'credits', 'bill']) {
    if (a === 'bill' && b === 'bill') continue // the test above
    for (const id of ['moyo', 'kuda'] as Id[]) { await db[id].$executeRawUnsafe('TRUNCATE "VyraBillEntry", "VyraBill", "ServicePlan", "ServicePlanChange", "StudioEntry" RESTART IDENTITY CASCADE'); await db[id].$executeRawUnsafe('DO $$ BEGIN IF to_regclass(\'"PaymentReview"\') IS NOT NULL THEN TRUNCATE "PaymentReview" RESTART IDENTITY; END IF; END $$'); await db[id].studioAccount.update({ where: { id: 1 }, data: { available: 0, held: 0 } }) }
    bills.m = await bill('moyo'); bills.k = await bill('kuda'); const ref = `HAND ${++n}`, pair = `${a} at moyo, then ${b} at kuda`
    const f = await first[a](ref); assert.strictEqual(f.code, 0, `${pair}: ${f.out}`)
    const was = await journal('kuda'), held = await second[b](ref.toLowerCase().replace(' ', ''))
    assert.strictEqual(held.code, 1, `${pair}: not held\n${held.out}`); assert.match(held.out, /HELD/, pair); assert.strictEqual(await journal('kuda'), was, pair); assert.deepStrictEqual(await counted(), [null, 0], pair)
    const d = await distinct('kuda', ref, 'moyo'); assert.strictEqual(d.code, 0, `${pair}: ${d.out}`)
    const ok = await second[b](ref); assert.strictEqual(ok.code, 0, `${pair}: ${ok.out}`)
    const now = await journal('kuda'), again = await second[b](` ${ref} `); assert.strictEqual(again.code, 0, `${pair}: ${again.out}`); assert.strictEqual(await journal('kuda'), now, `${pair}: a repeat changed something`)
    const c = await counted(); assert.ok(b === 'credits' ? c[1] === 50 && c[0] === null : c[0] === month && c[1] === 0, `${pair}: ${JSON.stringify(c)}`)
    const check = await run('bills', ['check']); assert.strictEqual(check.code, 0, `${pair}: ${check.out}`); assert.match(check.out, /wrote down two different receipts/, pair)
  }
  assert.strictEqual(n, 8)
})

test('by hand at two businesses at the same moment, nobody has reviewed: one counts', async () => {
  for (const [i, pair] of ([[byHandSite, byHandSite], [byHandSite, byHandCredits], [byHandCredits, byHandCredits]] as const).entries()) {
    const ref = `SAME ${i}`, ends = await Promise.all([pair[0]('moyo', ref), pair[1]('kuda', ref)])
    assert.strictEqual(wins(ends), 1, `pair ${i}: ${wins(ends)} won\n${said(ends)}`)
  }
})

test('the check says STOP when one number is counted at two businesses and nobody has written a review (as from before this rule)', async () => {
  // Written straight into the two databases, as two payments counted before the rule existed would be.
  const m = await bill('moyo'), k = await bill('kuda')
  assert.strictEqual((await paid('moyo', m, 'OLD 1', 'ecocash')).code, 0); assert.strictEqual((await paid('kuda', k, 'OLD 2', 'bank')).code, 0)
  await db.kuda.$executeRawUnsafe('ALTER TABLE "VyraBillEntry" DISABLE TRIGGER USER'); await db.kuda.vyraBillEntry.updateMany({ where: { kind: 'PAID' }, data: { reference: 'OLD1' } }); await db.kuda.$executeRawUnsafe('ALTER TABLE "VyraBillEntry" ENABLE TRIGGER USER')
  const check = await run('bills', ['check']); assert.strictEqual(check.code, 1, check.out); assert.match(check.out, /WRONG: Payment OLD1[\s\S]*nobody has written down two different receipts[\s\S]*STOP AND LOOK/)
  assert.strictEqual((await distinct('kuda', 'OLD1', 'moyo')).code, 0); const then = await run('bills', ['check']); assert.strictEqual(then.code, 0, then.out)
})

test('four businesses claim one payment at the same moment, into four different-looking accounts: one wins', async () => {
  for (let round = 0; round < 2; round++) {
    for (const id of IDS) await db[id].$executeRawUnsafe('TRUNCATE "VyraBillEntry", "VyraBill", "ServicePlan", "ServicePlanChange" RESTART IDENTITY CASCADE')
    const bills = await Promise.all(IDS.map((id, i) => bill(id, i % 2 ? NEW : OLD))), ref = `FOUR ${round}`, started = Date.now()
    const ends = await Promise.all(IDS.map((id, i) => paid(id, bills[i], i === 2 ? ref.toLowerCase() : ref, ['ecocash', 'bank-new', 'bank', 'ecocash'][i])))
    assert.strictEqual(wins(ends), 1, `round ${round}: ${wins(ends)} won\n${said(ends)}`); assert.ok(Date.now() - started < 90_000)
    assert.strictEqual((await Promise.all(IDS.map((id) => until(id)))).filter((x) => x !== null).length, 1)
  }
})

test('a claim that waits longer than its time: it stops before anything is switched on, and a later try goes through', async () => {
  const m = await bill('moyo'), was = await journal('moyo')
  // Somebody else is busy with this number at kuda (the business after moyo in the order) and stays busy.
  let free!: () => void; const gate = new Promise<void>((r) => { free = r }); let has!: () => void; const holding = new Promise<void>((r) => { has = r })
  const other = db.kuda.$transaction(async (tx) => { await tx.$executeRaw`SELECT pg_advisory_xact_lock(1678, hashtext('MP40'))`; has(); await gate }, { timeout: 120_000, maxWait: 20_000 }); await holding
  // Never let through: the wait is longer than the whole time allowed.
  const never = await paid('moyo', m, 'MP 40', 'ecocash', { VYRA_CLAIM_SECONDS: '6' }); assert.strictEqual(never.code, 1, never.out); assert.match(never.out, /took too long[\s\S]*before anything was switched on/); assert.strictEqual(await journal('moyo'), was)
  // Let through late: the other one lets go when most of the time is used up. The work must not begin then.
  const late = paid('moyo', m, 'MP 40', 'ecocash', { VYRA_CLAIM_SECONDS: '24' }); await new Promise((r) => setTimeout(r, 17_000)); free(); await other
  const l = await late; assert.strictEqual(l.code, 1, `the work began with too little time left:\n${l.out}`); assert.match(l.out, /took too long[\s\S]*before anything was switched on/); assert.strictEqual(await journal('moyo'), was); assert.strictEqual(await until('moyo'), null)
  const ok = await paid('moyo', m, 'MP 40', 'ecocash'); assert.strictEqual(ok.code, 0, ok.out); assert.strictEqual(await until('moyo'), month)
})

test('the work of a claim is stuck (somebody has the bill open) while another business claims the same payment: never two, and afterwards exactly one', async () => {
  const m = await bill('moyo'), k = await bill('kuda')
  let free!: () => void; const gate = new Promise<void>((r) => { free = r }); let has!: () => void; const holding = new Promise<void>((r) => { has = r })
  const stuck = db.moyo.$transaction(async (tx) => { await tx.$queryRaw`SELECT 1 FROM "VyraBill" FOR UPDATE`; has(); await gate }, { timeout: 400_000, maxWait: 20_000 }); await holding
  const a = paid('moyo', m, 'MP 50', 'ecocash'); await new Promise((r) => setTimeout(r, 30_000))
  // moyo's claim has every hold and is stuck in its own work. kuda claims the same payment into the same account now.
  const b = await paid('kuda', k, 'mp50', 'ecocash', { VYRA_CLAIM_SECONDS: '10' }); free(); await stuck; const first = await a
  const on = async () => [await until('moyo'), await until('kuda')].filter((x) => x !== null).length
  assert.ok((await on()) <= 1, `${await on()} businesses switched on\nmoyo: ${first.out}\nkuda: ${b.out}`)
  // Both try again, one after the other: one has it, the other is refused.
  const again = [await paid('moyo', m, 'MP 50', 'ecocash'), await paid('kuda', k, 'mp50', 'ecocash')]
  assert.strictEqual(await on(), 1, said(again)); assert.strictEqual((await db.moyo.vyraBillEntry.count({ where: { kind: 'PAID' } })) + (await db.kuda.vyraBillEntry.count({ where: { kind: 'PAID' } })), 1)
})

// ZP-1676: the counted payments of every business against a made-up account statement (src/lib/plans/statement.ts).
test('the statement check, as a person at Vyra runs it: two businesses, one number in two accounts after a review, then money that has not arrived', async () => {
  const m = await bill('moyo'), k = await bill('kuda'), z = await bill('zuva'), file = path.join(os.tmpdir(), `vs11-statement-${process.pid}.csv`), HEAD = 'day,account,amount,currency,reference,state\n'
  assert.strictEqual((await paid('moyo', m, 'MP 12', 'ecocash')).code, 0); assert.strictEqual((await distinct('kuda', 'MP12', 'moyo')).code, 0); assert.strictEqual((await paid('kuda', k, 'MP 12', 'bank')).code, 0)
  const check = (csv: string, ...accounts: string[]) => { writeFileSync(file, HEAD + csv); return run('bills', ['statement', file, ...accounts]) }
  const good = await check(`${today},ecocash,15.00,USD,MP 12,settled\n${today},bank,15.00,USD,mp12,settled\n`, 'ecocash', 'bank')
  assert.strictEqual(good.code, 0, good.out); assert.match(good.out, /2 statement line\(s\), 2 counted payment\(s\), 2 matched\. Every counted payment stands on the statement/)
  // The bank's line is missing: kuda was switched on without money that the statement shows.
  const missing = await check(`${today},ecocash,15.00,USD,MP 12,settled\n`, 'ecocash', 'bank'); assert.strictEqual(missing.code, 1, missing.out); assert.match(missing.out, /WRONG: kuda bill V-KUDA-0001: payment MP12 was counted, and the statement does not show it[\s\S]*STOP AND LOOK/)
  // Not arrived yet; and money that nobody wrote down (zuva's bill still waits).
  const pending = await check(`${today},ecocash,15.00,USD,MP 12,settled\n${today},bank,15.00,USD,MP 12,pending\n${today},ecocash,15.00,USD,MP 77,settled\n`, 'ecocash', 'bank')
  assert.strictEqual(pending.code, 1, pending.out); assert.match(pending.out, /has not arrived yet \(line 3\)/); assert.match(pending.out, /look: line 4: 15\.00 USD arrived in ecocash as payment MP77, and nobody has written it down/)
  assert.doesNotMatch(pending.out, /077 000|Vyra Example|postgres/); assert.strictEqual(await until('zuva'), null); assert.ok(z)
  // Only EcoCash named: kuda's payment into the bank is said to be NOT JUDGED, and the last line does not say "every".
  const part = await check(`${today},ecocash,15.00,USD,MP 12,settled\n`, 'ecocash'); assert.strictEqual(part.code, 0, part.out); assert.match(part.out, /kuda bill V-KUDA-0001: counted into bank[\s\S]*NOT JUDGED/); assert.match(part.out, /1 NOT JUDGED[\s\S]*Every counted payment into ecocash stands on the statement\. The others were not looked at/)
  // The accounts must be named, and a file that is not clear changes and reports nothing.
  assert.strictEqual((await run('bills', ['statement', file])).code, 1); writeFileSync(file, 'nonsense'); const bad = await run('bills', ['statement', file, 'ecocash']); assert.strictEqual(bad.code, 1); assert.match(bad.out, /first line must be/)
})

// ---- Found by the separate fresh check of 1 Jan 2027 before the report (docs/evidence/vs11-checkpoint-22/README.md, section 5) ----

test('one bank account written a little differently (holder with "(Pvt) Ltd", the bank\'s name before the number, a country code): the same account, refused, and no review lifts it', async () => {
  const worded = (id: string, to: string, holder: string) => JSON.stringify({ seller, accounts: [eco, { id, name: 'Bank (new name)', to, holder }], test: true })
  for (const [i, [to, holder]] of ([['000111', 'Vyra Example (Pvt) Ltd'], ['CBZ 000111', 'Vyra Example'], ['Acc. no 000-111', 'V. Example'], ['6101 000111', 'Vyra Example'], ['000111 branch 6101', 'Vyra'], ['CBZ 2nd Ave 0000111', 'Vyra Example']] as const).entries()) {
    for (const id of ['moyo', 'kuda'] as Id[]) await db[id].$executeRawUnsafe('TRUNCATE "VyraBillEntry", "VyraBill", "ServicePlan", "ServicePlanChange", "PaymentReview" RESTART IDENTITY CASCADE')
    const NEWER = worded('bank-new', to, holder), m = await bill('moyo', OLD), k = await bill('kuda', NEWER), ref = `WORD ${i}0`
    assert.strictEqual((await paid('moyo', m, ref, 'bank')).code, 0)
    const was = await journal('kuda'), r = await paid('kuda', k, ref, 'bank-new'); assert.strictEqual(r.code, 1, `${to} / ${holder}: ${r.out}`); assert.match(r.out, /into the same account/, `${to} / ${holder}`)
    assert.strictEqual((await distinct('kuda', ref, 'moyo')).code, 0); const again = await paid('kuda', k, ref, 'bank-new'); assert.strictEqual(again.code, 1, again.out); assert.match(again.out, /into the same account/)
    assert.strictEqual(await journal('kuda'), was); assert.deepStrictEqual([await until('moyo'), await until('kuda')], [month, null])
    // And Vyra's set-up cannot hold both wordings at once.
    const both = await run('bills', ['zuva', 'make', '1', 's=essential', 'desk'], JSON.stringify({ seller, accounts: [eco, bank, { id: 'bank-new', name: 'Bank (new name)', to, holder }], test: true })); assert.strictEqual(both.code, 1, both.out); assert.match(both.out, /two accounts lead to the same place/)
  }
  // EcoCash with and without the country code.
  const m = await bill('zuva', OLD), k = await bill('nora', JSON.stringify({ seller, accounts: [{ id: 'eco-new', name: 'EcoCash', to: '+263 77 000 0000', holder: 'Vyra' }, bank], test: true }))
  assert.strictEqual((await paid('zuva', m, 'CODE 1', 'ecocash')).code, 0); const r = await paid('nora', k, 'CODE 1', 'eco-new'); assert.strictEqual(r.code, 1, r.out); assert.match(r.out, /into the same account/)
  assert.strictEqual((await distinct('nora', 'CODE 1', 'zuva')).code, 0); const r2 = await paid('nora', k, 'CODE 1', 'eco-new'); assert.strictEqual(r2.code, 1, r2.out); assert.match(r2.out, /into the same account/); assert.strictEqual(await until('nora'), null)
  // Two accounts that really are two (other digits) are still only held, not refused outright.
  const k2 = await bill('nora', JSON.stringify({ seller, accounts: [eco, { id: 'bank-2', name: 'Other bank', to: '000112', holder: 'Vyra Example' }], test: true }), one(T)), h = await paid('nora', k2, 'WORD 50', 'bank-2'); assert.strictEqual(h.code, 1); assert.match(h.out, /HELD/)
})

test('a payment number typed with a dash, a dot, a slash or spaces is the same number: across businesses, inside one business, by hand and on a bill', async () => {
  const m = await bill('moyo'), k = await bill('kuda'), z = await bill('zuva'), m2 = await bill('moyo', OLD, one(T))
  assert.strictEqual((await paid('moyo', m, 'MP-7712', 'ecocash')).code, 0)
  for (const [id, number, typed] of [['kuda', k, 'MP 7712'], ['zuva', z, 'mp7712.'], ['kuda', k, 'MP/77.12'], ['moyo', m2, 'MP.7712'], ['kuda', k, 'MP ٧٧١٢'], ['zuva', z, 'МР7712']] as const) { const r = await paid(id, number, typed, 'ecocash'); assert.strictEqual(r.code, 1, `${id} ${typed}: ${r.out}`); assert.match(r.out, /same account|already paid another bill/, typed) }
  assert.match((await paid('moyo', m, 'mp 77-12', 'ecocash')).out, /Already written before/)
  assert.deepStrictEqual([await until('moyo'), await until('moyo', T), await until('kuda'), await until('zuva')], [month, null, null, null])
  // By hand, both ways round.
  assert.strictEqual((await byHandSite('nora', 'EC-900.1')).code, 0); const h = await byHandCredits('kuda', 'ec 9001'); assert.strictEqual(h.code, 1, h.out); assert.match(h.out, /HELD/)
  const own = await byHandCredits('nora', 'EC9001'); assert.strictEqual(own.code, 1, own.out); assert.strictEqual((await readBalance(db.nora)).available, 0)
  // A number kept from before this rule with its dash still in it counts (written straight into the database, as it would be).
  await db.zuva.$executeRawUnsafe('ALTER TABLE "VyraBillEntry" DISABLE TRIGGER USER'); assert.strictEqual((await paid('zuva', z, 'OLD 55', 'ecocash')).code, 0); await db.zuva.vyraBillEntry.updateMany({ where: { kind: 'PAID' }, data: { reference: 'OLD-55' } }); await db.zuva.$executeRawUnsafe('ALTER TABLE "VyraBillEntry" ENABLE TRIGGER USER')
  const old = await paid('kuda', k, 'old55', 'ecocash'); assert.strictEqual(old.code, 1, old.out); assert.match(old.out, /same account/); const z2 = await bill('zuva', OLD, one(T)), inside = await paid('zuva', z2, 'OLD55', 'ecocash'); assert.strictEqual(inside.code, 1, inside.out); assert.strictEqual(await until('zuva', T), null)
  const check = await run('bills', ['check']); assert.strictEqual(check.code, 0, check.out)
})

test('a short number written by hand can be reviewed like any other', async () => {
  assert.strictEqual((await byHandCredits('moyo', 'A1')).code, 0); const held = await byHandCredits('kuda', 'a-1'); assert.strictEqual(held.code, 1); assert.match(held.out, /HELD/)
  const d = await distinct('kuda', 'A1', 'moyo'); assert.strictEqual(d.code, 0, d.out); assert.strictEqual((await byHandCredits('kuda', 'a 1')).code, 0); assert.strictEqual((await readBalance(db.kuda)).available, 50)
  assert.strictEqual((await distinct('kuda', ' .- ', 'moyo')).code, 1, 'a number of signs only is no number')
})

/** Every connection that holds a payment number across businesses, in one business's database. */
const holders = (id: Id) => db[id].$queryRaw<{ pid: number }[]>`SELECT l.pid FROM pg_locks l JOIN pg_database d ON d.oid = l.database WHERE d.datname = current_database() AND l.locktype = 'advisory' AND l.classid = 1678 AND l.granted`
test('the holds are lost while the work is stuck (the database ends idle work after 3 seconds; then somebody ends the connections): never two businesses, and no payment counted that the program called refused', async () => {
  for (const how of ['idle', 'ended'] as const) {
    for (const id of IDS) await db[id].$executeRawUnsafe('TRUNCATE "VyraBillEntry", "VyraBill", "ServicePlan", "ServicePlanChange" RESTART IDENTITY CASCADE')
    const m = await bill('moyo'), k = await bill('kuda'), ref = `LOST ${how}`
    if (how === 'idle') for (const id of IDS) await admin(`ALTER DATABASE ${name(id)} SET idle_in_transaction_session_timeout = '3s'`)
    try {
      let free!: () => void; const gate = new Promise<void>((r) => { free = r }); let has!: () => void; const holding = new Promise<void>((r) => { has = r })
      const stuck = db.moyo.$transaction(async (tx) => { await tx.$executeRawUnsafe('SET LOCAL idle_in_transaction_session_timeout = 0'); await tx.$queryRaw`SELECT 1 FROM "VyraBill" FOR UPDATE`; has(); await gate }, { timeout: 120_000, maxWait: 20_000 }); await holding
      const a = paid('moyo', m, ref, 'ecocash'); await new Promise((r) => setTimeout(r, 9_000))
      // (Since checkpoint 25 the number is held at the command's own business only; the others are looked at for a moment.)
      if (how === 'idle') for (const id of IDS) assert.strictEqual((await holders(id)).length, id === 'moyo' ? 1 : 0, `after 9 seconds: the holders of the number at ${id}`)
      else for (const id of IDS) for (const h of await holders(id)) await db[id].$executeRaw`SELECT pg_terminate_backend(${h.pid}::int)`
      // kuda claims the same payment into the same account while moyo's work is still stuck.
      const b = await paid('kuda', k, ref, 'ecocash', { VYRA_CLAIM_SECONDS: '8' }); free(); await stuck; const first = await a
      const on = [await until('moyo'), await until('kuda')].filter((x) => x !== null).length, lines = (await db.moyo.vyraBillEntry.count({ where: { kind: 'PAID' } })) + (await db.kuda.vyraBillEntry.count({ where: { kind: 'PAID' } }))
      assert.ok(on <= 1 && lines <= 1, `${how}: ${on} businesses on, ${lines} payments counted\nmoyo: ${first.out}\nkuda: ${b.out}`)
      // Whoever was told "refused" has nothing counted; whoever has it counted was told so.
      assert.strictEqual(first.code === 0, (await until('moyo')) !== null, `${how}: moyo was told ${first.code} and ${await until('moyo')}\n${first.out}`); assert.strictEqual(b.code === 0, (await until('kuda')) !== null, `${how}: kuda\n${b.out}`)
      // With the connections ended, kuda gets in (nothing holds the number any more) and moyo's work, when it can go on, must see that and undo itself.
      if (how === 'ended') { assert.strictEqual(b.code, 0, b.out); assert.strictEqual(first.code, 1, first.out); assert.match(first.out, /hold on payment \S+ at \S+ was lost in the middle, so this was undone/) }
      const check = await run('bills', ['check']); assert.strictEqual(check.code, 0, `${how}: ${check.out}`)
    } finally {
      // A connection of this test opened while the 3 seconds applied keeps them for its life: they are closed, so that a
      // later test's own waiting transaction is not ended by the database.
      if (how === 'idle') for (const id of IDS) { await admin(`ALTER DATABASE ${name(id)} RESET idle_in_transaction_session_timeout`); await db[id].$disconnect() }
    }
  }
})

// ---- Found by the second separate check of 1 Jan 2027 ----

test('something keeps the reviews busy: the claim still ends within its time, with nothing switched on', async () => {
  const m = await bill('moyo'), was = await journal('moyo')
  let free!: () => void; const gate = new Promise<void>((r) => { free = r }); let has!: () => void; const holding = new Promise<void>((r) => { has = r })
  const busy = db.moyo.$transaction(async (tx) => { await tx.$executeRawUnsafe('LOCK TABLE "PaymentReview" IN ACCESS EXCLUSIVE MODE'); has(); await gate }, { timeout: 120_000, maxWait: 20_000 }); await holding
  const started = Date.now(), r = await paid('moyo', m, 'BUSY 1', 'ecocash', { VYRA_CLAIM_SECONDS: '6' }); free(); await busy
  assert.strictEqual(r.code, 1, r.out); assert.match(r.out, /took too long[\s\S]*before anything was switched on/); assert.ok(Date.now() - started < 20_000, `it took ${Date.now() - started} ms`); assert.strictEqual(await journal('moyo'), was)
  assert.strictEqual((await paid('moyo', m, 'BUSY 1', 'ecocash')).code, 0)
})

test('quiet connections and quiet transactions are ended after 3 seconds, and the work takes 9: the holds say a word every second and the payment is counted; without that it is undone, never half done', async () => {
  const idle = Object.fromEntries(IDS.map((id) => { const u = new URL(url(name(id))); u.searchParams.set('options', '-c idle_session_timeout=3000 -c idle_in_transaction_session_timeout=3000'); return [`VYRA_DB_${id.toUpperCase()}`, u.toString()] }))
  // (Since checkpoint 24 a hold is a lock inside an open transaction, so it is the database's limit on quiet TRANSACTIONS that can end it.)
  for (const [ping, ok] of [['60', false], ['1', true]] as const) {
    await db.moyo.$executeRawUnsafe('TRUNCATE "VyraBillEntry", "VyraBill", "ServicePlan", "ServicePlanChange" RESTART IDENTITY CASCADE')
    const m = await bill('moyo'), was = await journal('moyo')
    let free!: () => void; const gate = new Promise<void>((r) => { free = r }); let has!: () => void; const holding = new Promise<void>((r) => { has = r })
    const stuck = db.moyo.$transaction(async (tx) => { await tx.$queryRaw`SELECT 1 FROM "VyraBill" FOR UPDATE`; has(); await gate }, { timeout: 120_000, maxWait: 20_000 }); await holding
    const a = paid('moyo', m, `QUIET ${ping}`, 'ecocash', { ...idle, VYRA_TURN_PING_SECONDS: ping }); await new Promise((r) => setTimeout(r, 9_000)); free(); await stuck; const r = await a
    if (ok) { assert.strictEqual(r.code, 0, r.out); assert.strictEqual(await until('moyo'), month) }
    else { assert.strictEqual(r.code, 1, r.out); assert.match(r.out, /was lost in the middle, so this was undone|database refused/); assert.strictEqual(await journal('moyo'), was) }
  }
})

// Review of checkpoint 22 (1 Jan 2027, 14:38): two receipts that differ only after what is kept of them.
test('two receipt descriptions must differ as they are kept: too long, or the same but for signs and spaces, is refused in plain words and nothing is written', async () => {
  const m = await bill('moyo'); assert.strictEqual((await paid('moyo', m, 'MP 12', 'ecocash')).code, 0)
  const long = 'Bank statement line of 1 January 2027, fifteen dollars, '.repeat(6), count = () => db.kuda.$queryRawUnsafe<{ n: number }[]>('SELECT count(*)::int AS n FROM "PaymentReview"').then((r) => r[0].n)
  assert.ok(long.length > 300)
  for (const [mine, theirs, why] of [[`${long} from A`, `${long} from B`, /at most 300/], [`${long.slice(0, 299)}A`, `${long.slice(0, 299)}B and more`, /at most 300/], ['Bank line 1 Jan $15.00 ref 77', 'bank-line 1 jan: $15,00 (ref 77)', /same receipt twice/], ['EcoCash 1 Jan $15 MP 12', 'ＥcoCash 1 Jan $15 MP ١٢', /same receipt twice/]] as const) {
    const r = await distinct('kuda', 'MP12', 'moyo', mine, theirs); assert.strictEqual(r.code, 1, r.out); assert.match(r.out, why, r.out); assert.strictEqual(await count(), 0)
  }
  // Exactly 300 characters each, differing in the last one: kept whole, and different.
  const a = `${long.slice(0, 299)}A`, b = `${long.slice(0, 299)}B`, ok = await distinct('kuda', 'MP12', 'moyo', a, b); assert.strictEqual(ok.code, 0, ok.out)
  const kept = await db.kuda.$queryRawUnsafe<{ ownReceipt: string; otherReceipt: string }[]>('SELECT "ownReceipt", "otherReceipt" FROM "PaymentReview"'); assert.deepStrictEqual([kept[0].ownReceipt, kept[0].otherReceipt], [a, b])
})

test('a payment day that the calendar does not have, or that has not come, is refused on the bill itself and nothing is switched on', async () => {
  const m = await bill('moyo'), amount = await cents('moyo', m), later = new Date(Date.parse(`${today}T00:00:00Z`) + 2 * 86_400_000).toISOString().slice(0, 10)
  for (const day of ['2027-02-31', '2027-13-01', '27-01-01', later]) {
    const r = await run('bills', ['moyo', 'paid', m, amount, 'USD', 'ecocash', day, 'MP 77', 'desk'], NEW); assert.strictEqual(r.code, 1, `${day}: ${r.out}`); assert.match(r.out, /day as 2027-01-31|has not come yet/, r.out)
  }
  assert.strictEqual((await db.moyo.vyraBillEntry.count({ where: { kind: 'PAID' } })), 0)
})

test('the statement check as a person runs it: $15 written down as gone back and $1 going back stops the check; all of it going back passes; 31 February is no statement', async () => {
  const m = await bill('moyo'), file = path.join(os.tmpdir(), `vs11-statement-back-${process.pid}.csv`), HEAD = 'day,account,amount,currency,reference,state\n'
  assert.strictEqual((await paid('moyo', m, 'MP 12', 'ecocash')).code, 0); const back = await run('bills', ['moyo', 'returned', m, 'the bank took it back', 'desk']); assert.strictEqual(back.code, 0, back.out)
  const check = (csv: string) => { writeFileSync(file, HEAD + csv); return run('bills', ['statement', file, 'ecocash']) }
  const part = await check(`${today},ecocash,15.00,USD,MP 12,settled\n${today},ecocash,1.00,USD,MP 12,reversed\n`)
  assert.strictEqual(part.code, 1, part.out); assert.match(part.out, /WRONG: moyo bill [\s\S]*1\.00 USD went back \(line 3\)\. 14\.00 USD is not accounted for[\s\S]*STOP AND LOOK/)
  const none = await check(`${today},ecocash,15.00,USD,MP 12,settled\n`); assert.strictEqual(none.code, 1, none.out); assert.match(none.out, /shows the money still there/)
  const all = await check(`${today},ecocash,15.00,USD,MP 12,settled\n${today},ecocash,15.00,USD,MP 12,reversed\n`); assert.strictEqual(all.code, 0, all.out)
  const day = await check('2027-02-31,ecocash,15.00,USD,MP 12,settled\n'); assert.strictEqual(day.code, 1, day.out); assert.match(day.out, /Line 2: 2027-02-31 is not a day/)
})

// From the separate check of checkpoint 23, with the real commands.
test('two businesses, one number: moyo\u2019s $15 written down as gone back with only $7.50 back, and kuda\u2019s $7.50 that came and went: the statement check stops', async () => {
  const m = await bill('moyo'), file = path.join(os.tmpdir(), `vs11-statement-two-${process.pid}.csv`), HEAD = 'day,account,amount,currency,reference,state\n'
  assert.strictEqual((await paid('moyo', m, 'MP 12', 'ecocash')).code, 0); assert.strictEqual((await run('bills', ['moyo', 'returned', m, 'the bank took it back', 'desk'])).code, 0)
  assert.strictEqual((await distinct('kuda', 'MP12', 'moyo')).code, 0); const hand = await byHandSite('kuda', 'MP 12'); assert.strictEqual(hand.code, 0, hand.out)
  writeFileSync(file, `${HEAD}${today},ecocash,15.00,USD,MP 12,settled\n${today},ecocash,7.50,USD,MP 12,reversed\n${today},ecocash,7.50,USD,MP 12,settled\n${today},ecocash,7.50,USD,MP 12,reversed\n`)
  const r = await run('bills', ['statement', file, 'ecocash']); assert.strictEqual(r.code, 1, r.out); assert.match(r.out, /WRONG: moyo bill[\s\S]*written down as gone back/); assert.match(r.out, /WRONG: kuda[\s\S]*went back/) // (all four lines carry today, so the two 7.50 lines going back read as one line and its copy; with different days: statement.test.ts)
  // A statement line dated tomorrow is refused by the command itself.
  const later = new Date(Date.parse(`${today}T00:00:00Z`) + 2 * 86_400_000).toISOString().slice(0, 10)
  writeFileSync(file, `${HEAD}${later},ecocash,15.00,USD,MP 12,settled\n`); const t = await run('bills', ['statement', file, 'ecocash']); assert.strictEqual(t.code, 1, t.out); assert.match(t.out, /has not come yet/)
})

test('a reviewer\u2019s name or a receipt with a line break is refused; a bill paid again with another day is not "already written"; a day that is no day is refused before today is looked at', async () => {
  const m = await bill('moyo'); assert.strictEqual((await paid('moyo', m, 'MP 12', 'ecocash')).code, 0)
  const forged = await run('bills', ['kuda', 'distinct', 'MP12', 'moyo', 'EcoCash message of 1 Jan, $15.00', 'Bank statement line 44 of 1 Jan, $15.00', 'desk\nmoyo: adds up | forged line']); assert.strictEqual(forged.code, 1, forged.out); assert.match(forged.out, /one line each/)
  const esc = await run('bills', ['kuda', 'distinct', 'MP12', 'moyo', 'EcoCash message \u001b[2J of 1 Jan, $15.00', 'Bank statement line 44 of 1 Jan, $15.00', 'desk']); assert.strictEqual(esc.code, 1, esc.out)
  assert.strictEqual((await db.kuda.$queryRawUnsafe<{ n: number }[]>('SELECT count(*)::int AS n FROM "PaymentReview"'))[0].n, 0)
  const amount = await cents('moyo', m), again = (day: string) => run('bills', ['moyo', 'paid', m, amount, 'USD', 'ecocash', day, 'MP 12', 'desk'], NEW)
  const same = await again(today); assert.strictEqual(same.code, 0, same.out); assert.match(same.out, /Already written before/)
  const other = await again(new Date(Date.parse(`${today}T00:00:00Z`) - 3 * 86_400_000).toISOString().slice(0, 10)); assert.strictEqual(other.code, 1, other.out); assert.match(other.out, /other details/)
  const k = await bill('kuda'), past = await run('bills', ['kuda', 'paid', k, await cents('kuda', k), 'USD', 'ecocash', '2026-02-30', 'MP 99', 'desk'], NEW); assert.strictEqual(past.code, 1, past.out); assert.match(past.out, /day as 2027-01-31/)
})

// Checkpoint 24 (independent review of checkpoint 23, and the separate check after it): a hold is a lock inside one open
// transaction, so it is the program's own also where connections are shared.
test('through a real pooler that hands connections on after every statement, with other programs busy on it: one number paid at two businesses at the same moment counts once, every round, and no hold is left behind', { skip: !hasPooler() && 'pgbouncer is not installed' }, async () => {
  const shared = await startPooler(ADMIN, 'transaction', 6434)
  const pooled = (id: Id) => `${shared.url(name(id))}?pgbouncer=true`, all = Object.fromEntries(IDS.map((id) => [`VYRA_DB_${id.toUpperCase()}`, pooled(id)]))
  const busy = IDS.flatMap((id) => Array.from({ length: 3 }, () => new PrismaClient({ datasources: { db: { url: pooled(id) } }, log: [] }))); let on = true
  const loops = busy.map(async (c) => { while (on) { await c.$queryRaw`SELECT 1`.catch(() => {}); await new Promise((r) => setTimeout(r, Math.random() * 15)) } })
  const left = async () => { let n = 0; for (const id of IDS) n += (await db[id].$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM pg_locks l JOIN pg_database d ON d.oid = l.database WHERE d.datname = current_database() AND l.locktype = 'advisory'`)[0].n; return n }
  try {
    for (let round = 0; round < 4; round++) {
      await clear(); const m = await bill('moyo'), k = await bill('kuda'), ref = `POOL ${round}`
      const [a, b] = await Promise.all([paid('moyo', m, ref, 'ecocash', all), paid('kuda', k, ref, 'ecocash', all)])
      assert.deepStrictEqual([a.code, b.code].sort(), [0, 1], `round ${round}: ${a.out} | ${b.out}`); assert.match(a.code ? a.out : b.out, /into the same account|Somebody else is busy/)
      assert.strictEqual([await until('moyo'), await until('kuda')].filter(Boolean).length, 1, `round ${round}: one business is switched on`); assert.strictEqual(await left(), 0, `round ${round}: no hold left behind`)
    }
    // The same address without the word that tells the database client it is a pooler: it works or it is refused; nothing is left behind.
    await clear(); const m = await bill('moyo'), plain = await paid('moyo', m, 'POOL 9', 'ecocash', { VYRA_DB_KUDA: shared.url(name('kuda')) }); assert.ok(plain.code === 0 || /could not be read/.test(plain.out), plain.out); assert.strictEqual(await left(), 0)
  } finally { on = false; await Promise.all(loops); await Promise.all(busy.map((c) => c.$disconnect())); shared.stop() }
})

test('credits paid by hand whose money went back on the statement: the check stops while the books do not say so, or say only part', async () => {
  const file = path.join(os.tmpdir(), `vs11-statement-hand-${process.pid}.csv`), HEAD = 'day,account,amount,currency,reference,state\n', credits = (what: string, n: string) => run('studio-credits', ['moyo', what, n, 'MP 50', 'desk'], null)
  const fund = await credits('fund', '500'); assert.strictEqual(fund.code, 0, fund.out)
  const check = (csv: string) => { writeFileSync(file, HEAD + csv); return run('bills', ['statement', file, 'ecocash']) }
  // Not paid back in the books, and the statement shows it going back: stop.
  const early = await check(`${today},ecocash,5.00,USD,MP 50,settled\n${today},ecocash,5.00,USD,MP 50,reversed\n`); assert.strictEqual(early.code, 1, early.out)
  const part = await credits('refund', '200'); assert.strictEqual(part.code, 0, part.out)
  assert.strictEqual((await check(`${today},ecocash,5.00,USD,MP 50,settled\n${today},ecocash,5.00,USD,MP 50,reversed\n`)).code, 1, 'only part was paid back in the books')
})
test('credits by hand, all paid back: passes with all of the money going back, stops with less', async () => {
  const file = path.join(os.tmpdir(), `vs11-statement-hand2-${process.pid}.csv`), HEAD = 'day,account,amount,currency,reference,state\n', credits = (what: string, n: string) => run('studio-credits', ['moyo', what, n, 'MP 50', 'desk'], null)
  assert.strictEqual((await credits('fund', '500')).code, 0); assert.strictEqual((await credits('refund', '500')).code, 0)
  const check = (csv: string) => { writeFileSync(file, HEAD + csv); return run('bills', ['statement', file, 'ecocash']) }
  const all = await check(`${today},ecocash,5.00,USD,MP 50,settled\n${today},ecocash,5.00,USD,MP 50,reversed\n`); assert.strictEqual(all.code, 0, all.out); assert.match(all.out, /look: moyo credits, by hand: written down by hand as gone back/)
  const less = await check(`${today},ecocash,5.00,USD,MP 50,settled\n${today},ecocash,1.00,USD,MP 50,reversed\n`); assert.strictEqual(less.code, 1, less.out); assert.match(less.out, /Not all of it went back/)
  const none = await check(`${today},ecocash,5.00,USD,MP 50,settled\n`); assert.strictEqual(none.code, 1, none.out)
})

// ZP-976 (room on the database server): a payment command looks in EVERY business's database. What it keeps open while
// it works must stay small, or one command takes the room of many websites.
test('a payment command keeps two connections open at its own business and none at the others while it works, however many businesses there are', async () => {
  const m = await bill('moyo'); await sleep(300)
  // Counted by the connections' own numbers, so that this test's own connections (there before, or holding the bill) are left out.
  const pids = async (id: Id) => (await db[id].$queryRaw<{ pid: number }[]>`SELECT pid FROM pg_stat_activity WHERE datname = current_database()`).map((x) => x.pid)
  const before = Object.fromEntries(await Promise.all(IDS.map(async (id) => [id, new Set(await pids(id))] as const)))
  let free!: () => void; const gate = new Promise<void>((r) => { free = r }); let has!: (pid: number) => void; const holding = new Promise<number>((r) => { has = r })
  const stuck = db.moyo.$transaction(async (tx) => { await tx.$queryRaw`SELECT 1 FROM "VyraBill" FOR UPDATE`; has((await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`)[0].pid); await gate }, { timeout: 60_000, maxWait: 20_000 }); const mine = await holding
  const a = paid('moyo', m, 'ROOM 1', 'ecocash'); await sleep(6_000)
  const more = Object.fromEntries(await Promise.all(IDS.map(async (id) => [id, (await pids(id)).filter((p) => !before[id].has(p) && p !== mine).length] as const)))
  free(); await stuck; const r = await a
  assert.strictEqual(r.code, 0, r.out)
  assert.deepStrictEqual(more, { moyo: 2, kuda: 0, zuva: 0, nora: 0 })
})

test('no room left at another business (its login allows no connection): the payment is not counted, and says that business could not be read; with room for one it is counted', async () => {
  // A login of this test's own that may hold only so many connections: the nearest thing here to a full database server.
  await db.kuda.$executeRawUnsafe('DROP OWNED BY vs11_room').catch(() => {}); await admin(`DROP ROLE IF EXISTS vs11_room`); await admin(`CREATE ROLE vs11_room LOGIN PASSWORD 'vs11_room_only' CONNECTION LIMIT 0`)
  await db.kuda.$executeRawUnsafe('GRANT USAGE ON SCHEMA public TO vs11_room'); await db.kuda.$executeRawUnsafe('GRANT SELECT ON ALL TABLES IN SCHEMA public TO vs11_room')
  try {
    const narrow = (() => { const u = new URL(url(name('kuda'))); u.username = 'vs11_room'; u.password = 'vs11_room_only'; return u.toString() })()
    const m = await bill('moyo'), was = await journal('moyo')
    const r = await paid('moyo', m, 'ROOM 2', 'ecocash', { VYRA_DB_KUDA: narrow })
    assert.strictEqual(r.code, 1, r.out); assert.match(r.out, /kuda could not be read/); assert.strictEqual(await journal('moyo'), was)
    await admin(`ALTER ROLE vs11_room CONNECTION LIMIT 1`)
    const again = await paid('moyo', m, 'ROOM 2', 'ecocash', { VYRA_DB_KUDA: narrow }); assert.strictEqual(again.code, 0, again.out); assert.strictEqual(await until('moyo'), month)
  } finally { await sleep(300); await db.kuda.$executeRawUnsafe('DROP OWNED BY vs11_room').catch(() => {}); await admin(`DROP ROLE IF EXISTS vs11_room`) }
})

// ---- Checkpoint 25 (ZP-1666, review of checkpoint 24): money paid back for by-hand credits ----
const cr = (id: Id, ...args: string[]) => run('studio-credits', [id, ...args], null)
const HEAD = 'day,account,amount,currency,reference,state\n'
const statement = (csv: string) => { const file = path.join(os.tmpdir(), `vs11-refund-${process.pid}.csv`); writeFileSync(file, HEAD + csv); return run('bills', ['statement', file, 'ecocash']) }
const left = async (id: Id) => { const b = await readBalance(db[id]); return [b.available, b.held] }
const refundLines = (id: Id) => db[id].studioEntry.findMany({ where: { kind: 'REFUND' }, orderBy: { id: 'asc' }, select: { eventId: true, available: true } })

test('the reviewer\u2019s case: payment A bought 25 and B bought 75; 50 back against A is refused, and so is a refund against a payment that is not there', async () => {
  assert.strictEqual((await cr('moyo', 'fund', '25', 'PAY A', 'desk')).code, 0); assert.strictEqual((await cr('moyo', 'fund', '75', 'PAY B', 'desk')).code, 0); const was = await journal('moyo')
  const over = await cr('moyo', 'refund', '50', 'PAY A', 'desk'); assert.strictEqual(over.code, 1, over.out); assert.match(over.out, /Only 25 credits of this payment are not paid back yet/)
  const none = await cr('moyo', 'refund', '10', 'NONE', 'desk'); assert.strictEqual(none.code, 1, none.out); assert.match(none.out, /No credits were bought by hand with payment NONE/)
  assert.strictEqual(await journal('moyo'), was, 'nothing was written'); assert.deepStrictEqual(await left('moyo'), [100, 0])
  // The other ways the same thing can come in: another business, another spelling, a payment that paid a bill, a charge "undone" by hand.
  const other = await cr('kuda', 'refund', '10', 'PAY A', 'desk'); assert.strictEqual(other.code, 1, other.out); assert.match(other.out, /No credits were bought by hand with payment PAYA at this business/)
  const m = await bill('moyo'); assert.strictEqual((await paid('moyo', m, 'PAY C', 'ecocash')).code, 0)
  const ofBill = await cr('moyo', 'refund', '10', 'pay c', 'desk'); assert.strictEqual(ofBill.code, 1, ofBill.out); assert.match(ofBill.out, /paid bill .* server\/bills\.ts <business> returned/)
  const made = await cr('moyo', 'reversal', '10', 'X1', 'desk'); assert.strictEqual(made.code, 1, made.out); assert.match(made.out, /No credits were charged/)
  assert.deepStrictEqual(await left('moyo'), [100, 0])
  // All of A, typed another way: taken from A only.
  const all = await cr('moyo', 'refund', '25', ' pay a', 'desk'); assert.strictEqual(all.code, 0, all.out); assert.deepStrictEqual(await left('moyo'), [75, 0])
  const again = await cr('moyo', 'refund', '1', 'PAY A', 'desk', 'R 9'); assert.strictEqual(again.code, 1, again.out); assert.match(again.out, /All the credits of this payment were paid back already/)
})

test('part refunds: each carries the number of the money sent back; the same again changes nothing; together never more than the payment bought', async () => {
  assert.strictEqual((await cr('moyo', 'fund', '500', 'MP 60', 'desk')).code, 0); assert.strictEqual((await cr('moyo', 'fund', '100', 'MP 61', 'desk')).code, 0)
  const one = await cr('moyo', 'refund', '200', 'MP 60', 'desk', 'RF 1'); assert.strictEqual(one.code, 0, one.out); assert.deepStrictEqual(await left('moyo'), [400, 0])
  for (const typed of ['RF 1', 'rf1', ' Rf  1 ']) { const r = await cr('moyo', 'refund', '200', 'mp60', 'desk', typed); assert.strictEqual(r.code, 0, r.out); assert.match(r.out, /Already written before/) }
  assert.deepStrictEqual(await left('moyo'), [400, 0])
  const changed = await cr('moyo', 'refund', '150', 'MP 60', 'desk', 'RF 1'); assert.strictEqual(changed.code, 1, changed.out); assert.match(changed.out, /already used for something else/)
  const noNumber = await cr('moyo', 'refund', '100', 'MP 60', 'desk'); assert.strictEqual(noNumber.code, 1, noNumber.out); assert.match(noNumber.out, /A further part needs the number of the money sent back/)
  const stolen = await cr('moyo', 'refund', '50', 'MP 61', 'desk', 'RF 1'); assert.strictEqual(stolen.code, 1, stolen.out); assert.match(stolen.out, /Refund RF1 already pays back payment MP60/)
  const two = await cr('moyo', 'refund', '200', 'MP 60', 'desk', 'RF 2'); assert.strictEqual(two.code, 0, two.out)
  const over = await cr('moyo', 'refund', '101', 'MP 60', 'desk', 'RF 3'); assert.strictEqual(over.code, 1, over.out); assert.match(over.out, /Only 100 credits of this payment are not paid back yet/)
  const three = await cr('moyo', 'refund', '100', 'MP 60', 'desk', 'RF 3'); assert.strictEqual(three.code, 0, three.out)
  const more = await cr('moyo', 'refund', '1', 'MP 60', 'desk', 'RF 4'); assert.strictEqual(more.code, 1, more.out); assert.match(more.out, /All the credits of this payment were paid back already/)
  assert.deepStrictEqual(await left('moyo'), [100, 0], 'the 100 of the other payment are untouched')
  assert.deepStrictEqual(await refundLines('moyo'), [{ eventId: 'part-refund-MP60~RF1', available: -200 }, { eventId: 'part-refund-MP60~RF2', available: -200 }, { eventId: 'part-refund-MP60~RF3', available: -100 }])
  // A line from before this rule, typed with a sign that now divides payment and refund number, is read whole (found by the separate check).
  await clear(); for (const [eventId, kind, n] of [['fund-MP~12', 'FUND', 50], ['fund-OTHER', 'FUND', 100], ['refund-MP~12', 'REFUND', -30]] as const) await db.moyo.$transaction([db.moyo.studioEntry.create({ data: { eventId, kind, available: n, held: 0, actor: 'old' } }), db.moyo.studioAccount.update({ where: { id: 1 }, data: { available: { increment: n } } })])
  const old = await cr('moyo', 'refund', '50', 'MP~12', 'desk', 'RF 8'); assert.strictEqual(old.code, 1, old.out); assert.match(old.out, /Only 20 credits of this payment are not paid back yet/)
  assert.strictEqual((await cr('moyo', 'refund', '20', 'mp 12', 'desk', 'RF 8')).code, 0); assert.deepStrictEqual(await left('moyo'), [100, 0]); assert.strictEqual((await run('bills', ['check'])).code, 0)
  const check = await run('bills', ['check']); assert.strictEqual(check.code, 0, check.out)
})

test('refunds at the same moment: six parts of 200 against a payment of 500 give two; one refund written twice at once counts once', async () => {
  for (let round = 0; round < 3; round++) {
    await clear(); assert.strictEqual((await cr('moyo', 'fund', '500', 'MP 70', 'desk')).code, 0); assert.strictEqual((await cr('moyo', 'fund', '500', 'MP 71', 'desk')).code, 0)
    const ends = await Promise.all(['A', 'B', 'C', 'D', 'E', 'F'].map((x) => cr('moyo', 'refund', '200', x < 'D' ? 'MP 70' : 'mp70', 'desk', `RF ${x}`)))
    assert.strictEqual(wins(ends), 2, `round ${round}: ${said(ends)}`); assert.deepStrictEqual(await left('moyo'), [600, 0])
    for (const e of ends.filter((x) => x.code !== 0)) assert.match(e.out, /Only 100 credits of this payment are not paid back yet/)
    const twice = await Promise.all([cr('moyo', 'refund', '100', 'MP 70', 'desk', 'RF Z'), cr('moyo', 'refund', '100', 'mp 70', 'desk', 'rf z'), cr('moyo', 'refund', '100', 'MP70', 'desk', 'RFZ')])
    assert.strictEqual(wins(twice), 3, said(twice)); assert.strictEqual(twice.filter((x) => /Already written before/.test(x.out)).length, 2, said(twice)); assert.deepStrictEqual(await left('moyo'), [500, 0])
    assert.strictEqual((await refundLines('moyo')).reduce((n, x) => n - x.available, 0), 500)
  }
})

test('credits in use cannot be paid back in money: only what is left can', async () => {
  assert.strictEqual((await cr('moyo', 'fund', '100', 'MP 80', 'desk')).code, 0)
  // 80 are set aside for a product being made (written as the app writes them).
  await db.moyo.$transaction([db.moyo.studioEntry.create({ data: { eventId: 'draft-7-hold', kind: 'HOLD', available: -80, held: 80, draftId: 7, actor: 'owner' } }), db.moyo.studioAccount.update({ where: { id: 1 }, data: { available: { decrement: 80 }, held: { increment: 80 } } })])
  const all = await cr('moyo', 'refund', '100', 'MP 80', 'desk'); assert.strictEqual(all.code, 1, all.out); assert.match(all.out, /not that many credits left to pay back: 20 are there/)
  const some = await cr('moyo', 'refund', '20', 'MP 80', 'desk', 'RF 1'); assert.strictEqual(some.code, 0, some.out); assert.deepStrictEqual(await left('moyo'), [0, 80])
})

test('the statement check with part refunds of by-hand credits: the same share of the money must have gone back', async () => {
  assert.strictEqual((await cr('moyo', 'fund', '500', 'MP 90', 'desk')).code, 0); assert.strictEqual((await cr('moyo', 'refund', '200', 'MP 90', 'desk', 'RF 1')).code, 0)
  const came = `${today},ecocash,5.00,USD,MP 90,settled\n`
  const same = await statement(`${came}${today},ecocash,2.00,USD,MP 90,reversed\n`); assert.strictEqual(same.code, 0, same.out); assert.match(same.out, /200 of its 500 credits were paid back; the statement says \$?5\.00 USD arrived and \$?2\.00 went back .* the same share/)
  const own = await statement(`${came}${today},ecocash,2.00,USD,RF 1,reversed\n`); assert.strictEqual(own.code, 0, own.out)
  const less = await statement(`${came}${today},ecocash,1.00,USD,MP 90,reversed\n`); assert.strictEqual(less.code, 1, less.out); assert.match(less.out, /That is not the same share/)
  const moreBack = await statement(`${came}${today},ecocash,5.00,USD,MP 90,reversed\n`); assert.strictEqual(moreBack.code, 1, moreBack.out)
  const nothing = await statement(came); assert.strictEqual(nothing.code, 1, nothing.out); assert.match(nothing.out, /the statement shows nothing going back/)
  const never = await statement(`${today},ecocash,2.00,USD,MP 90,reversed\n`); assert.strictEqual(never.code, 1, never.out)
  // The rest is paid back under another refund number: now all of it must have gone back, in the two parts.
  assert.strictEqual((await cr('moyo', 'refund', '300', 'MP 90', 'desk', 'RF 2')).code, 0)
  const whole = await statement(`${came}${today},ecocash,2.00,USD,RF 1,reversed\n${today},ecocash,3.00,USD,RF 2,reversed\n`); assert.strictEqual(whole.code, 0, whole.out)
  const short = await statement(`${came}${today},ecocash,2.00,USD,RF 1,reversed\n`); assert.strictEqual(short.code, 1, short.out); assert.match(short.out, /Not all of it went back/)
})
