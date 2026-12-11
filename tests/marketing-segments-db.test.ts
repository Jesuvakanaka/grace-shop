// ZP-1128 (MM-12) step 2: "people who bought from you" and "people who asked about something", against DATABASE_URL with
// a fake provider (no network). Only touches rows it creates; settings and channel rows are restored afterwards.
import { describe, test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert'

process.env.JWT_SECRET = process.env.JWT_SECRET || 'zp1128-seg-secret-0123456789abcdef0123'

import prisma from '../src/lib/db'
import { broadcastAction, computeAudience, createBroadcast, getBroadcastDetail, type BroadcastDeps } from '../src/lib/marketing/broadcasts'
import { createContact, recordConsent } from '../src/lib/marketing/contacts'
import type { Connector, ConnectorMessage } from '../src/lib/marketing/connectors/types'
import { encryptJson } from '../src/lib/marketing/secrets'
import { getSettings } from '../src/lib/marketing/settings'
import { segmentMembers } from '../src/lib/marketing/segments'
import { eraseContact } from '../src/lib/marketing/privacy'
import { currentShopKey } from '../src/lib/shop-key'
import { WebsiteError } from '../src/lib/website/http'

const owner = { username: 'zp1128-seg', role: 'OWNER' as const }
const staff = { username: 'zp1128-seg-staff', role: 'STAFF' as const }
const SMS_CREDS = { accountSid: 'AC' + 'c'.repeat(32), authToken: 'TWILIO-SECRET', from: '+12025550125' }
const savedEnv = { live: process.env.GRACE_MARKETING_LIVE, env: process.env.GRACE_ENV, hosts: process.env.GRACE_STOREFRONT_HOSTS }
let saved: Record<string, unknown> | null = null
let savedChannels: { id: number; status: string }[] = []
let channelId = 0
const ids = { contacts: [] as number[], sales: [] as number[], broadcasts: [] as number[], enquiries: [] as number[] }

let seq = Math.floor(Math.random() * 9_000_000)
const nextLocal = () => `071${String(1_000_000 + (seq++ % 9_000_000)).padStart(7, '0')}` // as typed in the Daily Log
const e164 = (local: string) => `+263${local.slice(1)}`
const DAY = 86_400_000

async function person(opts: { phone?: string; offers?: boolean; feedback?: boolean; name?: string } = {}) {
  const c = await createContact(prisma, { name: opts.name ?? 'Chipo Demo', phone: opts.phone ?? e164(nextLocal()) }, owner.username)
  ids.contacts.push(c.id)
  if (opts.offers) await recordConsent(prisma, c.id, { channel: 'SMS', status: 'OPTED_IN', method: 'said yes at the till' }, owner.username)
  if (opts.feedback) await recordConsent(prisma, c.id, { channel: 'SMS', purpose: 'FEEDBACK', status: 'OPTED_IN', method: 'said yes to review requests' }, owner.username)
  return c
}
async function sale(o: { phone?: string | null; name?: string; daysAgo?: number; total?: number; status?: string } = {}) {
  const s = await prisma.sale.create({ data: { saleDate: new Date(Date.now() - (o.daysAgo ?? 10) * DAY), paymentType: 'CASH', customerName: o.name ?? null, customerPhone: o.phone ?? null, totalAmount: o.total ?? 40, cashAmount: o.total ?? 40, status: o.status ?? 'COMPLETED', createdBy: owner.username } })
  ids.sales.push(s.id)
  return s
}
const refund = (saleId: number, amount: number, voided = false) => prisma.saleRefund.create({ data: { saleId, refundDate: new Date(), amount, method: 'CASH', reason: 'zp1128 demo', createdBy: owner.username, ...(voided ? { voidedAt: new Date(), voidedBy: owner.username, voidReason: 'mistake' } : {}) } })
async function enquiry(contactId: number | null, o: { saleId?: number; daysAgo?: number; status?: string } = {}) {
  const e = await prisma.marketingEnquiry.create({ data: { shopKey: currentShopKey(), contactId, channelKind: 'WHATSAPP', status: o.status ?? 'NEW', saleId: o.saleId ?? null, createdBy: owner.username, createdAt: new Date(Date.now() - (o.daysAgo ?? 5) * DAY), ...(contactId ? {} : { customerName: 'Walk-in Demo' }) } })
  ids.enquiries.push(e.id)
  return e
}

function fakeProvider() {
  const sent: ConnectorMessage[] = []
  const connector: Connector = {
    kind: 'SMS', messagesOnly: true,
    verify: async () => ({ ok: true, externalId: null, name: null }),
    publish: async () => ({ ok: false, error: 'no', retryable: false }),
    send: async (m) => { sent.push(m); return { ok: true, externalId: `ext-${sent.length}` } },
  }
  return { connector, sent }
}
const depsFor = (connector: Connector): BroadcastDeps => ({ fetch: async () => { throw new Error('the fake provider must be used') }, baseUrl: 'https://vyra.example', getConnector: () => connector, sleep: async () => {}, now: () => new Date('2026-11-30T10:00:00Z') })

const buyers = async (months = 12) => (await segmentMembers(prisma, { segment: 'PAST_BUYERS', months })).contactIds
/** Which of these people are in the list (other tests' people may be too). */
const which = (list: number[], people: { id: number }[]) => people.map((p) => p.id).filter((id) => list.includes(id)).sort((x, y) => x - y)

before(async () => {
  const s = await getSettings(prisma)
  saved = { liveEnabled: s.liveEnabled, messageDailyCap: s.messageDailyCap, messagePerPersonLimit: s.messagePerPersonLimit, quietHoursEnabled: s.quietHoursEnabled }
  savedChannels = await prisma.marketingChannel.findMany({ where: { kind: 'SMS' }, select: { id: true, status: true } })
  await prisma.marketingChannel.updateMany({ where: { id: { in: savedChannels.map((c) => c.id) } }, data: { status: 'NOT_CONNECTED' } })
  channelId = (await prisma.marketingChannel.create({ data: { kind: 'SMS', name: 'ZP1128 seg SMS', status: 'CONNECTED', credentialsEnc: encryptJson(SMS_CREDS), tokenHint: '1234', externalId: SMS_CREDS.accountSid } })).id
  process.env.GRACE_STOREFRONT_HOSTS = 'vyra.example'
})

after(async () => {
  await prisma.marketingBroadcast.deleteMany({ where: { id: { in: ids.broadcasts } } })
  await prisma.marketingEnquiry.deleteMany({ where: { id: { in: ids.enquiries } } })
  await prisma.marketingSaleAttribution.deleteMany({ where: { saleId: { in: ids.sales } } })
  await prisma.saleRefund.deleteMany({ where: { saleId: { in: ids.sales } } })
  await prisma.sale.deleteMany({ where: { id: { in: ids.sales } } })
  await prisma.marketingContact.deleteMany({ where: { id: { in: ids.contacts } } })
  await prisma.marketingChannel.delete({ where: { id: channelId } })
  for (const c of savedChannels) await prisma.marketingChannel.update({ where: { id: c.id }, data: { status: c.status } })
  await prisma.marketingAuditLog.deleteMany({ where: { actor: { in: [owner.username, staff.username, 'system'] }, createdAt: { gte: new Date(Date.now() - 3_600_000) } } })
  if (saved) await prisma.marketingSettings.update({ where: { shopKey: 'vyra' }, data: saved })
  for (const [k, v] of [['GRACE_MARKETING_LIVE', savedEnv.live], ['GRACE_ENV', savedEnv.env], ['GRACE_STOREFRONT_HOSTS', savedEnv.hosts]] as const) {
    if (v === undefined) delete process.env[k]; else process.env[k] = v
  }
  await prisma.$disconnect()
})

beforeEach(async () => {
  process.env.GRACE_MARKETING_LIVE = 'true'; process.env.GRACE_ENV = 'production'
  await prisma.marketingSettings.update({ where: { shopKey: 'vyra' }, data: { liveEnabled: true, messageDailyCap: 10000, messagePerPersonLimit: 20, quietHoursEnabled: false } })
})

describe('ZP-1128: who counts as a past buyer (read only, exact links only)', () => {
  test('a sale links to an existing contact by its phone as typed, a Won enquiry, or its attribution; never by name', async () => {
    const local = nextLocal()
    const byPhone = await person({ phone: e164(local) })
    await sale({ phone: `${local.slice(0, 3)} ${local.slice(3, 6)} ${local.slice(6)}` }) // "071 234 5678"
    const byEnquiry = await person(); const s2 = await sale(); await enquiry(byEnquiry.id, { saleId: s2.id, status: 'WON' })
    const byAttribution = await person(); const s3 = await sale()
    await prisma.marketingSaleAttribution.create({ data: { saleId: s3.id, contactId: byAttribution.id, createdBy: owner.username, updatedBy: owner.username } })
    const sameNameOnly = await person({ name: 'Tatenda Namesake' }); await sale({ name: 'Tatenda Namesake' })
    assert.deepStrictEqual(which(await buyers(), [byPhone, byEnquiry, byAttribution, sameNameOnly]), [byPhone.id, byEnquiry.id, byAttribution.id].sort((x, y) => x - y))
    assert.ok(!(await buyers()).includes(sameNameOnly.id), 'a name never links a sale to a person')
  })

  test('the phone match never creates a contact and never changes a sale', async () => {
    const local = nextLocal()
    const s = await sale({ phone: local, name: 'Nobody Known Demo' })
    const before = { contacts: await prisma.marketingContact.count(), sale: JSON.stringify(await prisma.sale.findUnique({ where: { id: s.id } })) }
    await buyers()
    await computeAudience(prisma, { channelKind: 'SMS', audienceFilter: { segment: 'PAST_BUYERS', segmentMonths: 12 } })
    assert.strictEqual(await prisma.marketingContact.count(), before.contacts)
    assert.strictEqual(JSON.stringify(await prisma.sale.findUnique({ where: { id: s.id } })), before.sale)
  })

  test('cancelled sales and sales refunded in full never count; part refunds and voided refunds do', async () => {
    const cancelled = await person(); await sale({ phone: cancelled.phone!.replace('+263', '0'), status: 'CANCELLED' })
    const full = await person(); const sf = await sale({ phone: full.phone, total: 40 }); await refund(sf.id, 25); await refund(sf.id, 15)
    const part = await person(); const sp = await sale({ phone: part.phone, total: 40 }); await refund(sp.id, 10)
    const voided = await person(); const sv = await sale({ phone: voided.phone, total: 40 }); await refund(sv.id, 40, true)
    const old = await person(); await sale({ phone: old.phone, daysAgo: 400 })
    assert.deepStrictEqual(which(await buyers(12), [cancelled, full, part, voided, old]), [part.id, voided.id].sort((x, y) => x - y))
    assert.ok((await buyers(24)).includes(old.id), 'a longer period reaches the older sale')
  })

  test('an erased person never matches, also not through an old enquiry or attribution link', async () => {
    const viaEnquiry = await person(); const s1 = await sale({ phone: viaEnquiry.phone }); await enquiry(viaEnquiry.id, { saleId: s1.id, status: 'WON' })
    const viaAttribution = await person(); const s2 = await sale()
    await prisma.marketingSaleAttribution.create({ data: { saleId: s2.id, contactId: viaAttribution.id, createdBy: owner.username, updatedBy: owner.username } })
    assert.deepStrictEqual(which(await buyers(), [viaEnquiry, viaAttribution]).length, 2)
    for (const c of [viaEnquiry, viaAttribution]) await eraseContact(prisma, c.id, owner.username, null)
    const got = await buyers()
    assert.ok(!got.includes(viaEnquiry.id) && !got.includes(viaAttribution.id))
    const enq = await segmentMembers(prisma, { segment: 'ENQUIRERS', months: 12 })
    assert.ok(!enq.contactIds.includes(viaEnquiry.id))
  })

  test('sales that match nobody are counted, so the screen can say who the group leaves out', async () => {
    const baseline = (await segmentMembers(prisma, { segment: 'PAST_BUYERS', months: 12 })).gap!
    const known = await person()
    await sale({ phone: known.phone })
    await sale({ phone: null, name: 'Cash Customer Demo' })
    await sale({ phone: nextLocal() })
    await sale({ phone: 'not a number' })
    const gap = (await segmentMembers(prisma, { segment: 'PAST_BUYERS', months: 12 })).gap!
    assert.deepStrictEqual({ sales: gap.sales - baseline.sales, unmatched: gap.unmatched - baseline.unmatched }, { sales: 4, unmatched: 3 })
  })
})

describe('ZP-1128: people who asked about something', () => {
  test('contacts linked to an enquiry in the period, any status; walk-ins with no contact are not anyone', async () => {
    const recent = await person(); await enquiry(recent.id, { status: 'LOST' })
    const old = await person(); await enquiry(old.id, { daysAgo: 400 })
    await enquiry(null)
    assert.deepStrictEqual(which((await segmentMembers(prisma, { segment: 'ENQUIRERS', months: 12 })).contactIds, [recent, old]), [recent.id])
  })
})

describe('ZP-1128: a group is never consent', () => {
  test('a matched buyer without consent for that purpose and channel gets nothing at preview, approval or send', async () => {
    const yes = await person({ offers: true })
    const feedbackOnly = await person({ feedback: true })
    const none = await person()
    for (const c of [yes, feedbackOnly, none]) await sale({ phone: c.phone })
    const filter = { segment: 'PAST_BUYERS', segmentMonths: 12, contactIds: [yes.id, feedbackOnly.id, none.id] }
    const preview = await computeAudience(prisma, { channelKind: 'SMS', purpose: 'PROMOTION', audienceFilter: filter })
    assert.deepStrictEqual(preview.eligible.map((m) => m.id), [yes.id])
    assert.strictEqual(preview.matched, 3)
    assert.deepStrictEqual(preview.withheld, { noAddress: 0, noConsent: 2, optedOut: 0 }) // feedback agreement is not agreement to offers

    const b = await createBroadcast(prisma, { channelKind: 'SMS', name: 'ZP1128 buyers', text: 'New dresses in at https://vyra.example/p/pink', audienceFilter: filter }, owner.username)
    ids.broadcasts.push(b.id)
    const p = fakeProvider()
    await broadcastAction(prisma, b.id, 'submit', staff, depsFor(p.connector))
    const a = await broadcastAction(prisma, b.id, 'approve', owner, depsFor(p.connector))
    assert.deepStrictEqual((a.broadcast.approvedAudience as { contactIds: number[] }).contactIds, [yes.id])
    const d = await getBroadcastDetail(prisma, b.id)
    assert.deepStrictEqual({ kind: d.audience.segment?.kind, months: d.audience.segment?.months, matched: d.audience.matched, eligible: d.audience.eligible }, { kind: 'PAST_BUYERS', months: 12, matched: 3, eligible: 1 })

    // after approval: one says yes to offers and a new buyer with consent appears. Neither is added without a new approval.
    await recordConsent(prisma, none.id, { channel: 'SMS', status: 'OPTED_IN', method: 'said yes later' }, owner.username)
    const late = await person({ offers: true }); await sale({ phone: late.phone })
    await broadcastAction(prisma, b.id, 'send', owner, depsFor(p.connector))
    assert.deepStrictEqual(p.sent.map((m) => m.to), [yes.phone])
  })

  test('a feedback request to past buyers needs agreement to feedback requests, not offers', async () => {
    const offersOnly = await person({ offers: true })
    const fb = await person({ feedback: true })
    for (const c of [offersOnly, fb]) await sale({ phone: c.phone })
    const aud = await computeAudience(prisma, { channelKind: 'SMS', purpose: 'REVIEW_REQUEST', audienceFilter: { segment: 'PAST_BUYERS', contactIds: [offersOnly.id, fb.id] } })
    assert.deepStrictEqual(aud.eligible.map((m) => m.id), [fb.id])
  })
})

describe('ZP-1128: the group in the message form', () => {
  const bad = async (audienceFilter: unknown, re: RegExp) =>
    assert.rejects(() => createBroadcast(prisma, { channelKind: 'SMS', name: 'x', text: 'y', audienceFilter }, owner.username), (e: unknown) => e instanceof WebsiteError && e.status === 400 && re.test(e.message))
  test('months are 1 to 24 (suggested 12), in plain words; an unknown group or months alone are refused', async () => {
    await bad({ segment: 'PAST_BUYERS', segmentMonths: 0 }, /^The number of months must be a whole number from 1 to 24\.$/)
    await bad({ segment: 'PAST_BUYERS', segmentMonths: 25 }, /from 1 to 24/)
    await bad({ segment: 'EVERYONE_EVER' }, /segment/)
    await bad({ segmentMonths: 6 }, /^Choose a group before the number of months\.$/)
    const b = await createBroadcast(prisma, { channelKind: 'SMS', name: 'ZP1128 default months', text: 'Hello', audienceFilter: { segment: 'ENQUIRERS' } }, owner.username)
    ids.broadcasts.push(b.id)
    assert.deepStrictEqual(b.audienceFilter, { segment: 'ENQUIRERS', segmentMonths: 12 })
  })
})
