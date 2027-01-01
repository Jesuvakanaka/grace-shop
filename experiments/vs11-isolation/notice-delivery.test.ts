// ZP-1668: Vyra's notices sent by themselves, with a pretend sender. Two throwaway databases (two businesses), made-up
// owners and addresses; nothing leaves this machine. Needs Postgres here.
//   npx tsx --test --test-force-exit experiments/vs11-isolation/notice-delivery.test.ts
import assert from 'node:assert'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { after, before, beforeEach, test } from 'node:test'
import { PrismaClient } from '@prisma/client'
import { cleanEmail, deliverDue, isOptional, maskAddress, saveNoticeChoices, WAIT_MINUTES, type Notice, type SendResult, type Sender } from '@/lib/plans/delivery'
import { noteTold, syncMessages } from '@/lib/plans/message-store'
import { planDay } from '@/lib/plans/service'
import { addShopDays, shopDayDate } from '@/lib/shop-day'

const ROOT = path.resolve(__dirname, '../..'), ADMIN = process.env.VS11_ADMIN_URL ?? 'postgresql://grace:grace_ci_only@localhost:5432/postgres'
const DBS = { a: 'vs11_notice_a', b: 'vs11_notice_b' }, SITES = { style: 'style.example' }, OWNER = { a: 'tendai@moyo.example', b: 'rudo@kuda.example' }
const url = (d: string) => { const u = new URL(ADMIN); u.pathname = `/${d}`; return u.toString() }
const admin = async (sql: string) => { const db = new PrismaClient({ datasources: { db: { url: ADMIN } } }); try { await db.$executeRawUnsafe(sql) } finally { await db.$disconnect() } }
let a: PrismaClient, b: PrismaClient
const biz = (id: 'a' | 'b') => ({ id, websites: SITES })

/** A pretend provider: knows each business's address, delivers a key once, and does what the test tells it next. */
function provider() {
  const delivered: Notice[] = [], asked: Notice[] = [], next: (SendResult | 'throw')[] = []
  const sender: Sender = { channel: 'email', async send(n) {
    asked.push(n)
    const what = next.shift() ?? { ok: true as const }
    if (what === 'throw') throw new Error('timed out after 30 s')
    if (!what.ok) return what
    if (OWNER[n.business as 'a' | 'b'] !== n.to) return { ok: false, problem: 'This address is not of this business.' }
    if (!delivered.some((d) => d.key === n.key)) delivered.push(n)
    return what
  } }
  return { sender, delivered, asked, next }
}
const today = planDay(), at = (minutes: number) => new Date(Date.now() + minutes * 60_000)
const late = (db: PrismaClient) => db.servicePlan.create({ data: { service: 'website:style', paidUntil: shopDayDate(addShopDays(today, -2)) } })
const message = async (db: PrismaClient, kind: string) => db.ownerMessage.findFirstOrThrow({ where: { kind }, include: { attempts: { orderBy: { id: 'asc' } } } })

before(async () => {
  for (const d of Object.values(DBS)) {
    await admin(`DROP DATABASE IF EXISTS ${d} WITH (FORCE)`); await admin(`CREATE DATABASE ${d}`)
    execFileSync('npx', ['prisma', 'migrate', 'deploy'], { cwd: ROOT, env: { ...process.env, DATABASE_URL: url(d), DIRECT_URL: url(d) }, stdio: 'pipe' })
  }
  a = new PrismaClient({ datasources: { db: { url: url(DBS.a) } } }); b = new PrismaClient({ datasources: { db: { url: url(DBS.b) } } })
  for (const [db, id] of [[a, 'a'], [b, 'b']] as const) {
    await db.website.create({ data: { id: 'style', name: id === 'a' ? 'Moyo Style' : 'Kuda Style', openedAt: new Date(), openedBy: 'owner' } })
    await db.user.create({ data: { username: 'owner', password: 'x', fullName: id === 'a' ? 'Tendai Moyo' : 'Rudo Kuda', role: 'OWNER', email: OWNER[id] } })
  }
})
after(async () => { await a?.$disconnect(); await b?.$disconnect(); for (const d of Object.values(DBS)) await admin(`DROP DATABASE IF EXISTS ${d} WITH (FORCE)`) })
// A try is never removed, so each test gets its tables emptied the only way the database allows: all at once, by its owner.
beforeEach(async () => { for (const db of [a, b]) { await db.$executeRawUnsafe('TRUNCATE "OwnerMessageAttempt", "OwnerMessage", "ServicePlan", "ServicePlanChange" RESTART IDENTITY CASCADE'); await db.user.updateMany({ data: { noticesOptionalOff: false } }); await db.user.updateMany({ where: { role: 'OWNER' }, data: { active: true } }); await db.website.updateMany({ data: { openedAt: new Date(), openedBy: 'owner', createdAt: new Date() } }) }
  await a.user.updateMany({ where: { role: 'OWNER' }, data: { email: OWNER.a } }); await b.user.updateMany({ where: { role: 'OWNER' }, data: { email: OWNER.b } }) })

