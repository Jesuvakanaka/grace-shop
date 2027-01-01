// ZP-1676 / ZP-992 / ZP-1556: one payment cannot switch on two businesses. Each business has its own database, so the rule is
// kept by the commands a person at Vyra uses (server/bills.ts, server/plans.ts, server/studio-credits.ts). This runs those
// commands as real processes, two at the same moment, against two throwaway PostgreSQL databases. Made-up data, no provider.
//   npx tsx --test --test-force-exit experiments/vs11-isolation/payment-across.test.ts
//
// Every way a payment can come in, and each pair across two businesses, is named in a test below:
//   bill | website by hand | credits by hand   x   the same   x   one after the other | at the same moment   x   typed differently
import assert from 'node:assert'
import { execFileSync, spawn } from 'node:child_process'
import path from 'node:path'
import { after, before, beforeEach, test } from 'node:test'
import { PrismaClient } from '@prisma/client'
import { periodEnd } from '@/lib/plans/bill'
import { makeBill, readBills, type Want } from '@/lib/plans/bills'
import { planDay, readPlans } from '@/lib/plans/service'
import { readBalance } from '@/lib/studio/credits'

const ROOT = path.resolve(__dirname, '../..'), ADMIN = process.env.VS11_ADMIN_URL ?? 'postgresql://grace:grace_ci_only@localhost:5432/postgres'
const DBS = { moyo: 'vs11_across_moyo', kuda: 'vs11_across_kuda', zuva: 'vs11_across_zuva' } as const
type Id = keyof typeof DBS
const BILLING = JSON.stringify({ seller: { name: 'Vyra (made up)', address: '1 Example Road, Harare' }, accounts: [{ id: 'ecocash', name: 'EcoCash', to: '077 000 0000', holder: 'Vyra Example' }, { id: 'bank', name: 'Bank', to: '000111', holder: 'Vyra Example' }], test: true })
process.env.VYRA_BILLING = BILLING
const url = (d: string) => { const u = new URL(ADMIN); u.pathname = `/${d}`; return u.toString() }
const admin = async (sql: string) => { const db = new PrismaClient({ datasources: { db: { url: ADMIN } } }); try { await db.$executeRawUnsafe(sql) } finally { await db.$disconnect() } }
const hosts = (id: Id) => ({ s: `s.${id}.example`, t: `t.${id}.example` })
const DIRECTORY = JSON.stringify((Object.keys(DBS) as Id[]).map((id) => ({ id, name: id[0].toUpperCase() + id.slice(1), office: `office.${id}.example`, websites: hosts(id), photos: `p-${id}` })))
const ENV = (billing: boolean) => { const e: NodeJS.ProcessEnv = { ...process.env, VYRA_DIRECTORY: DIRECTORY, VYRA_DB_MOYO: url(DBS.moyo), VYRA_DB_KUDA: url(DBS.kuda), VYRA_DB_ZUVA: url(DBS.zuva), GRACE_IMAGE_STORAGE: 'local' }; if (billing) e.VYRA_BILLING = BILLING; else delete e.VYRA_BILLING; return e }
const db = {} as Record<Id, PrismaClient>
const S = 'website:s', T = 'website:t', today = planDay(), month = periodEnd(today, 1)
const one = (service: string): Want => ({ kind: 'period', months: 1, websites: [{ service, tier: 'essential' }] })
const bill = (id: Id, want: Want = one(S)) => makeBill(db[id], { id, name: id, hosts: hosts(id) }, want, 'owner')
const cents = async (id: Id, number: string) => ((await readBills(db[id])).find((x) => x.number === number)!.cents / 100).toFixed(2)

