// ZP-1668: Vyra's notices sent by themselves, with a pretend sender. Two throwaway databases (two businesses), made-up
// owners and addresses; nothing leaves this machine. Needs Postgres here.
//   npx tsx --test --test-force-exit experiments/vs11-isolation/notice-delivery.test.ts
import assert from 'node:assert'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { after, before, beforeEach, test } from 'node:test'
import { PrismaClient } from '@prisma/client'
import { CLAIM_MINUTES, cleanEmail, deliverDue, isOptional, maskAddress, PROBLEMS, problemCode, saveNoticeChoices, WAIT_MINUTES, type Notice, type SendResult, type Sender } from '@/lib/plans/delivery'
import { handList } from '@/lib/plans/hand-list'
import { noteTold, syncMessages } from '@/lib/plans/message-store'
import { safeWords } from '@/lib/plans/safe-words'
import { comeIn } from '@/lib/support/service'
import { tellOfVisits } from '@/lib/support/visit-notice'
import { codeAt, newSecret, stepAt } from '@/lib/one-time-code'
import { hashSync } from 'bcryptjs'
import { planDay } from '@/lib/plans/service'
import { addShopDays, shopDayDate } from '@/lib/shop-day'

const ROOT = path.resolve(__dirname, '../..'), ADMIN = process.env.VS11_ADMIN_URL ?? 'postgresql://grace:grace_ci_only@localhost:5432/postgres'
const DBS = { a: 'vs11_notice_a', b: 'vs11_notice_b' }, SITES = { style: 'style.example' }, OWNER = { a: 'tendai@moyo.example', b: 'rudo@kuda.example' }
const url = (d: string) => { const u = new URL(ADMIN); u.pathname = `/${d}`; return u.toString() }
const admin = async (sql: string) => { const db = new PrismaClient({ datasources: { db: { url: ADMIN } } }); try { await db.$executeRawUnsafe(sql) } finally { await db.$disconnect() } }
let a: PrismaClient, b: PrismaClient
const biz = (id: 'a' | 'b') => ({ id, websites: SITES })

/** A pretend provider: knows each business's address, delivers a key once, and does what the test tells it next. With `canSay`, it can be asked whether a key arrived. */
function provider(canSay = false) {
  const delivered: Notice[] = [], asked: Notice[] = [], next: (SendResult | 'throw' | 'lost-answer' | 'slow' | 'garbage')[] = [], checked: string[] = [], say: ('unknown' | 'throw')[] = []
  const sender: Sender = { channel: 'email', async send(n) {
    asked.push(n)
    const what = next.shift() ?? { ok: true as const }
    if (what === 'throw') throw new Error(`timed out after 30 s writing to ${n.to}`)
    if (what === 'slow') await new Promise((r) => setTimeout(r, 400))
    if (what === 'garbage') return 'accepted?' as never
    if (what !== 'lost-answer' && what !== 'slow' && !what.ok) return what
    if (OWNER[n.business as 'a' | 'b'] !== n.to) return { ok: false, code: 'wrong-business' }
    if (!delivered.some((d) => d.key === n.key)) delivered.push(n)
    if (what === 'lost-answer') throw new Error(`connection closed after ${n.to} was accepted`)
    return { ok: true }
  } }
  if (canSay) sender.check = async (n) => { checked.push(`${n.business} ${n.key}`); const s = say.shift(); if (s === 'throw') throw new Error('status page down'); return s ?? (delivered.some((d) => d.key === n.key && d.business === n.business) ? 'delivered' : 'not-delivered') }
  return { sender, delivered, asked, next, checked, say }
}
const today = planDay(), at = (minutes: number) => new Date(Date.now() + minutes * 60_000)
const late = (db: PrismaClient) => db.servicePlan.create({ data: { service: 'website:style', paidUntil: shopDayDate(addShopDays(today, -2)) } })
/** The tries with their ends; the line written before each asking ('STARTED') is left out. */
const ends = <T extends { outcome: string }>(m: { attempts: T[] }): T[] => m.attempts.filter((x) => x.outcome !== 'STARTED')
const message = async (db: PrismaClient, kind: string) => db.ownerMessage.findFirstOrThrow({ where: { kind }, include: { attempts: { orderBy: { id: 'asc' } } } })

