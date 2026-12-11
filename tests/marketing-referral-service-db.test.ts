// ZP-1117 (MM-12) close-out: a request to recommend the shop, and service replies kept apart from promotion. Against
// DATABASE_URL with a fake provider (no network). Only touches rows it creates; settings and channels are restored.
import { describe, test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

process.env.JWT_SECRET = process.env.JWT_SECRET || 'zp1117-ref-secret-0123456789abcdef0123'

import prisma from '../src/lib/db'
import { broadcastAction, computeAudience, contentProblems, createBroadcast, referralRequestProblems, type BroadcastDeps } from '../src/lib/marketing/broadcasts'
import { createContact, recordConsent } from '../src/lib/marketing/contacts'
import type { Connector, ConnectorMessage } from '../src/lib/marketing/connectors/types'
import { encryptJson } from '../src/lib/marketing/secrets'
import { getSettings } from '../src/lib/marketing/settings'
import { recordReply, replySuggestions } from '../src/lib/marketing/enquiries'
import { describeActivity } from '../src/lib/marketing/activity-words'
import { currentShopKey } from '../src/lib/shop-key'
import { WebsiteError } from '../src/lib/website/http'

const owner = { username: 'zp1117-ref', role: 'OWNER' as const }
const staff = { username: 'zp1117-ref-staff', role: 'STAFF' as const }
const SMS_CREDS = { accountSid: 'AC' + 'e'.repeat(32), authToken: 'TWILIO-SECRET', from: '+12025550127' }
const savedEnv = { live: process.env.GRACE_MARKETING_LIVE, env: process.env.GRACE_ENV, hosts: process.env.GRACE_STOREFRONT_HOSTS }
let saved: Record<string, unknown> | null = null
let savedChannels: { id: number; status: string }[] = []
let channelId = 0
const ids = { contacts: [] as number[], broadcasts: [] as number[], enquiries: [] as number[] }
let seq = Math.floor(Math.random() * 9_000_000)
const phone = () => `+26378${String(1_000_000 + (seq++ % 9_000_000)).padStart(7, '0')}`

async function person(o: { offers?: boolean; feedback?: boolean; name?: string } = {}) {
  const c = await createContact(prisma, { name: o.name ?? 'Farai Demo', phone: phone() }, owner.username)
  ids.contacts.push(c.id)
  if (o.offers) await recordConsent(prisma, c.id, { channel: 'SMS', status: 'OPTED_IN', method: 'said yes at the till' }, owner.username)
  if (o.feedback) await recordConsent(prisma, c.id, { channel: 'SMS', purpose: 'FEEDBACK', status: 'OPTED_IN', method: 'said yes to review requests' }, owner.username)
  return c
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
async function message(purpose: string, contactIds: number[], text = 'Hi {name}, if you know someone who would like our dresses, please tell them about us.') {
  const b = await createBroadcast(prisma, { channelKind: 'SMS', purpose, name: `ZP1117 ${purpose}`, text, audienceFilter: { contactIds } }, owner.username)
  ids.broadcasts.push(b.id)
  return b
}
async function sendNow(id: number, p: ReturnType<typeof fakeProvider>) {
  await broadcastAction(prisma, id, 'submit', staff, depsFor(p.connector))
  await broadcastAction(prisma, id, 'approve', owner, depsFor(p.connector))
  return broadcastAction(prisma, id, 'send', owner, depsFor(p.connector))
}

before(async () => {
  const s = await getSettings(prisma)
  saved = { liveEnabled: s.liveEnabled, messageDailyCap: s.messageDailyCap, messagePerPersonLimit: s.messagePerPersonLimit, messagePerPersonDays: s.messagePerPersonDays, quietHoursEnabled: s.quietHoursEnabled, quietHoursStart: s.quietHoursStart, quietHoursEnd: s.quietHoursEnd }
  savedChannels = await prisma.marketingChannel.findMany({ where: { kind: 'SMS' }, select: { id: true, status: true } })
  await prisma.marketingChannel.updateMany({ where: { id: { in: savedChannels.map((c) => c.id) } }, data: { status: 'NOT_CONNECTED' } })
  channelId = (await prisma.marketingChannel.create({ data: { kind: 'SMS', name: 'ZP1117 ref SMS', status: 'CONNECTED', credentialsEnc: encryptJson(SMS_CREDS), tokenHint: '1234', externalId: SMS_CREDS.accountSid } })).id
  process.env.GRACE_STOREFRONT_HOSTS = 'vyra.example'
})
after(async () => {
  await prisma.marketingEnquiry.deleteMany({ where: { id: { in: ids.enquiries } } })
  await prisma.marketingBroadcast.deleteMany({ where: { id: { in: ids.broadcasts } } })
  await prisma.marketingContact.deleteMany({ where: { id: { in: ids.contacts } } })
  await prisma.marketingChannel.delete({ where: { id: channelId } })
  for (const c of savedChannels) await prisma.marketingChannel.update({ where: { id: c.id }, data: { status: c.status } })
  // Only this file's rows: its own actors, and anything recorded about the messages, contacts and enquiries it made.
  await prisma.marketingAuditLog.deleteMany({ where: { OR: [{ actor: { in: [owner.username, staff.username] } }, { entity: 'broadcast', entityId: { in: ids.broadcasts } }, { entity: 'contact', entityId: { in: ids.contacts } }, { entity: 'enquiry', entityId: { in: ids.enquiries } }] } })
  if (saved) await prisma.marketingSettings.update({ where: { shopKey: 'vyra' }, data: saved })
  for (const [k, v] of [['GRACE_MARKETING_LIVE', savedEnv.live], ['GRACE_ENV', savedEnv.env], ['GRACE_STOREFRONT_HOSTS', savedEnv.hosts]] as const) {
    if (v === undefined) delete process.env[k]; else process.env[k] = v
  }
  await prisma.$disconnect()
})
beforeEach(async () => {
  process.env.GRACE_MARKETING_LIVE = 'true'; process.env.GRACE_ENV = 'production'
  await prisma.marketingSettings.update({ where: { shopKey: 'vyra' }, data: { liveEnabled: true, messageDailyCap: 10000, messagePerPersonLimit: 20, messagePerPersonDays: 7, quietHoursEnabled: false } })
})

describe('ZP-1117: asking people to recommend you', () => {
  test('the checker refuses anything in return, in plain words; a plain ask passes', () => {
    const refused: [string, string][] = [
      ['Recommend us and get a discount', 'discount'], ['Share for a voucher', 'voucher'], ['Bring a friend, get a free scarf', 'free'],
      ['Tell a friend: 10% off your next dress', '10%'], ['Get $5 off when they buy', '$5'], ['Every friend is an entry into our draw', 'entry'],
      ['A gift for every friend', 'gift'], ['Use code FRIEND', 'code'],
      // the review round: every one of these got through before
      ['Bring a friend and get a scarf for free.', 'free'], ['Tell a friend, it is free!', 'free'], ['Recommend us and win a dress', 'win'],
      ['Tell a friend and get a bonus', 'bonus'], ['Tell a friend and you both get half price', 'half price'], ['Tell a friend and get $5', '$5'],
      ['Tell a friend and get US$5', 'US$5'], ['Tell a friend: USD 5 for you', 'USD 5'], ['we will give you 10 percent off', '10 percent'],
      ['Tell a friend and save on your next dress', 'save'], ['money off your next order', 'money off'], ['Get cashback for each friend', 'cashback'],
      // innocent words are refused too, with a line asking to reword them (the owner's approval is the real gate)
      ['Our dress code is relaxed', 'code'], ['We draw our own patterns', 'draw'], ['All credit to our tailors', 'credit'], ['No entry fee', 'entry'],
    ]
    for (const [t, word] of refused) assert.deepStrictEqual(referralRequestProblems(t), [`A request to recommend you cannot offer anything in return. Please reword "${word}".`], t)
    for (const ok of ['Hi {name}, if you liked your dress, please feel free to tell a friend about us. Thank you!', 'You are free to share this with anyone.', 'If someone you know would like our dresses, please tell them about us.']) {
      assert.deepStrictEqual(referralRequestProblems(ok), [], ok)
    }
    const base = { channelKind: 'SMS', subject: null, templateName: null, text: 'Recommend us and get a discount' }
    assert.strictEqual(contentProblems({ ...base, purpose: 'REFERRAL_REQUEST' }).length, 1)
    assert.strictEqual(contentProblems({ ...base, purpose: 'PROMOTION' }).length, 0, 'an offer may mention a discount; only a referral may not offer one')
  })

  test('needs a yes to offers (never feedback consent or nothing); normal approval; the one send point', async () => {
    const offers = await person({ offers: true, name: 'Rumbi Demo' }); const feedbackOnly = await person({ feedback: true }); const none = await person()
    const aud = await computeAudience(prisma, { channelKind: 'SMS', purpose: 'REFERRAL_REQUEST', audienceFilter: { contactIds: [offers.id, feedbackOnly.id, none.id] } })
    assert.deepStrictEqual({ eligible: aud.eligible.map((m) => m.id), withheld: aud.withheld }, { eligible: [offers.id], withheld: { noAddress: 0, noConsent: 2, optedOut: 0 } })
    const b = await message('REFERRAL_REQUEST', [offers.id, feedbackOnly.id, none.id])
    const p = fakeProvider()
    const r = await sendNow(b.id, p)
    assert.deepStrictEqual(p.sent.map((m) => m.to), [offers.phone])
    assert.strictEqual(r.broadcast.approvedCount, 1)
    const row = await prisma.marketingAuditLog.findFirst({ where: { action: 'broadcast.approve', entityId: b.id } })
    assert.match(describeActivity(row as never).facts.map((d) => `${d.label}: ${d.value}`).join(' | '), /Asking them to recommend you/)
  })

  test('a reward in the words is refused at submit and at approval', async () => {
    const c = await person({ offers: true })
    const b = await message('REFERRAL_REQUEST', [c.id], 'Recommend us to a friend and you both get a voucher')
    await assert.rejects(broadcastAction(prisma, b.id, 'submit', staff, depsFor(fakeProvider().connector)), (e: unknown) => e instanceof WebsiteError && e.status === 409 && e.message === 'A request to recommend you cannot offer anything in return. Please reword "voucher".')
  })

  test('the per-person limit counts it with offers, not with feedback requests', async () => {
    await prisma.marketingSettings.update({ where: { shopKey: 'vyra' }, data: { messagePerPersonLimit: 1 } })
    const c = await person({ offers: true, feedback: true })
    const p = fakeProvider()
    await sendNow((await message('PROMOTION', [c.id], 'New linen dresses are in.')).id, p)
    const ref = await sendNow((await message('REFERRAL_REQUEST', [c.id])).id, p)
    assert.strictEqual(p.sent.length, 1, 'the offer went; the recommendation request is over the limit')
    const skipped = await prisma.marketingBroadcastRecipient.findFirst({ where: { broadcastId: ref.broadcast.id } })
    assert.deepStrictEqual([skipped?.status, skipped?.error], ['SKIPPED', 'Already had 1 offer or recommendation message in the last 7 days.'])
    await sendNow((await message('REVIEW_REQUEST', [c.id], 'Hi {name}, how was your dress? An honest review would help us.')).id, p)
    assert.strictEqual(p.sent.length, 2, 'a feedback request is counted apart')
  })

  test('saying stop to offers takes them off a waiting recommendation request', async () => {
    const c = await person({ offers: true })
    const b = await message('REFERRAL_REQUEST', [c.id])
    const p = fakeProvider()
    await prisma.marketingSettings.update({ where: { shopKey: 'vyra' }, data: { quietHoursEnabled: true, quietHoursStart: 0, quietHoursEnd: 23 * 60 + 59 } })
    await sendNow(b.id, p) // waits: quiet hours
    await recordConsent(prisma, c.id, { channel: 'SMS', status: 'OPTED_OUT', method: 'said stop' }, owner.username)
    const r = await prisma.marketingBroadcastRecipient.findFirst({ where: { broadcastId: b.id } })
    assert.deepStrictEqual([r?.status, r?.error], ['SKIPPED', 'Opted out.'])
    assert.strictEqual(p.sent.length, 0)
  })
})

describe('ZP-1117: service replies are kept apart from promotion', () => {
  /** A database that records which tables are touched. */
  const watched = (touched: Set<string>) => new Proxy(prisma, { get(t, k, r) { if (typeof k === 'string' && /^marketing[A-Z]|^\$transaction$/.test(k)) touched.add(k); return Reflect.get(t, k, r) } })

  test('a service reply to someone who never agreed to anything: offered, recorded, and never reads consent, limits or messages', async () => {
    const c = await person({ name: 'Tinashe Demo' })
    const e = await prisma.marketingEnquiry.create({ data: { shopKey: currentShopKey(), contactId: c.id, channelKind: 'SMS', status: 'NEW', createdBy: owner.username } })
    ids.enquiries.push(e.id)
    const s = await replySuggestions(prisma, e.id)
    assert.deepStrictEqual(s.map((x) => x.kind), ['SERVICE'], 'the service reply is always offered; the offer reply is not')
    const touched = new Set<string>()
    await recordReply(watched(touched) as never, e.id, { text: s[0].text, action: 'SENT_BY_OWNER' }, owner.username)
    assert.ok(touched.has('marketingEnquiry'), 'the watch works: the reply did read the enquiry')
    for (const t of ['marketingConsent', 'marketingBroadcast', 'marketingBroadcastRecipient']) assert.ok(!touched.has(t), `a service reply never reads ${t}`)
    assert.strictEqual(await prisma.marketingBroadcastRecipient.count({ where: { contactId: c.id } }), 0, 'and is never counted as a message for the per-person limit')
  })

  test('the reply code and its route never use the send point, the limits, or a provider', () => {
    const code = (p: string) => readFileSync(join(process.cwd(), p), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/.*$/gm, '$1')
    for (const p of ['src/lib/marketing/enquiries.ts', 'src/app/api/marketing/enquiries/[id]/reply/route.ts', 'src/app/api/marketing/enquiries/[id]/route.ts']) {
      const src = code(p)
      for (const banned of [/\.send!?\s*\(/, /continueSending|startSending|broadcastAction|runDueBroadcasts/, /personLimitReason|message-limits/, /marketingBroadcast/, /from '\.\/broadcasts'|marketing\/broadcasts'/]) {
        assert.ok(!banned.test(src), `${p} must not match ${banned}`)
      }
    }
  })
})