/** One command of a person at Vyra, as its own process. */
function run(program: 'bills' | 'plans' | 'studio-credits', args: string[], billing = true): Promise<{ code: number; out: string }> {
  return new Promise((done) => {
    const p = spawn('npx', ['tsx', `server/${program}.ts`, ...args], { cwd: ROOT, env: ENV(billing) }); let out = ''
    p.stdout.on('data', (d) => { out += d }); p.stderr.on('data', (d) => { out += d }); p.on('close', (code) => done({ code: code ?? 1, out }))
  })
}
const paid = async (id: Id, number: string, reference: string, account = 'ecocash') => run('bills', [id, 'paid', number, await cents(id, number), 'USD', account, today, reference, 'desk'])
const until = async (id: Id, service = S) => (await readPlans(db[id])).get(service)?.paidUntil ?? null
const journal = async (id: Id) => JSON.stringify([await db[id].servicePlanChange.findMany({ orderBy: { id: 'asc' } }), await db[id].servicePlan.findMany({ orderBy: { service: 'asc' } }), await db[id].studioEntry.findMany({ orderBy: { id: 'asc' } }), await db[id].vyraBillEntry.findMany({ where: { kind: { not: 'REFUSED' } }, orderBy: { id: 'asc' } })])
const paidEntries = (id: Id) => db[id].vyraBillEntry.count({ where: { kind: 'PAID' } })
/** Holds each named bill so that no process can finish paying it until the returned function is called. Checks are not held. */
async function holdBills(ids: Id[]) {
  let open!: () => void; const gate = new Promise<void>((r) => { open = r }), held: Promise<unknown>[] = []
  for (const id of ids) { let locked!: () => void; const isLocked = new Promise<void>((r) => { locked = r }); held.push(db[id].$transaction(async (tx) => { await tx.$queryRaw`SELECT 1 FROM "VyraBill" FOR UPDATE`; locked(); await gate }, { timeout: 120_000, maxWait: 20_000 })); await isLocked }
  return async () => { open(); await Promise.all(held) }
}
const wins = (rs: { code: number }[]) => rs.filter((r) => r.code === 0).length

before(async () => {
  for (const [id, d] of Object.entries(DBS) as [Id, string][]) {
    await admin(`DROP DATABASE IF EXISTS ${d} WITH (FORCE)`); await admin(`CREATE DATABASE ${d}`)
    execFileSync('npx', ['prisma', 'migrate', 'deploy'], { cwd: ROOT, env: { ...process.env, DATABASE_URL: url(d), DIRECT_URL: url(d) }, stdio: 'pipe' })
    db[id] = new PrismaClient({ datasources: { db: { url: url(d) } } })
  }
})
after(async () => { for (const [id, d] of Object.entries(DBS) as [Id, string][]) { await db[id]?.$disconnect(); await admin(`DROP DATABASE IF EXISTS ${d} WITH (FORCE)`) } })
beforeEach(async () => {
  for (const id of Object.keys(DBS) as Id[]) {
    await db[id].$executeRawUnsafe('TRUNCATE "VyraBillEntry", "VyraBill", "ServicePlan", "ServicePlanChange", "StudioCreditRequest", "StudioEntry", "ServiceAgreement", "Website" RESTART IDENTITY CASCADE')
    await db[id].studioAccount.upsert({ where: { id: 1 }, create: { id: 1 }, update: { available: 0, held: 0 } })
    for (const [i, w] of ['s', 't'].entries()) await db[id].website.create({ data: { id: w, name: w === 's' ? 'Style' : 'Tech', sortOrder: 90 + i, openedAt: new Date(), openedBy: 'test' } })
  }
})

