// ZP-1128 (MM-12) step 3: follow-up tasks for the owner, against DATABASE_URL. Tasks never send anything. Only touches
// rows it creates; settings are restored afterwards.
import { describe, test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert'

process.env.JWT_SECRET = process.env.JWT_SECRET || 'zp1128-fu-secret-0123456789abcdef0123'

import prisma from '../src/lib/db'
import { createContact, recordConsent } from '../src/lib/marketing/contacts'
import { closeFollowUp, createFollowUp, listFollowUps, makeDueFollowUps, permissionWords } from '../src/lib/marketing/followups'
import { eraseContact } from '../src/lib/marketing/privacy'
import { getSettings, updateSettings } from '../src/lib/marketing/settings'
import { describeActivity } from '../src/lib/marketing/activity-words'
import { currentShopKey } from '../src/lib/shop-key'
import { WebsiteError } from '../src/lib/website/http'
import { createToken } from '../src/lib/auth'
import { GET as listRoute, POST as addRoute } from '../src/app/api/marketing/follow-ups/route'
import { POST as closeRoute } from '../src/app/api/marketing/follow-ups/[id]/route'

const owner = 'zp1128-fu'
const DAY = 86_400_000
const NOW = new Date()
let saved: { followUpAfterSaleEnabled: boolean; followUpAfterSaleDays: number } | null = null
const ids = { contacts: [] as number[], sales: [] as number[], enquiries: [] as number[], tasks: [] as number[] }

let seq = Math.floor(Math.random() * 9_000_000)
const nextPhone = () => `+26378${String(1_000_000 + (seq++ % 9_000_000)).padStart(7, '0')}`
async function person(name = 'Nyasha Demo', offers = false) {
  const c = await createContact(prisma, { name, phone: nextPhone() }, owner)
  ids.contacts.push(c.id)
  if (offers) await recordConsent(prisma, c.id, { channel: 'WHATSAPP', status: 'OPTED_IN', method: 'said yes on WhatsApp' }, owner)
  return c
}
async function sale(phone: string | null, daysAgo: number, o: { status?: string; total?: number } = {}) {
  const s = await prisma.sale.create({ data: { saleDate: new Date(NOW.getTime() - daysAgo * DAY), paymentType: 'CASH', customerPhone: phone, totalAmount: o.total ?? 50, cashAmount: o.total ?? 50, status: o.status ?? 'COMPLETED', createdBy: owner } })
  ids.sales.push(s.id)
  return s
}
const taskFor = (saleId: number) => prisma.marketingFollowUp.findFirst({ where: { kind: 'AFTER_SALE', saleId } })
async function manual(contactId: number, daysFromNow: number, note?: string) {
  const r = await createFollowUp(prisma, { contactId, dueAt: new Date(NOW.getTime() + daysFromNow * DAY).toISOString(), ...(note ? { note } : {}) }, owner)
  ids.tasks.push(r.id)
  return r.id
}
const err = (status: number, message?: string) => (e: unknown) => e instanceof WebsiteError && e.status === status && (!message || e.message === message)

before(async () => {
  const s = await getSettings(prisma)
  saved = { followUpAfterSaleEnabled: s.followUpAfterSaleEnabled, followUpAfterSaleDays: s.followUpAfterSaleDays }
})
after(async () => {
  await prisma.marketingFollowUp.deleteMany({ where: { OR: [{ id: { in: ids.tasks } }, { saleId: { in: ids.sales } }, { contactId: { in: ids.contacts } }] } })
  await prisma.marketingEnquiry.deleteMany({ where: { id: { in: ids.enquiries } } })
  await prisma.saleRefund.deleteMany({ where: { saleId: { in: ids.sales } } })
  await prisma.sale.deleteMany({ where: { id: { in: ids.sales } } })
  await prisma.marketingContact.deleteMany({ where: { id: { in: ids.contacts } } })
  await prisma.marketingAuditLog.deleteMany({ where: { actor: { in: [owner, 'system'] }, createdAt: { gte: new Date(Date.now() - 3_600_000) } } })
  if (saved) await prisma.marketingSettings.update({ where: { shopKey: 'vyra' }, data: saved })
  await prisma.$disconnect()
})
beforeEach(async () => {
  await prisma.marketingSettings.update({ where: { shopKey: 'vyra' }, data: { followUpAfterSaleEnabled: true, followUpAfterSaleDays: 7 } })
})

describe('ZP-1128: the daily job makes after-sale follow-ups, never a backlog', () => {
  test('one task per recent sale to a known contact, due 7 days after the sale; repeat-safe; counts-only activity', async () => {
    const buyer = await person()
    const s = await sale(buyer.phone!.replace('+263', '0'), 7)
    const stranger = await sale(nextPhone(), 7)
    const r1 = await makeDueFollowUps(prisma, NOW)
    assert.ok(r1.enabled && r1.made >= 1)
    const t = await taskFor(s.id)
    assert.strictEqual(t?.contactId, buyer.id)
    assert.strictEqual(t?.dueAt.getTime(), s.saleDate.getTime() + 7 * DAY)
    assert.strictEqual(await taskFor(stranger.id), null, 'a sale that matches nobody makes no task and no contact')
    const rows = await prisma.marketingAuditLog.findMany({ where: { action: 'followup.make_due' }, orderBy: { id: 'desc' }, take: 1 })
    assert.deepStrictEqual(Object.keys(rows[0].detail as object), ['made'])
    const again = await makeDueFollowUps(prisma, NOW)
    assert.strictEqual(again.made, 0)
    assert.strictEqual(await prisma.marketingAuditLog.count({ where: { action: 'followup.make_due', id: { gt: rows[0].id } } }), 0, 'no second activity row')
  })

  test('only sales whose check-in day fell in the last 3 days: switching it on never fills the list with old sales', async () => {
    const a = await person(); const b = await person()
    const recent = await sale(a.phone, 9) // check-in day 2 days ago
    const old = await sale(b.phone, 30)
    const notYet = await sale(b.phone, 2)
    await makeDueFollowUps(prisma, NOW)
    assert.ok(await taskFor(recent.id))
    assert.strictEqual(await taskFor(old.id), null)
    assert.strictEqual(await taskFor(notYet.id), null)
  })

  test('cancelled and fully refunded sales, erased people, and the switch off make no task', async () => {
    const c1 = await person(); const c2 = await person(); const c3 = await person()
    const cancelled = await sale(c1.phone, 7, { status: 'CANCELLED' })
    const refunded = await sale(c2.phone, 7, { total: 20 })
    await prisma.saleRefund.create({ data: { saleId: refunded.id, refundDate: NOW, amount: 20, method: 'CASH', reason: 'zp1128 demo', createdBy: owner } })
    const s3 = await sale(c3.phone, 7)
    await eraseContact(prisma, c3.id, owner, null)
    await makeDueFollowUps(prisma, NOW)
    for (const s of [cancelled, refunded, s3]) assert.strictEqual(await taskFor(s.id), null)

    const c4 = await person(); const s4 = await sale(c4.phone, 7)
    await prisma.marketingSettings.update({ where: { shopKey: 'vyra' }, data: { followUpAfterSaleEnabled: false } })
    assert.deepStrictEqual(await makeDueFollowUps(prisma, NOW), { enabled: false, made: 0 })
    assert.strictEqual(await taskFor(s4.id), null)
  })
})

describe('ZP-1128: the list, Done and Not needed', () => {
  test('due and later views, enquiry follow-ups shown read only, one permission phrase and never a phone number', async () => {
    const yes = await person('Rumbi Demo', true)
    const due = await manual(yes.id, -1, 'Ask about the blue dress')
    const later = await manual(yes.id, 5)
    const e = await prisma.marketingEnquiry.create({ data: { shopKey: currentShopKey(), contactId: yes.id, channelKind: 'WHATSAPP', status: 'WAITING', nextFollowUpAt: new Date(NOW.getTime() - DAY), createdBy: owner } })
    ids.enquiries.push(e.id)
    const d = await listFollowUps(prisma, { view: 'due', now: NOW })
    const mine = d.items.filter((i) => (i.kind === 'MANUAL' && i.id === due) || (i.kind === 'ENQUIRY' && i.id === e.id))
    assert.strictEqual(mine.length, 2)
    const task = mine.find((i) => i.kind === 'MANUAL')!
    assert.strictEqual(task.title, 'Get in touch with Rumbi Demo')
    assert.strictEqual(task.permission, 'Said yes to offers by WhatsApp')
    assert.strictEqual(task.note, 'Ask about the blue dress')
    assert.strictEqual(mine.find((i) => i.kind === 'ENQUIRY')!.href, `/marketing/enquiries/${e.id}`)
    assert.ok(!JSON.stringify(d).includes(yes.phone!), 'no phone number on the list')
    assert.ok(!d.items.some((i) => i.id === later && i.kind === 'MANUAL'))
    assert.ok((await listFollowUps(prisma, { view: 'later', now: NOW })).items.some((i) => i.id === later && i.kind === 'MANUAL'))
    assert.strictEqual((await listFollowUps(prisma, { view: 'due', now: NOW, limit: 1 })).items.length, 1)
  })

  test('Done and Not needed close a task once, and Activity says so in plain words', async () => {
    const c = await person()
    const a = await manual(c.id, -1); const b = await manual(c.id, -1)
    assert.deepStrictEqual(await closeFollowUp(prisma, a, 'done', owner), { status: 'DONE', changed: true })
    assert.deepStrictEqual(await closeFollowUp(prisma, a, 'skip', owner), { status: 'DONE', changed: false })
    assert.deepStrictEqual(await closeFollowUp(prisma, b, 'skip', owner), { status: 'SKIPPED', changed: true })
    await assert.rejects(() => closeFollowUp(prisma, b, 'send', owner), err(400, 'Choose Done or Not needed.'))
    const rows = await prisma.marketingAuditLog.findMany({ where: { entity: 'followup', entityId: { in: [a, b] }, action: { in: ['followup.done', 'followup.skip'] } }, orderBy: { id: 'asc' } })
    assert.strictEqual(rows.length, 2, 'the second press writes nothing')
    const words = rows.map((r) => describeActivity({ ...r, createdAt: r.createdAt.toISOString() } as never).what)
    assert.deepStrictEqual(words, ['marked a follow-up as done', 'marked a follow-up as not needed'])
    const done = await listFollowUps(prisma, { view: 'done', now: NOW })
    assert.ok(done.items.some((i) => i.id === a && i.status === 'DONE') && done.items.some((i) => i.id === b && i.status === 'SKIPPED'))
  })

  test('a task of another shop is not found', async () => {
    const c = await person()
    const t = { id: await manual(c.id, -1) }
    await prisma.$executeRawUnsafe(`UPDATE "MarketingFollowUp" SET "shopKey" = 'another-shop' WHERE id = $1`, t.id)
    try {
      await assert.rejects(() => closeFollowUp(prisma, t.id, 'done', owner), err(404))
      assert.ok(!(await listFollowUps(prisma, { view: 'due', now: NOW })).items.some((i) => i.kind === 'MANUAL' && i.id === t.id))
    } finally {
      await prisma.$executeRawUnsafe(`UPDATE "MarketingFollowUp" SET "shopKey" = $1 WHERE id = $2`, currentShopKey(), t.id)
    }
  })
})

describe('ZP-1128: adding a follow-up, and erasing a person', () => {
  test('a person, a date and a short note, refused in plain words otherwise', async () => {
    const c = await person()
    await assert.rejects(() => createFollowUp(prisma, { dueAt: NOW.toISOString() }, owner), err(400, 'Choose the person to get in touch with.'))
    await assert.rejects(() => createFollowUp(prisma, { contactId: c.id }, owner), err(400, 'Choose when to get in touch.'))
    await assert.rejects(() => createFollowUp(prisma, { contactId: c.id, dueAt: NOW.toISOString(), note: 'x'.repeat(201) }, owner), err(400))
    await assert.rejects(() => createFollowUp(prisma, { contactId: c.id, dueAt: NOW.toISOString(), assignedTo: 'staff' }, owner), err(400))
    const gone = await person(); await eraseContact(prisma, gone.id, owner, null)
    await assert.rejects(() => createFollowUp(prisma, { contactId: gone.id, dueAt: NOW.toISOString() }, owner), err(409))
  })

  test('erasing a person deletes their open tasks and blanks the note on closed ones; the list shows no personal details', async () => {
    const c = await person('Farai Demo')
    const open = await manual(c.id, -1, 'Her sister wants the same dress')
    const closed = await manual(c.id, -2, 'Called her about sizes')
    await closeFollowUp(prisma, closed, 'done', owner)
    await eraseContact(prisma, c.id, owner, null)
    assert.strictEqual(await prisma.marketingFollowUp.findUnique({ where: { id: open } }), null)
    const kept = await prisma.marketingFollowUp.findUniqueOrThrow({ where: { id: closed } })
    assert.deepStrictEqual({ status: kept.status, note: kept.note }, { status: 'DONE', note: null })
    const item = (await listFollowUps(prisma, { view: 'done', now: NOW })).items.find((i) => i.kind === 'MANUAL' && i.id === closed)!
    assert.strictEqual(item.title, 'Get in touch with someone whose details were erased')
    assert.deepStrictEqual({ who: item.who, permission: item.permission, note: item.note }, { who: null, permission: null, note: null })
    const row = await prisma.marketingAuditLog.findFirstOrThrow({ where: { action: 'contact.erase', entityId: c.id } })
    assert.strictEqual((row.detail as { followUpsRemoved: number }).followUpsRemoved, 1)
  })
})

describe('ZP-1128: the one setting, in plain words', () => {
  test('days 1 to 60, switch on or off', async () => {
    const rev = () => getSettings(prisma).then((s) => s.revision)
    await assert.rejects(async () => updateSettings(prisma, { followUpAfterSaleDays: 0, revision: await rev() }, owner), err(400, 'Days after the sale must be a whole number from 1 to 60.'))
    await assert.rejects(async () => updateSettings(prisma, { followUpAfterSaleEnabled: 'yes', revision: await rev() }, owner), err(400, 'The after-sale check-in must be on or off.'))
    const s = await updateSettings(prisma, { followUpAfterSaleEnabled: false, followUpAfterSaleDays: 14, revision: await rev() }, owner)
    assert.deepStrictEqual([s.followUpAfterSaleEnabled, s.followUpAfterSaleDays], [false, 14])
  })

  test('permission phrase', () => {
    const r = (channel: string, status: string, purpose = 'PROMOTION', at = 1) => ({ id: at, channel, purpose, status, recordedAt: new Date(at * 1000) })
    assert.strictEqual(permissionWords([]), 'Has not said yes to offers')
    assert.strictEqual(permissionWords([r('SMS', 'OPTED_IN'), r('EMAIL', 'OPTED_IN', 'PROMOTION', 2)]), 'Said yes to offers by text and email')
    assert.strictEqual(permissionWords([r('SMS', 'OPTED_IN', 'PROMOTION', 1), r('SMS', 'OPTED_OUT', 'PROMOTION', 2)]), 'Said stop to offers')
    assert.strictEqual(permissionWords([r('SMS', 'OPTED_IN', 'FEEDBACK')]), 'Has not said yes to offers')
  })
})

describe('ZP-1128: the follow-up routes are for the owner only', () => {
  test('401 signed out, 403 staff; the owner lists, adds and closes', async () => {
    const c = await person()
    const ownerCookie = `auth-token=${await createToken(1, owner, 'OWNER')}`
    const staffCookie = `auth-token=${await createToken(2, 'zp1128-fu-staff', 'STAFF')}`
    const req = (url: string, cookie?: string, body?: unknown) => new Request(`http://localhost${url}`, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) })
    assert.strictEqual((await listRoute(req('/api/marketing/follow-ups'))).status, 401)
    assert.strictEqual((await listRoute(req('/api/marketing/follow-ups', staffCookie))).status, 403)
    const added = await addRoute(req('/api/marketing/follow-ups', ownerCookie, { contactId: c.id, dueAt: NOW.toISOString(), note: 'Ring about the fitting' }))
    assert.strictEqual(added.status, 201)
    const { id } = await added.json() as { id: number }
    ids.tasks.push(id)
    assert.strictEqual((await addRoute(req('/api/marketing/follow-ups', staffCookie, { contactId: c.id, dueAt: NOW.toISOString() }))).status, 403)
    const list = await (await listRoute(req('/api/marketing/follow-ups?view=due&limit=5', ownerCookie))).json() as { items: unknown[]; total: number }
    assert.ok(list.items.length <= 5 && list.total >= 1)
    const ctx = { params: Promise.resolve({ id: String(id) }) }
    assert.strictEqual((await closeRoute(req(`/api/marketing/follow-ups/${id}`, staffCookie, { action: 'done' }), ctx)).status, 403)
    const closed = await closeRoute(req(`/api/marketing/follow-ups/${id}`, ownerCookie, { action: 'done' }), ctx)
    assert.deepStrictEqual(await closed.json(), { status: 'DONE', changed: true })
  })
})