test('a message goes out once: a second round, and two rounds at the same moment, send nothing more', async () => {
  const p = provider(); await late(a)
  assert.deepStrictEqual(await deliverDue(a, biz('a'), p.sender), { sent: 1, failed: 0, unknown: 0, skipped: 0, escalated: 0, waiting: 0, busy: 0 })
  assert.strictEqual(p.delivered.length, 1); assert.strictEqual(p.delivered[0].to, OWNER.a); assert.strictEqual(p.delivered[0].business, 'a'); assert.match(p.delivered[0].subject, /Moyo Style: payment is late/); assert.match(p.delivered[0].text, /^Hello Tendai, this is Vyra\./)
  assert.strictEqual((await deliverDue(a, biz('a'), p.sender)).sent, 0); assert.strictEqual(p.asked.length, 1)
  const m = await message(a, 'late'); assert.ok(m.sentAt); assert.strictEqual(m.sentBy, 'automatic (email)'); assert.deepStrictEqual(m.attempts.map((x) => [x.outcome, x.recipient, x.channel]), [['SENT', 't***@moyo.example', 'email']])
  // The same at the same moment, for the other business: eight rounds, one delivery.
  await late(b); const q = provider()
  const rounds = await Promise.all(Array.from({ length: 8 }, () => deliverDue(b, biz('b'), q.sender)))
  assert.strictEqual(rounds.reduce((n, r) => n + r.sent, 0), 1); assert.strictEqual(q.asked.length, 1, 'the provider was asked once'); assert.strictEqual(q.delivered.length, 1)
  assert.strictEqual(await b.ownerMessageAttempt.count(), 1)
})

test('the same event written down many times is one message and one delivery', async () => {
  const p = provider(); await late(a)
  await Promise.all(Array.from({ length: 10 }, () => syncMessages(a, SITES)))
  assert.strictEqual(await a.ownerMessage.count({ where: { kind: 'late' } }), 1)
  await deliverDue(a, biz('a'), p.sender); await syncMessages(a, SITES); await deliverDue(a, biz('a'), p.sender)
  assert.strictEqual(p.delivered.length, 1); assert.strictEqual(p.delivered[0].key, `a:website:style:late:${addShopDays(today, -2)}`, 'every try of one message carries one key, so a provider can also refuse a second copy')
})

test('sending fails: tried again after 15 minutes, 1 hour and not before; after the third failure a person must call', async () => {
  const p = provider(); await late(a); const fail = { ok: false as const, problem: 'mailbox full' }
  p.next.push(fail); assert.deepStrictEqual(await deliverDue(a, biz('a'), p.sender, at(0)), { sent: 0, failed: 1, unknown: 0, skipped: 0, escalated: 0, waiting: 0, busy: 0 })
  assert.strictEqual((await deliverDue(a, biz('a'), p.sender, at(WAIT_MINUTES[0] - 1))).waiting, 1); assert.strictEqual(p.asked.length, 1, 'not asked again before its time')
  p.next.push(fail); assert.strictEqual((await deliverDue(a, biz('a'), p.sender, at(WAIT_MINUTES[0] + 1))).failed, 1)
  assert.strictEqual((await deliverDue(a, biz('a'), p.sender, at(WAIT_MINUTES[0] + WAIT_MINUTES[1] - 1))).waiting, 1)
  p.next.push(fail); assert.deepStrictEqual(await deliverDue(a, biz('a'), p.sender, at(WAIT_MINUTES[0] + WAIT_MINUTES[1] + 2)), { sent: 0, failed: 1, unknown: 0, skipped: 0, escalated: 1, waiting: 0, busy: 0 })
  const m = await message(a, 'late')
  assert.strictEqual(m.tries, 3); assert.strictEqual(m.escalatedWhy, 'Sending failed 3 times. Call the owner.'); assert.strictEqual(m.sentAt, null); assert.deepStrictEqual(m.attempts.map((x) => [x.outcome, x.problem]), [['FAILED', 'mailbox full'], ['FAILED', 'mailbox full'], ['FAILED', 'mailbox full']])
  // Handed over: the program does not try again, however often it runs, and the provider would now say yes.
  for (const later of [600, 6000]) assert.deepStrictEqual(await deliverDue(a, biz('a'), p.sender, at(later)), { sent: 0, failed: 0, unknown: 0, skipped: 0, escalated: 0, waiting: 0, busy: 0 })
  assert.strictEqual(p.asked.length, 3); assert.strictEqual(p.delivered.length, 0)
  // The person who called writes it down; that ends it.
  await noteTold(a, m.id, 'sent', 'chipo'); assert.strictEqual((await message(a, 'late')).sentBy, 'chipo')
})