before(async () => {
  for (const d of Object.values(DBS)) {
    await admin(`DROP DATABASE IF EXISTS ${d} WITH (FORCE)`); await admin(`CREATE DATABASE ${d}`)
    execFileSync('npx', ['prisma', 'migrate', 'deploy'], { cwd: ROOT, env: { ...process.env, DATABASE_URL: url(d), DIRECT_URL: url(d) }, stdio: 'pipe' })
  }
  a = new PrismaClient({ datasources: { db: { url: url(DBS.a) } } }); b = new PrismaClient({ datasources: { db: { url: url(DBS.b) } } })
  for (const [db, id] of [[a, 'a'], [b, 'b']] as const) {
    await db.website.create({ data: { id: 'style', name: id === 'a' ? 'Moyo Style' : 'Kuda Style', openedAt: new Date(), openedBy: 'owner' } })
    await db.user.create({ data: { username: 'owner', password: 'x', fullName: id === 'a' ? 'Tendai Moyo' : 'Rudo Kuda', role: 'OWNER', email: OWNER[id], phone: id === 'a' ? '+263771234567' : '+263772222222' } })
  }
})
after(async () => { await a?.$disconnect(); await b?.$disconnect(); for (const d of Object.values(DBS)) await admin(`DROP DATABASE IF EXISTS ${d} WITH (FORCE)`) })
// A try is never removed, so each test gets its tables emptied the only way the database allows: all at once, by its owner.
beforeEach(async () => { for (const db of [a, b]) { await db.$executeRawUnsafe('TRUNCATE "OwnerMessageAttempt", "OwnerMessage", "ServicePlan", "ServicePlanChange", "SupportChange", "SupportVisit", "SupportAccess" RESTART IDENTITY CASCADE'); await db.user.updateMany({ data: { noticesOptionalOff: false } }); await db.user.updateMany({ where: { role: 'OWNER' }, data: { active: true } }); await db.website.updateMany({ data: { openedAt: new Date(), openedBy: 'owner', createdAt: new Date() } }) }
  await a.user.updateMany({ where: { role: 'OWNER' }, data: { email: OWNER.a } }); await b.user.updateMany({ where: { role: 'OWNER' }, data: { email: OWNER.b } }) })

test('a message goes out once: a second round, and two rounds at the same moment, send nothing more', async () => {
  const p = provider(); await late(a)
  assert.deepStrictEqual(await deliverDue(a, biz('a'), p.sender), { sent: 1, confirmed: 0, failed: 0, unknown: 0, skipped: 0, escalated: 0, waiting: 0, busy: 0 })
  assert.strictEqual(p.delivered.length, 1); assert.strictEqual(p.delivered[0].to, OWNER.a); assert.strictEqual(p.delivered[0].business, 'a'); assert.match(p.delivered[0].subject, /Moyo Style: payment is late/); assert.match(p.delivered[0].text, /^Hello Tendai, this is Vyra\./)
  assert.strictEqual((await deliverDue(a, biz('a'), p.sender)).sent, 0); assert.strictEqual(p.asked.length, 1)
  const m = await message(a, 'late'); assert.ok(m.sentAt); assert.strictEqual(m.sentBy, 'automatic (email)'); assert.deepStrictEqual(ends(m).map((x) => [x.outcome, x.recipient, x.channel]), [['SENT', 't***@moyo.example', 'email']])
  // The same at the same moment, for the other business: eight rounds, one delivery.
  await late(b); const q = provider()
  const rounds = await Promise.all(Array.from({ length: 8 }, () => deliverDue(b, biz('b'), q.sender)))
  assert.strictEqual(rounds.reduce((n, r) => n + r.sent, 0), 1); assert.strictEqual(q.asked.length, 1, 'the provider was asked once'); assert.strictEqual(q.delivered.length, 1)
  assert.strictEqual(await b.ownerMessageAttempt.count({ where: { outcome: 'SENT' } }), 1); assert.strictEqual(await b.ownerMessageAttempt.count(), 2, 'one line before asking, one for the end')
})

test('the same event written down many times is one message and one delivery', async () => {
  const p = provider(); await late(a)
  await Promise.all(Array.from({ length: 10 }, () => syncMessages(a, SITES)))
  assert.strictEqual(await a.ownerMessage.count({ where: { kind: 'late' } }), 1)
  await deliverDue(a, biz('a'), p.sender); await syncMessages(a, SITES); await deliverDue(a, biz('a'), p.sender)
  assert.strictEqual(p.delivered.length, 1); assert.strictEqual(p.delivered[0].key, `a:website:style:late:${addShopDays(today, -2)}`, 'every try of one message carries one key, so a provider can also refuse a second copy')
})