test('bill x bill, two businesses, the same moment: two people claim one payment; one business is switched on', async () => {
  const m = await bill('moyo'), k = await bill('kuda'), was = { moyo: await journal('moyo'), kuda: await journal('kuda') }
  // Both are held just before their paying can finish, so both have already looked at the other business.
  const release = await holdBills(['moyo', 'kuda'])
  const both = [paid('moyo', m, 'MP 12'), paid('kuda', k, 'mp12')]
  await new Promise((r) => setTimeout(r, 9_000)); await release()
  const ends = await Promise.all(both)
  assert.strictEqual(wins(ends), 1, `switched on ${wins(ends)} businesses:\n${ends.map((e) => e.out.trim()).join('\n---\n')}`)
  const winner: Id = ends[0].code === 0 ? 'moyo' : 'kuda', loser: Id = winner === 'moyo' ? 'kuda' : 'moyo', lost = ends[winner === 'moyo' ? 1 : 0]
  assert.strictEqual(await until(winner), month); assert.strictEqual(await until(loser), null); assert.strictEqual(await paidEntries(winner), 1); assert.strictEqual(await paidEntries(loser), 0)
  assert.strictEqual(await journal(loser), was[loser], 'nothing of the losing business changed'); assert.match(lost.out, new RegExp(`already [\\s\\S]* ${winner}[\\s\\S]*Nothing was switched on`))
  assert.strictEqual(await db[loser].vyraBillEntry.count({ where: { kind: 'REFUSED', reference: 'MP12' } }), 1, 'the refusal is written on the bill')
  // The same again: the winner hears "already written", the loser is refused again; nothing changes.
  const after1 = { moyo: await journal('moyo'), kuda: await journal('kuda') }
  const again = await paid(winner, winner === 'moyo' ? m : k, ' Mp 12 '); assert.strictEqual(again.code, 0); assert.match(again.out, /Already written before; nothing changed/)
  assert.strictEqual((await paid(loser, loser === 'moyo' ? m : k, 'MP12')).code, 1)
  assert.strictEqual(await journal('moyo'), after1.moyo); assert.strictEqual(await journal('kuda'), after1.kuda)
  const check = await run('bills', ['check']); assert.strictEqual(check.code, 0, check.out); assert.match(check.out, /Everything adds up/)
  // The loser pays with a payment of their own.
  assert.strictEqual((await paid(loser, loser === 'moyo' ? m : k, 'MP 99')).code, 0); assert.strictEqual(await until(loser), month)
})

test('bill x bill, two businesses, the same moment, nothing held: three rounds, never two', async () => {
  for (let round = 0; round < 3; round++) {
    const m = await bill('moyo', one(round % 2 ? S : T)), k = await bill('kuda', one(round % 2 ? S : T)), ref = `RACE ${round}`
    const ends = await Promise.all([paid('moyo', m, ref), paid('kuda', k, ref.toLowerCase().replace(' ', ''))])
    assert.strictEqual(wins(ends), 1, `round ${round}: ${wins(ends)}\n${ends.map((e) => e.out.trim()).join('\n---\n')}`)
    assert.strictEqual(await paidEntries('moyo') + await paidEntries('kuda'), 1)
    for (const id of ['moyo', 'kuda'] as Id[]) await db[id].$executeRawUnsafe('TRUNCATE "VyraBillEntry", "VyraBill", "ServicePlan", "ServicePlanChange" RESTART IDENTITY CASCADE')
  }
})

test('bill x bill, one after the other, typed differently: the second business is refused and it is written on its bill', async () => {
  const m = await bill('moyo'), k = await bill('kuda'); assert.strictEqual((await paid('moyo', m, 'MP 12')).code, 0); const was = await journal('kuda')
  for (const typed of ['mp12', ' MP  12 ']) { const r = await paid('kuda', k, typed); assert.strictEqual(r.code, 1, typed); assert.match(r.out, /already paid a bill of moyo\. Nothing was switched on/) }
  assert.strictEqual(await journal('kuda'), was); assert.strictEqual(await until('kuda'), null); assert.strictEqual(await db.kuda.vyraBillEntry.count({ where: { kind: 'REFUSED' } }), 2)
})

test('website by hand in one business, then a bill in another paid with that number: refused (nobody can say which account it came to)', async () => {
  const hand = await run('plans', ['moyo', 's', 'paid', month, 'MP 12', 'USD 15.00', 'desk'], false); assert.strictEqual(hand.code, 0, hand.out)
  const k = await bill('kuda'), was = await journal('kuda'), r = await paid('kuda', k, 'mp12')
  assert.strictEqual(r.code, 1, r.out); assert.match(r.out, /written down by hand at moyo[\s\S]*Nothing was switched on/); assert.strictEqual(await journal('kuda'), was); assert.strictEqual(await until('kuda'), null)
})