test('sending fails once and then works: delivered once, and both tries are written down', async () => {
  const p = provider(); await late(a)
  p.next.push({ ok: false, problem: 'provider busy' }); await deliverDue(a, biz('a'), p.sender, at(0))
  assert.strictEqual((await deliverDue(a, biz('a'), p.sender, at(WAIT_MINUTES[0] + 1))).sent, 1)
  const m = await message(a, 'late'); assert.deepStrictEqual(m.attempts.map((x) => x.outcome), ['FAILED', 'SENT']); assert.ok(m.sentAt); assert.strictEqual(m.nextTryAt, null); assert.strictEqual(p.delivered.length, 1)
})

test('no answer from the sender: it may have arrived, so it is never sent again by itself; a person checks', async () => {
  const p = provider(); await late(a)
  p.next.push('throw'); assert.deepStrictEqual(await deliverDue(a, biz('a'), p.sender, at(0)), { sent: 0, failed: 0, unknown: 1, skipped: 0, escalated: 1, waiting: 0, busy: 0 })
  for (const later of [20, 300, 3000]) await deliverDue(a, biz('a'), p.sender, at(later))
  assert.strictEqual(p.asked.length, 1, 'asked once, although the provider would now deliver')
  const m = await message(a, 'late'); assert.deepStrictEqual(m.attempts.map((x) => [x.outcome, x.problem]), [['UNKNOWN', 'timed out after 30 s']]); assert.match(m.escalatedWhy!, /may have arrived/); assert.strictEqual(m.tries, 0, 'not counted as a failure')
  // A "no answer" reported by the provider itself, and one left by an older run, are treated the same.
  await a.$executeRawUnsafe('TRUNCATE "OwnerMessageAttempt", "OwnerMessage" RESTART IDENTITY CASCADE')
  p.next.push({ ok: false, problem: 'gateway timeout', unknown: true }); assert.strictEqual((await deliverDue(a, biz('a'), p.sender, at(0))).unknown, 1)
  await a.ownerMessage.updateMany({ data: { escalatedAt: null, escalatedWhy: null } }) // as if the hand-over had been lost
  assert.deepStrictEqual(await deliverDue(a, biz('a'), p.sender, at(30)), { sent: 0, failed: 0, unknown: 0, skipped: 0, escalated: 1, waiting: 0, busy: 0 }); assert.strictEqual(p.asked.length, 2)
})

test('the owner says no to what is only helpful: that stays in the app; what they must know still goes', async () => {
  assert.ok(isOptional('private') && isOptional('visits') && isOptional('storage')); for (const k of ['soon', 'stopping', 'late', 'offline', 'kept', 'review', 'paid', 'back', 'credits', 'support']) assert.ok(!isOptional(k), k)
  const owner = await a.user.findFirstOrThrow({ where: { role: 'OWNER' } })
  // A website private for 31 days: "can we help?" is only helpful.
  await a.website.updateMany({ data: { openedAt: null, openedBy: null, createdAt: new Date(Date.now() - 31 * 86_400_000) } })
  assert.deepStrictEqual(await saveNoticeChoices(a, owner.id, { optionalOff: true }), { email: OWNER.a, optionalOff: true })
  const p = provider(); assert.deepStrictEqual(await deliverDue(a, biz('a'), p.sender), { sent: 0, failed: 0, unknown: 0, skipped: 1, escalated: 0, waiting: 0, busy: 0 })
  const tip = await message(a, 'private'); assert.ok(tip.skippedAt); assert.strictEqual(tip.sentAt, null); assert.strictEqual(tip.attempts.length, 0); assert.strictEqual(p.asked.length, 0)
  assert.strictEqual(await a.ownerMessage.count({ where: { kind: 'private', seenAt: null } }), 1, 'it is still in the app')
  // Saying yes again later does not send what was left out.
  await saveNoticeChoices(a, owner.id, { optionalOff: false }); assert.strictEqual((await deliverDue(a, biz('a'), p.sender)).sent, 0)
  // What they must know goes, whatever they chose.
  await a.website.updateMany({ data: { openedAt: new Date(), openedBy: 'owner' } }); await saveNoticeChoices(a, owner.id, { optionalOff: true }); await late(a)
  assert.strictEqual((await deliverDue(a, biz('a'), p.sender)).sent, 1); assert.match(p.delivered[0].subject, /payment is late/)
  // The other owner, who did not say no, gets the helpful one.
  await b.website.updateMany({ data: { openedAt: null, openedBy: null, createdAt: new Date(Date.now() - 31 * 86_400_000) } })
  const q = provider(); assert.strictEqual((await deliverDue(b, biz('b'), q.sender)).sent, 1); assert.match(q.delivered[0].subject, /still private/)
})