test('sending fails: tried again after 15 minutes, 1 hour and not before; after the third failure a person must call', async () => {
  const p = provider(); await late(a); const fail = { ok: false as const, code: 'refused' as const }
  p.next.push(fail); assert.deepStrictEqual(await deliverDue(a, biz('a'), p.sender, at(0)), { sent: 0, confirmed: 0, failed: 1, unknown: 0, skipped: 0, escalated: 0, waiting: 0, busy: 0 })
  assert.strictEqual((await deliverDue(a, biz('a'), p.sender, at(WAIT_MINUTES[0] - 1))).waiting, 1); assert.strictEqual(p.asked.length, 1, 'not asked again before its time')
  p.next.push(fail); assert.strictEqual((await deliverDue(a, biz('a'), p.sender, at(WAIT_MINUTES[0] + 1))).failed, 1)
  assert.strictEqual((await deliverDue(a, biz('a'), p.sender, at(WAIT_MINUTES[0] + WAIT_MINUTES[1] - 1))).waiting, 1)
  p.next.push(fail); assert.deepStrictEqual(await deliverDue(a, biz('a'), p.sender, at(WAIT_MINUTES[0] + WAIT_MINUTES[1] + 2)), { sent: 0, confirmed: 0, failed: 1, unknown: 0, skipped: 0, escalated: 1, waiting: 0, busy: 0 })
  const m = await message(a, 'late')
  assert.strictEqual(m.tries, 3); assert.strictEqual(m.escalatedWhy, 'Sending failed 3 times. Call the owner.'); assert.strictEqual(m.sentAt, null); assert.deepStrictEqual(ends(m).map((x) => [x.outcome, x.problem]), [['FAILED', 'refused'], ['FAILED', 'refused'], ['FAILED', 'refused']])
  // Handed over: the program does not try again, however often it runs, and the provider would now say yes.
  for (const later of [600, 6000]) assert.deepStrictEqual(await deliverDue(a, biz('a'), p.sender, at(later)), { sent: 0, confirmed: 0, failed: 0, unknown: 0, skipped: 0, escalated: 0, waiting: 0, busy: 0 })
  assert.strictEqual(p.asked.length, 3); assert.strictEqual(p.delivered.length, 0)
  // The person who called writes it down; that ends it.
  await noteTold(a, m.id, 'sent', 'chipo'); assert.strictEqual((await message(a, 'late')).sentBy, 'chipo')
})

test('sending fails once and then works: delivered once, and both tries are written down', async () => {
  const p = provider(); await late(a)
  p.next.push({ ok: false, code: 'busy' }); await deliverDue(a, biz('a'), p.sender, at(0))
  assert.strictEqual((await deliverDue(a, biz('a'), p.sender, at(WAIT_MINUTES[0] + 1))).sent, 1)
  const m = await message(a, 'late'); assert.deepStrictEqual(ends(m).map((x) => x.outcome), ['FAILED', 'SENT']); assert.ok(m.sentAt); assert.strictEqual(m.nextTryAt, null); assert.strictEqual(p.delivered.length, 1)
})

test('no answer from the sender: it may have arrived, so it is never sent again by itself; a person checks', async () => {
  const p = provider(); await late(a)
  p.next.push('throw'); assert.deepStrictEqual(await deliverDue(a, biz('a'), p.sender, at(0)), { sent: 0, confirmed: 0, failed: 0, unknown: 1, skipped: 0, escalated: 1, waiting: 0, busy: 0 })
  for (const later of [20, 300, 3000]) await deliverDue(a, biz('a'), p.sender, at(later))
  assert.strictEqual(p.asked.length, 1, 'asked once, although the provider would now deliver')
  const m = await message(a, 'late'); assert.deepStrictEqual(ends(m).map((x) => [x.outcome, x.problem]), [['UNKNOWN', 'no-answer']]); assert.match(m.escalatedWhy!, /may have arrived/); assert.strictEqual(m.tries, 0, 'not counted as a failure')
  // A "no answer" reported by the provider itself, and one left by an older run, are treated the same.
  await a.$executeRawUnsafe('TRUNCATE "OwnerMessageAttempt", "OwnerMessage" RESTART IDENTITY CASCADE')
  p.next.push({ ok: false, code: 'no-answer', unknown: true }); assert.strictEqual((await deliverDue(a, biz('a'), p.sender, at(0))).unknown, 1)
  await a.ownerMessage.updateMany({ data: { escalatedAt: null, escalatedWhy: null } }) // as if the hand-over had been lost
  assert.deepStrictEqual(await deliverDue(a, biz('a'), p.sender, at(30)), { sent: 0, confirmed: 0, failed: 0, unknown: 0, skipped: 0, escalated: 1, waiting: 0, busy: 0 }); assert.strictEqual(p.asked.length, 2)
})