test('credits by hand in one business, then a bill in another paid with that number: refused', async () => {
  const hand = await run('studio-credits', ['moyo', 'fund', '100', 'MP 12', 'desk'], false); assert.strictEqual(hand.code, 0, hand.out); assert.strictEqual((await readBalance(db.moyo)).available, 100)
  const k = await bill('kuda'), was = await journal('kuda'), r = await paid('kuda', k, 'Mp12')
  assert.strictEqual(r.code, 1, r.out); assert.match(r.out, /written down by hand at moyo/); assert.strictEqual(await journal('kuda'), was)
})

test('a bill in one business, then by hand in another (website, credits) with that number: refused', async () => {
  const m = await bill('moyo'); assert.strictEqual((await paid('moyo', m, 'MP 12')).code, 0); const was = await journal('kuda')
  const site = await run('plans', ['kuda', 's', 'paid', month, 'mp12', 'USD 15.00', 'desk'], false); assert.strictEqual(site.code, 1, site.out); assert.match(site.out, /already paid a bill of moyo/)
  const credits = await run('studio-credits', ['kuda', 'fund', '100', ' mp 12', 'desk'], false); assert.strictEqual(credits.code, 1, credits.out); assert.match(credits.out, /already paid a bill of moyo/)
  assert.strictEqual(await journal('kuda'), was)
})

test('by hand x by hand, two businesses (website x website, website x credits, credits x credits), one after the other and at the same moment', async () => {
  const site = (id: Id, ref: string) => run('plans', [id, 's', 'paid', month, ref, 'USD 15.00', 'desk'], false), credits = (id: Id, ref: string) => run('studio-credits', [id, 'fund', '100', ref, 'desk'], false)
  assert.strictEqual((await site('moyo', 'MP 1')).code, 0); assert.strictEqual((await credits('moyo', 'MP 2')).code, 0); const was = await journal('kuda')
  for (const [r, what] of [[await site('kuda', 'mp1'), 'website after website'], [await credits('kuda', 'mp1'), 'credits after website'], [await site('kuda', 'mp2'), 'website after credits'], [await credits('kuda', 'mp 2'), 'credits after credits']] as const) { assert.strictEqual(r.code, 1, `${what}: ${r.out}`); assert.match(r.out, /written down by hand at moyo/, what) }
  assert.strictEqual(await journal('kuda'), was)
  // The same again at the first business is harmless.
  const again = await site('moyo', 'mp1'); assert.strictEqual(again.code, 0, again.out); assert.strictEqual(await db.moyo.servicePlanChange.count({ where: { kind: 'PAID' } }), 1)
  for (const [x, y, what] of [[() => site('moyo', 'MP 7'), () => site('kuda', 'mp7'), 'website x website'], [() => site('moyo', 'MP 8'), () => credits('kuda', 'mp8'), 'website x credits'], [() => credits('moyo', 'MP 9'), () => credits('kuda', 'mp9'), 'credits x credits']] as const) {
    const ends = await Promise.all([x(), y()]); assert.strictEqual(wins(ends), 1, `${what} at the same moment: ${wins(ends)}\n${ends.map((e) => e.out.trim()).join('\n---\n')}`)
  }
})

test('two different payments that happen to have the same number, into two different accounts, for two businesses: both count, and the check points at them', async () => {
  const m = await bill('moyo'), k = await bill('kuda')
  assert.strictEqual((await paid('moyo', m, 'MP 12', 'ecocash')).code, 0); const r = await paid('kuda', k, 'mp12', 'bank'); assert.strictEqual(r.code, 0, r.out)
  assert.deepStrictEqual([await until('moyo'), await until('kuda')], [month, month])
  const check = await run('bills', ['check']); assert.strictEqual(check.code, 0, check.out); assert.match(check.out, /look: [\s\S]*MP12[\s\S]*(ecocash|bank)[\s\S]*also/)
  // But not a second time into the same account.
  const k2 = await bill('kuda', one(T)), no = await paid('kuda', k2, 'MP12', 'ecocash'); assert.strictEqual(no.code, 1); assert.match(no.out, /already paid/)
})