test('the wrong business: each owner gets only their own, and an address that is not of the business named is refused', async () => {
  const p = provider(); await late(a); await late(b)
  await deliverDue(a, biz('a'), p.sender); assert.deepStrictEqual(p.delivered.map((n) => [n.business, n.to]), [['a', OWNER.a]]); assert.doesNotMatch(p.delivered[0].text, /Kuda|Rudo/)
  assert.strictEqual(await b.ownerMessageAttempt.count(), 0, 'nothing happened at the other business')
  // Somebody runs B's database under A's name by mistake: the provider knows no such address for A.
  const r = await deliverDue(b, biz('a'), p.sender); assert.strictEqual(r.sent, 0); assert.strictEqual(r.failed, 1)
  assert.strictEqual(p.delivered.length, 1, 'nothing went to the wrong person'); assert.strictEqual((await message(b, 'late')).attempts[0].problem, 'This address is not of this business.')
})

test('no address, or no owner: nothing is tried, and a person is told why', async () => {
  const p = provider(); await late(a); const owner = await a.user.findFirstOrThrow({ where: { role: 'OWNER' } })
  assert.deepStrictEqual(await saveNoticeChoices(a, owner.id, { email: '' }), { email: null, optionalOff: false })
  assert.strictEqual((await deliverDue(a, biz('a'), p.sender)).escalated, 1); assert.strictEqual((await message(a, 'late')).escalatedWhy, 'The owner has given no email address.'); assert.strictEqual(p.asked.length, 0)
  await late(b); await b.user.updateMany({ where: { role: 'OWNER' }, data: { active: false } })
  await deliverDue(b, biz('b'), p.sender); assert.strictEqual((await message(b, 'late')).escalatedWhy, 'This business has no owner who can sign in.'); assert.strictEqual(p.asked.length, 0)
  for (const bad of ['tendai', 'a@b', 'a b@c.example', 'x@y.example, z@evil.example', 'x@y.example\nBcc: z@evil.example', `${'a'.repeat(70)}@y.example`, 5]) { assert.strictEqual(cleanEmail(bad), null, String(bad)); await assert.rejects(saveNoticeChoices(a, owner.id, { email: bad }), /email address/) }
  assert.strictEqual(cleanEmail('  Tendai@Moyo.Example '), 'tendai@moyo.example'); assert.strictEqual(maskAddress('tendai@moyo.example'), 't***@moyo.example')
})

test('what stopped being true is not sent: paid before the reminder went out', async () => {
  const p = provider(); await late(a)
  p.next.push({ ok: false, problem: 'provider busy' }); await deliverDue(a, biz('a'), p.sender, at(0))
  await a.servicePlan.updateMany({ data: { paidUntil: shopDayDate(addShopDays(today, 30)) } })
  assert.deepStrictEqual(await deliverDue(a, biz('a'), p.sender, at(WAIT_MINUTES[0] + 1)), { sent: 0, failed: 0, unknown: 0, skipped: 0, escalated: 0, waiting: 0, busy: 0 })
  assert.strictEqual(p.delivered.length, 0); assert.strictEqual((await message(a, 'late')).sentAt, null)
})

test('somebody from Vyra came in: the owner is told, also one who wants only what they must know', async () => {
  const p = provider(); await a.user.updateMany({ where: { role: 'OWNER' }, data: { noticesOptionalOff: true } })
  await a.ownerMessage.create({ data: { key: 'support:visit:7', kind: 'support', title: 'Somebody from Vyra came in to help', text: 'Chipo from Vyra opened your shop to help.' } })
  assert.strictEqual((await deliverDue(a, biz('a'), p.sender)).sent, 1); assert.match(p.delivered[0].subject, /came in to help/)
})

test('a try is never changed or removed, a message has one delivery at most, and no whole address is kept', async () => {
  const p = provider(); await late(a); await deliverDue(a, biz('a'), p.sender); const m = await message(a, 'late')
  await assert.rejects(a.ownerMessageAttempt.updateMany({ data: { outcome: 'FAILED', problem: 'x' } }), /never changed or removed/)
  await assert.rejects(a.ownerMessageAttempt.deleteMany(), /never changed or removed/)
  await assert.rejects(a.ownerMessageAttempt.create({ data: { messageId: m.id, channel: 'email', recipient: 't***@moyo.example', outcome: 'SENT', by: 'test' } }), /Unique constraint/)
  await assert.rejects(a.ownerMessage.delete({ where: { id: m.id } }), /Foreign key|violat/i)
  const kept = JSON.stringify(await a.ownerMessageAttempt.findMany()); assert.doesNotMatch(kept, /tendai@/)
})