test('the owner says no to what is only helpful: that stays in the app; what they must know still goes', async () => {
  assert.ok(isOptional('private') && isOptional('visits') && isOptional('storage')); for (const k of ['soon', 'stopping', 'late', 'offline', 'kept', 'review', 'paid', 'back', 'credits', 'support']) assert.ok(!isOptional(k), k)
  const owner = await a.user.findFirstOrThrow({ where: { role: 'OWNER' } })
  // A website private for 31 days: "can we help?" is only helpful.
  await a.website.updateMany({ data: { openedAt: null, openedBy: null, createdAt: new Date(Date.now() - 31 * 86_400_000) } })
  assert.deepStrictEqual(await saveNoticeChoices(a, owner.id, { optionalOff: true }), { email: OWNER.a, optionalOff: true })
  const p = provider(); assert.deepStrictEqual(await deliverDue(a, biz('a'), p.sender), { sent: 0, confirmed: 0, failed: 0, unknown: 0, skipped: 1, escalated: 0, waiting: 0, busy: 0 })
  const tip = await message(a, 'private'); assert.ok(tip.skippedAt); assert.strictEqual(tip.sentAt, null); assert.strictEqual(tip.attempts.length, 0); assert.strictEqual(p.asked.length, 0)
  assert.strictEqual(await a.ownerMessage.count({ where: { kind: 'private', seenAt: null } }), 1, 'it is still in the app')
  // Their choice as it is NOW decides: saying yes again sends what is still true, once.
  await saveNoticeChoices(a, owner.id, { optionalOff: false }); assert.strictEqual((await deliverDue(a, biz('a'), p.sender)).sent, 1); assert.strictEqual((await deliverDue(a, biz('a'), p.sender)).sent, 0); assert.match(p.delivered[0].subject, /still private/)
  // What they must know goes, whatever they chose.
  await a.website.updateMany({ data: { openedAt: new Date(), openedBy: 'owner' } }); await saveNoticeChoices(a, owner.id, { optionalOff: true }); await late(a)
  assert.strictEqual((await deliverDue(a, biz('a'), p.sender)).sent, 1); assert.match(p.delivered.at(-1)!.subject, /payment is late/)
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
  assert.strictEqual(p.delivered.length, 1, 'nothing went to the wrong person'); assert.strictEqual((await message(b, 'late')).attempts.at(-1)!.problem, 'wrong-business')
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
  p.next.push({ ok: false, code: 'busy' }); await deliverDue(a, biz('a'), p.sender, at(0))
  await a.servicePlan.updateMany({ data: { paidUntil: shopDayDate(addShopDays(today, 30)) } })
  assert.deepStrictEqual(await deliverDue(a, biz('a'), p.sender, at(WAIT_MINUTES[0] + 1)), { sent: 0, confirmed: 0, failed: 0, unknown: 0, skipped: 0, escalated: 0, waiting: 0, busy: 0 })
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

// ─── Checkpoint 19: the four faults of the checkpoint 18 review, and what else breaks the same way ──────────────────────────

const PRIVATE_31 = { openedAt: null, openedBy: null, createdAt: new Date(Date.now() - 31 * 86_400_000) }
const list = async (db: PrismaClient, id: 'a' | 'b', now?: Date) => { const l = await handList(db, { ...biz(id), name: id === 'a' ? 'Moyo' : 'Kuda' }, now); return { count: l.count, text: l.lines.join('\n') } }
/** The database refuses one kind of write until the returned function is called: "the disk was full for a moment". */
async function refuse(db: PrismaClient, table: string, when = '') {
  await db.$executeRawUnsafe(`CREATE OR REPLACE FUNCTION "t_refuse"() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'disk full'; END; $$ LANGUAGE plpgsql`)
  await db.$executeRawUnsafe(`CREATE TRIGGER "t_refuse" BEFORE INSERT ON "${table}" FOR EACH ROW ${when ? `WHEN (${when})` : ''} EXECUTE FUNCTION "t_refuse"()`)
  return () => db.$executeRawUnsafe(`DROP TRIGGER "t_refuse" ON "${table}"`)
}

test('the owner said no: the list a person sends from leaves it out too, before and after a sending round; yes again brings it back', async () => {
  const owner = await a.user.findFirstOrThrow({ where: { role: 'OWNER' } })
  await saveNoticeChoices(a, owner.id, { optionalOff: true }); await a.website.updateMany({ data: PRIVATE_31 }); await b.website.updateMany({ data: PRIVATE_31 })
  // The reviewer's order: the list is made before any sending round has looked at the new reminder.
  let l = await list(a, 'a'); assert.strictEqual(l.count, 0); assert.doesNotMatch(l.text, /wa\.me|still private/)
  assert.strictEqual(await a.ownerMessage.count({ where: { kind: 'private' } }), 1, 'it is in the app')
  const p = provider(); assert.strictEqual((await deliverDue(a, biz('a'), p.sender)).skipped, 1); assert.strictEqual(p.asked.length, 0); assert.strictEqual((await list(a, 'a')).count, 0)
  // The other business did not say no: it is on its own list.
  const other = await list(b, 'b'); assert.strictEqual(other.count, 1); assert.match(other.text, /Kuda Style has been private/); assert.match(other.text, /wa\.me\/263772222222/); assert.doesNotMatch(other.text, /Moyo|771234567/)
  // What they must know is on both ways, whatever they chose.
  await a.website.updateMany({ data: { openedAt: new Date(), openedBy: 'owner' } }); await late(a)
  l = await list(a, 'a'); assert.strictEqual(l.count, 1); assert.match(l.text, /payment is late|is late/i); assert.match(l.text, /wa\.me\/263771234567/)
  assert.strictEqual((await deliverDue(a, biz('a'), p.sender)).sent, 1)
  // They say no AFTER a helpful one was already waiting for its second try: it stops there.
  await a.$executeRawUnsafe('TRUNCATE "OwnerMessageAttempt", "OwnerMessage", "ServicePlan" RESTART IDENTITY CASCADE'); await a.website.updateMany({ data: PRIVATE_31 }); await saveNoticeChoices(a, owner.id, { optionalOff: false })
  p.next.push({ ok: false, code: 'busy' }); assert.strictEqual((await deliverDue(a, biz('a'), p.sender, at(0))).failed, 1); assert.strictEqual((await list(a, 'a')).count, 1)
  await saveNoticeChoices(a, owner.id, { optionalOff: true }); const asked = p.asked.length
  assert.deepStrictEqual(await deliverDue(a, biz('a'), p.sender, at(WAIT_MINUTES[0] + 1)), { sent: 0, confirmed: 0, failed: 0, unknown: 0, skipped: 1, escalated: 0, waiting: 0, busy: 0 }); assert.strictEqual(p.asked.length, asked); assert.strictEqual((await list(a, 'a')).count, 0)
  await saveNoticeChoices(a, owner.id, { optionalOff: false }); assert.strictEqual((await list(a, 'a')).count, 1); assert.strictEqual((await deliverDue(a, biz('a'), p.sender, at(WAIT_MINUTES[0] + 2))).sent, 1)
})

test('sent, but writing it down failed: the next round asks the sender and sends nothing again', async () => {
  const p = provider(true); await late(a)
  const allow = await refuse(a, 'OwnerMessageAttempt', `NEW."outcome" = 'SENT'`)
  await assert.rejects(deliverDue(a, biz('a'), p.sender, at(0))); await allow()
  let m = await message(a, 'late'); assert.deepStrictEqual(m.attempts.map((x) => x.outcome), ['STARTED'], 'the try was written down before the sender was asked'); assert.strictEqual(m.sentAt, null); assert.strictEqual(m.claimedUntil, null, 'let go for the next round')
  assert.deepStrictEqual(await deliverDue(a, biz('a'), p.sender, at(1)), { sent: 0, confirmed: 1, failed: 0, unknown: 0, skipped: 0, escalated: 0, waiting: 0, busy: 0 })
  assert.strictEqual(p.asked.length, 1, 'the sender was asked to send once'); assert.deepStrictEqual(p.checked, [`a a:website:style:late:${addShopDays(today, -2)}`])
  m = await message(a, 'late'); assert.ok(m.sentAt); assert.deepStrictEqual(m.attempts.map((x) => [x.outcome, x.by]), [['STARTED', 'automatic'], ['SENT', 'automatic (asked the sender)']])
  for (const later of [30, 3000]) await deliverDue(a, biz('a'), p.sender, at(later)); assert.strictEqual(p.asked.length, 1); assert.strictEqual(p.delivered.length, 1)
})

test('the same, with a sender that cannot be asked: never sent again by itself; a person checks and ends it', async () => {
  const p = provider(false); await late(a)
  const allow = await refuse(a, 'OwnerMessageAttempt', `NEW."outcome" = 'SENT'`)
  await assert.rejects(deliverDue(a, biz('a'), p.sender, at(0))); await allow()
  assert.deepStrictEqual(await deliverDue(a, biz('a'), p.sender, at(1)), { sent: 0, confirmed: 0, failed: 0, unknown: 0, skipped: 0, escalated: 1, waiting: 0, busy: 0 })
  for (const later of [30, 3000]) await deliverDue(a, biz('a'), p.sender, at(later)); assert.strictEqual(p.asked.length, 1)
  const m = await message(a, 'late'); assert.match(m.escalatedWhy!, /never written down: it may have arrived/); const l = await list(a, 'a'); assert.match(l.text, /A PERSON MUST TAKE OVER: A try was started/)
  await noteTold(a, m.id, 'sent', 'chipo'); assert.strictEqual((await list(a, 'a')).count, 0)
})

test('the writing fails before the sender is asked: nothing is sent at all', async () => {
  const p = provider(true); await late(a)
  const allow = await refuse(a, 'OwnerMessageAttempt')
  await assert.rejects(deliverDue(a, biz('a'), p.sender, at(0))); await allow()
  assert.strictEqual(p.asked.length, 0); assert.strictEqual((await deliverDue(a, biz('a'), p.sender, at(1))).sent, 1); assert.strictEqual(p.asked.length, 1)
})

test('the program stopped in the middle of a try: the hold runs out, then the sender is asked; arrived is confirmed, not arrived is tried again once', async () => {
  for (const arrived of [true, false]) {
    await a.$executeRawUnsafe('TRUNCATE "OwnerMessageAttempt", "OwnerMessage", "ServicePlan" RESTART IDENTITY CASCADE')
    const p = provider(true); await late(a); await syncMessages(a, SITES); const m = await message(a, 'late'), key = `a:${m.key}`
    // As a run that died leaves it: held, a try started, no end. The provider did or did not get it.
    await a.ownerMessage.update({ where: { id: m.id }, data: { claimedUntil: at(CLAIM_MINUTES) } }); await a.ownerMessageAttempt.create({ data: { messageId: m.id, channel: 'email', recipient: 't***@moyo.example', outcome: 'STARTED', by: 'automatic', at: at(0) } })
    if (arrived) p.delivered.push({ business: 'a', key, to: OWNER.a, subject: m.title, text: '' })
    assert.strictEqual((await deliverDue(a, biz('a'), p.sender, at(CLAIM_MINUTES - 1))).busy, 1, 'still held'); assert.strictEqual(p.asked.length + p.checked.length, 0)
    const r = await deliverDue(a, biz('a'), p.sender, at(CLAIM_MINUTES + 1)); assert.strictEqual(p.asked.length, 0, 'asking whether it arrived is not sending')
    if (arrived) { assert.strictEqual(r.confirmed, 1); assert.ok((await message(a, 'late')).sentAt) }
    else {
      assert.strictEqual(r.failed, 1); assert.deepStrictEqual((await message(a, 'late')).attempts.map((x) => [x.outcome, x.problem]), [['STARTED', null], ['FAILED', 'not-delivered']])
      assert.strictEqual((await deliverDue(a, biz('a'), p.sender, at(CLAIM_MINUTES + 2))).waiting, 1)
      assert.strictEqual((await deliverDue(a, biz('a'), p.sender, at(CLAIM_MINUTES + WAIT_MINUTES[0] + 2))).sent, 1)
    }
    for (const later of [300, 3000]) await deliverDue(a, biz('a'), p.sender, at(later))
    assert.strictEqual(p.delivered.length, 1); assert.strictEqual(p.asked.length, arrived ? 0 : 1)
  }
})

test('the answer was lost, or came too late: asked at the next round, confirmed, not sent again; a sender that cannot say leaves it to a person', async () => {
  const p = provider(true); await late(a)
  p.next.push('lost-answer'); assert.deepStrictEqual(await deliverDue(a, biz('a'), p.sender, at(0)), { sent: 0, confirmed: 0, failed: 0, unknown: 1, skipped: 0, escalated: 0, waiting: 0, busy: 0 })
  assert.strictEqual((await deliverDue(a, biz('a'), p.sender, at(1))).waiting, 1); assert.strictEqual(p.checked.length, 0)
  assert.strictEqual((await deliverDue(a, biz('a'), p.sender, at(WAIT_MINUTES[0] + 1))).confirmed, 1); assert.strictEqual(p.asked.length, 1); assert.strictEqual(p.delivered.length, 1)
  // An answer that is not an answer (a broken sender) is a doubt, not a failure: it is asked, not sent again.
  await a.$executeRawUnsafe('TRUNCATE "OwnerMessageAttempt", "OwnerMessage" RESTART IDENTITY CASCADE'); const g = provider(true)
  g.next.push('garbage'); assert.strictEqual((await deliverDue(a, biz('a'), g.sender, at(0))).unknown, 1)
  const wait = await list(a, 'a', at(1)); assert.match(wait.text, /DO NOT SEND THIS BY HAND YET: an earlier try may have arrived/); assert.doesNotMatch(wait.text, /wa\.me/)
  assert.strictEqual((await deliverDue(a, biz('a'), g.sender, at(WAIT_MINUTES[0] + 1))).failed, 1, 'the sender says it did not arrive'); assert.match((await list(a, 'a', at(WAIT_MINUTES[0] + 2))).text, /wa\.me/)
  // Slower than a try may take: treated as no answer, although it arrives later.
  await a.$executeRawUnsafe('TRUNCATE "OwnerMessageAttempt", "OwnerMessage" RESTART IDENTITY CASCADE'); const q = provider(true)
  q.next.push('slow'); assert.strictEqual((await deliverDue(a, biz('a'), q.sender, at(0), 'automatic', 50)).unknown, 1); await new Promise((r) => setTimeout(r, 500))
  assert.strictEqual((await deliverDue(a, biz('a'), q.sender, at(WAIT_MINUTES[0] + 1))).confirmed, 1); assert.strictEqual(q.asked.length, 1)
  // The sender cannot say, or fails when asked: a person, and never another sending.
  for (const said of ['unknown', 'throw'] as const) {
    await a.$executeRawUnsafe('TRUNCATE "OwnerMessageAttempt", "OwnerMessage" RESTART IDENTITY CASCADE'); const s = provider(true)
    s.next.push('lost-answer'); await deliverDue(a, biz('a'), s.sender, at(0)); s.say.push(said)
    assert.strictEqual((await deliverDue(a, biz('a'), s.sender, at(WAIT_MINUTES[0] + 1))).escalated, 1)
    for (const later of [300, 3000]) await deliverDue(a, biz('a'), s.sender, at(later)); assert.strictEqual(s.asked.length, 1); assert.strictEqual(s.checked.length, 1)
  }
})

test('eight rounds at the same moment: one asks a failing sender, and none of the others tries inside the wait', async () => {
  const p = provider(true); await late(a); await syncMessages(a, SITES)
  for (let i = 0; i < 8; i++) p.next.push({ ok: false, code: 'busy' })
  const rounds = await Promise.all(Array.from({ length: 8 }, () => deliverDue(a, biz('a'), p.sender, at(0))))
  assert.strictEqual(p.asked.length, 1, `asked ${p.asked.length} times`); assert.strictEqual(rounds.reduce((n, r) => n + r.failed, 0), 1); assert.strictEqual((await message(a, 'late')).tries, 1)
  // And on a doubt: eight rounds ask the sender once and confirm once.
  await a.$executeRawUnsafe('TRUNCATE "OwnerMessageAttempt", "OwnerMessage" RESTART IDENTITY CASCADE'); const q = provider(true); q.next.push('lost-answer'); await deliverDue(a, biz('a'), q.sender, at(0))
  const again = await Promise.all(Array.from({ length: 8 }, () => deliverDue(a, biz('a'), q.sender, at(WAIT_MINUTES[0] + 1))))
  assert.strictEqual(again.reduce((n, r) => n + r.confirmed, 0), 1); assert.strictEqual(q.checked.length, 1); assert.strictEqual(q.asked.length, 1); assert.strictEqual(await a.ownerMessageAttempt.count({ where: { outcome: 'SENT' } }), 1)
})

test('a doubt at one business is never cleared by a delivery at another', async () => {
  const p = provider(true); await late(a); await late(b)
  await deliverDue(a, biz('a'), p.sender, at(0)); assert.strictEqual(p.delivered.length, 1)
  await syncMessages(b, SITES); const m = await message(b, 'late'); await b.ownerMessageAttempt.create({ data: { messageId: m.id, channel: 'email', recipient: 'r***@kuda.example', outcome: 'STARTED', by: 'automatic' } })
  const r = await deliverDue(b, biz('b'), p.sender, at(1)); assert.strictEqual(r.confirmed, 0); assert.strictEqual(r.failed, 1); assert.deepStrictEqual(p.checked, [`b b:${m.key}`])
  assert.strictEqual((await deliverDue(b, biz('b'), p.sender, at(WAIT_MINUTES[0] + 2))).sent, 1); assert.deepStrictEqual(p.delivered.map((n) => [n.business, n.to]), [['a', OWNER.a], ['b', OWNER.b]])
  assert.strictEqual(await a.ownerMessageAttempt.count(), 2, 'nothing more happened at the first business')
})

test('no address and no number in what is kept or shown about a failure, whatever the sender or a person wrote', async () => {
  const p = provider(true); await late(a); const bad = { ok: false, code: `550 mailbox ${OWNER.a} unavailable`, problem: `rejected ${OWNER.a}` } as unknown as SendResult
  p.next.push(bad); await deliverDue(a, biz('a'), p.sender, at(0))                       // words where one of our own is expected
  p.next.push('throw'); await deliverDue(a, biz('a'), p.sender, at(WAIT_MINUTES[0] + 1))  // an error that names the address
  p.say.push('throw'); await deliverDue(a, biz('a'), p.sender, at(2 * WAIT_MINUTES[0] + 2))
  let m = await message(a, 'late'); assert.deepStrictEqual(ends(m).map((x) => [x.outcome, x.problem]), [['FAILED', 'other'], ['UNKNOWN', 'no-answer']])
  const kept = () => a.$queryRawUnsafe('SELECT row_to_json(m) AS m, (SELECT json_agg(t) FROM "OwnerMessageAttempt" t) AS t FROM "OwnerMessage" m').then((r) => JSON.stringify(r))
  assert.doesNotMatch(await kept(), /tendai@|unavailable|rejected|timed out|status page/); assert.match(m.lastProblem!, /^No answer from the sender\. \(automatic\)$/)
  assert.strictEqual(problemCode('refused'), 'refused'); assert.strictEqual(problemCode(OWNER.a), 'other'); assert.strictEqual(problemCode(undefined), 'other'); assert.strictEqual(problemCode('toString'), 'other'); assert.ok(Object.values(PROBLEMS).every((w) => !/@|\d{4}/.test(w)))
  // The database itself refuses anything but one of our words.
  await assert.rejects(a.ownerMessageAttempt.create({ data: { messageId: m.id, channel: 'email', recipient: 't***@moyo.example', outcome: 'FAILED', problem: `bounced ${OWNER.a}`, by: 'test' } }), /problem_code_check|violat/i)
  // A person writes down by hand what happened, and types the address and the number.
  await a.$executeRawUnsafe('TRUNCATE "OwnerMessageAttempt", "OwnerMessage" RESTART IDENTITY CASCADE'); await syncMessages(a, SITES); m = await message(a, 'late')
  await noteTold(a, m.id, 'failed', 'chipo, reached on 0771234567', `WhatsApp to +263 77 123 4567 not delivered; mail to <${OWNER.a}> bounced (Tendai@Moyo.Example)`)
  assert.doesNotMatch(await kept(), /tendai@|771234567|77 123 4567/i); const l = await list(a, 'a'); const line = l.text.split('\n').find((x) => x.includes('TRY AGAIN'))!
  assert.match(line, /failed 1 time\(s\), last: WhatsApp to \[number\] not delivered; mail to <t\*\*\*@moyo\.example> bounced \(T\*\*\*@Moyo\.Example\) \(chipo, reached on \[number\]\)$/); assert.doesNotMatch(line, /tendai@|771234567/i)
  assert.strictEqual(safeWords('order 12345 for size 42'), 'order 12345 for size 42', 'short numbers are not touched')
})

test('a visit whose message could not be written when they came in: the owner is told at the next look, once, and only at this business', async () => {
  const secret = newSecret(), staffWas = process.env.VYRA_STAFF
  process.env.VYRA_STAFF = JSON.stringify([{ name: 'rudo', fullName: 'Rudo Example', password: hashSync('q'.repeat(20), 4), code: secret }])
  try {
    await a.supportAccess.create({ data: { reason: 'Help with prices', openedBy: 'owner', endsAt: new Date(Date.now() + 3_600_000) } })
    const allow = await refuse(a, 'OwnerMessage')
    const visit = await comeIn(a, { name: 'rudo', password: 'q'.repeat(20), code: codeAt(secret, stepAt(Date.now())), reason: 'Looking at the price' }); await allow()
    assert.ok(visit.id, 'the help itself was not stopped'); assert.strictEqual(await a.ownerMessage.count(), 0)
    // Ten looks at the same moment: one message.
    await Promise.all(Array.from({ length: 10 }, () => syncMessages(a, SITES))); assert.strictEqual(await tellOfVisits(a), 0)
    const told = await a.ownerMessage.findMany({ where: { kind: 'support' } }); assert.strictEqual(told.length, 1); assert.strictEqual(told[0].key, `support:visit:${visit.id}`)
    assert.match(told[0].text, /^Rudo Example from Vyra opened your shop to help, because you allowed it\. The reason they gave: "Looking at the price"\. They can look and cannot change anything\./)
    // It goes out once, also to an owner who wants only what they must know, and is on the list a person sends from until then.
    await a.user.updateMany({ where: { role: 'OWNER' }, data: { noticesOptionalOff: true } }); assert.strictEqual((await list(a, 'a')).count, 1)
    const p = provider(true); assert.strictEqual((await deliverDue(a, biz('a'), p.sender)).sent, 1); await deliverDue(a, biz('a'), p.sender); assert.strictEqual(p.asked.length, 1); assert.match(p.delivered[0].subject, /came in to help/)
    assert.strictEqual(await a.ownerMessage.count({ where: { kind: 'support' } }), 1); assert.strictEqual((await list(a, 'a')).count, 0)
    await syncMessages(b, SITES); assert.strictEqual(await b.ownerMessage.count({ where: { kind: 'support' } }), 0)
    // A visit that was told normally is not told again by the recovery.
    const second = await comeIn(a, { name: 'rudo', password: 'q'.repeat(20), code: codeAt(secret, stepAt(Date.now()) + 1), reason: 'Second look' }); await syncMessages(a, SITES)
    assert.deepStrictEqual((await a.ownerMessage.findMany({ where: { kind: 'support' }, orderBy: { id: 'asc' } })).map((x) => x.key), [`support:visit:${visit.id}`, `support:visit:${second.id}`])
  } finally { if (staffWas === undefined) delete process.env.VYRA_STAFF; else process.env.VYRA_STAFF = staffWas }
})

test('paid while a try was in doubt: it is still asked about and written down, and never sent again', async () => {
  for (const arrived of [true, false]) {
    await a.$executeRawUnsafe('TRUNCATE "OwnerMessageAttempt", "OwnerMessage", "ServicePlan" RESTART IDENTITY CASCADE'); const p = provider(true); await late(a)
    p.next.push(arrived ? 'lost-answer' : 'throw'); assert.strictEqual((await deliverDue(a, biz('a'), p.sender, at(0))).unknown, 1)
    await a.servicePlan.updateMany({ data: { paidUntil: shopDayDate(addShopDays(today, 30)) } })
    const r = await deliverDue(a, biz('a'), p.sender, at(WAIT_MINUTES[0] + 1)); assert.strictEqual(r.confirmed, arrived ? 1 : 0); assert.strictEqual(p.checked.length, 1)
    for (const later of [300, 3000]) assert.deepStrictEqual(await deliverDue(a, biz('a'), p.sender, at(later)), { sent: 0, confirmed: 0, failed: 0, unknown: 0, skipped: 0, escalated: 0, waiting: 0, busy: 0 })
    const m = await message(a, 'late'); assert.deepStrictEqual(ends(m).map((x) => [x.outcome, x.problem]), arrived ? [['UNKNOWN', 'no-answer'], ['SENT', null]] : [['UNKNOWN', 'no-answer'], ['FAILED', 'not-delivered']])
    assert.strictEqual(!!m.sentAt, arrived); assert.strictEqual(p.asked.length, 1, 'asked to send once, before it was paid'); assert.strictEqual(p.checked.length, 1, 'and asked about once')
  }
})