test('separate payments, and one bill for two websites, are not in each other\'s way', async () => {
  const m = await bill('moyo', { kind: 'period', months: 1, websites: [{ service: S, tier: 'essential' }, { service: T, tier: 'essential' }] }), k = await bill('kuda')
  const ends = await Promise.all([paid('moyo', m, 'MP 20'), paid('kuda', k, 'MP 21')]); assert.strictEqual(wins(ends), 2, ends.map((e) => e.out).join('\n'))
  assert.deepStrictEqual([await until('moyo', S), await until('moyo', T), await until('kuda')], [month, month, month]); assert.strictEqual(await db.moyo.servicePlanChange.count({ where: { kind: 'PAID' } }), 2)
  const check = await run('bills', ['check']); assert.strictEqual(check.code, 0, check.out)
})

test('a business that cannot be read: nothing is switched on anywhere, and it says why without showing an address', async () => {
  const m = await bill('moyo'), was = await journal('moyo')
  const r = await new Promise<{ code: number; out: string }>((done) => { const p = spawn('npx', ['tsx', 'server/bills.ts', 'moyo', 'paid', m, '15.00', 'USD', 'ecocash', today, 'MP 12', 'desk'], { cwd: ROOT, env: { ...ENV(true), VYRA_DB_KUDA: url('vs11_across_not_there') } }); let out = ''; p.stdout.on('data', (d) => { out += d }); p.stderr.on('data', (d) => { out += d }); p.on('close', (code) => done({ code: code ?? 1, out })) })
  assert.strictEqual(r.code, 1); assert.match(r.out, /kuda could not be read[\s\S]*Nothing was switched on/); assert.doesNotMatch(r.out, /postgres|grace_ci|localhost/); assert.strictEqual(await journal('moyo'), was)
})

test('three businesses claim one payment at the same moment, each starting from another end: one wins, nobody waits for ever', async () => {
  for (let round = 0; round < 2; round++) {
    const ids: Id[] = ['moyo', 'kuda', 'zuva'], bills = await Promise.all(ids.map((id) => bill(id, one(round ? T : S)))), ref = `RING ${round}`, started = Date.now()
    const ends = await Promise.all(ids.map((id, i) => paid(id, bills[i], i === 1 ? ref.toLowerCase() : ref)))
    assert.strictEqual(wins(ends), 1, `round ${round}: ${wins(ends)}\n${ends.map((e) => e.out.trim()).join('\n---\n')}`); assert.ok(Date.now() - started < 60_000, 'no ring of waiting')
    assert.strictEqual((await Promise.all(ids.map((id) => db[id].vyraBillEntry.count({ where: { kind: 'PAID', reference: ref.replace(' ', '') } })))).reduce((n, x) => n + x, 0), 1)
  }
})

test('the person\'s program is stopped in the middle of a claim: nothing is half done, and the next claim goes through', async () => {
  const m = await bill('moyo'), k = await bill('kuda'), was = await journal('moyo'), release = await holdBills(['moyo'])
  const p = spawn('npx', ['tsx', 'server/bills.ts', 'moyo', 'paid', m, await cents('moyo', m), 'USD', 'ecocash', today, 'MP 12', 'desk'], { cwd: ROOT, env: ENV(true), detached: true })
  await new Promise((r) => setTimeout(r, 8_000)); process.kill(-p.pid!, 'SIGKILL'); await new Promise((r) => p.on('close', r)); await release()
  assert.strictEqual(await journal('moyo'), was, 'the stopped claim left nothing'); assert.strictEqual(await paidEntries('moyo'), 0)
  const r = await paid('kuda', k, 'mp12'); assert.strictEqual(r.code, 0, r.out); assert.strictEqual(await until('kuda'), month)
  const late = await paid('moyo', m, 'MP 12'); assert.strictEqual(late.code, 1); assert.match(late.out, /already paid a bill of kuda/)
})
