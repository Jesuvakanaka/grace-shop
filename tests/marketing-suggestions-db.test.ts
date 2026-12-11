// ZP-1128 (MM-12) step 4: care tip, back in stock and buy again drafts, against DATABASE_URL with a fake provider
// (no network). Drafts only; normal approval; the price and availability in the words are checked again at approval
// and at send. Only touches rows it creates; settings and channel rows are restored afterwards.
import { describe, test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert'

process.env.JWT_SECRET = process.env.JWT_SECRET || 'zp1128-sug-secret-0123456789abcdef0123'

import prisma from '../src/lib/db'
import { broadcastAction, computeAudience, getBroadcastDetail, updateBroadcast, type BroadcastDeps } from '../src/lib/marketing/broadcasts'
import { createContact, listContacts, recordConsent } from '../src/lib/marketing/contacts'
import type { Connector, ConnectorMessage } from '../src/lib/marketing/connectors/types'
import { encryptJson } from '../src/lib/marketing/secrets'
import { getSettings } from '../src/lib/marketing/settings'
import { segmentMembers } from '../src/lib/marketing/segments'
import { createSuggestedDraft, productWordProblems, suggestionProducts, suggestionWords, type SuggestionProduct } from '../src/lib/marketing/suggestions'
import { listFollowUps, createFollowUp } from '../src/lib/marketing/followups'
import { eraseContact } from '../src/lib/marketing/privacy'
import { currentShopKey } from '../src/lib/shop-key'
import { createToken } from '../src/lib/auth'
import { GET as productsRoute, POST as makeRoute } from '../src/app/api/marketing/message-suggestions/route'
import { WebsiteError } from '../src/lib/website/http'

const owner = { username: 'zp1128-sug', role: 'OWNER' as const }
const staff = { username: 'zp1128-sug-staff', role: 'STAFF' as const }
const SMS_CREDS = { accountSid: 'AC' + 'd'.repeat(32), authToken: 'TWILIO-SECRET', from: '+12025550126' }
const HOSTS = ['vyra.example']
const savedEnv = { live: process.env.GRACE_MARKETING_LIVE, env: process.env.GRACE_ENV, hosts: process.env.GRACE_STOREFRONT_HOSTS }
let saved: Record<string, unknown> | null = null
let savedChannels: { id: number; status: string }[] = []
let channelId = 0
const ids = { contacts: [] as number[], sales: [] as number[], broadcasts: [] as number[], enquiries: [] as number[], products: [] as number[], followUps: [] as number[] }
const tag = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`
let seq = Math.floor(Math.random() * 9_000_000)
const phone = () => `+26377${String(1_000_000 + (seq++ % 9_000_000)).padStart(7, '0')}`
const DAY = 86_400_000

async function product(o: Partial<{ care: string | null; price: number; priceDisplay: 'SHOW_PRICE' | 'ASK_FOR_PRICE'; quantity: number; published: boolean; listingType: 'IN_STOCK' | 'PRE_ORDER'; name: string }> = {}) {
  const n = ids.products.length
  const p = await prisma.product.create({ data: {
    itemNumber: `ZP1128S-${tag}-${n}`, productName: o.name ?? `Demo linen dress ${tag} ${n}`, slug: `zp1128s-${tag}-${n}`,
    published: o.published ?? true, listingType: o.listingType ?? 'IN_STOCK', currentQuantity: o.quantity ?? 5,
    care: o.care === undefined ? 'Wash cold, inside out. Dry in the shade' : o.care, sellingPriceUsd: o.price ?? 40, priceDisplay: o.priceDisplay ?? 'SHOW_PRICE',
  } })
  ids.products.push(p.id)
  return p
}
async function person(o: { offers?: boolean; feedback?: boolean; name?: string } = {}) {
  const c = await createContact(prisma, { name: o.name ?? 'Rudo Demo', phone: phone() }, owner.username)
  ids.contacts.push(c.id)
  if (o.offers) await recordConsent(prisma, c.id, { channel: 'SMS', status: 'OPTED_IN', method: 'said yes at the till' }, owner.username)
  if (o.feedback) await recordConsent(prisma, c.id, { channel: 'SMS', purpose: 'FEEDBACK', status: 'OPTED_IN', method: 'said yes to review requests' }, owner.username)
  return c
}
async function bought(c: { phone: string | null } | null, productId: number, o: { daysAgo?: number; status?: string; total?: number } = {}) {
  const total = o.total ?? 40
  const s = await prisma.sale.create({ data: {
    saleDate: new Date(Date.now() - (o.daysAgo ?? 10) * DAY), paymentType: 'CASH', customerPhone: c?.phone ?? null, totalAmount: total, cashAmount: total,
    status: o.status ?? 'COMPLETED', createdBy: owner.username, items: { create: [{ productId, quantity: 1, unitPrice: total, totalAmount: total }] },
  }, include: { items: true } })
  ids.sales.push(s.id)
  return s
}
async function asked(contactId: number, productId: number, daysAgo = 20) {
  const e = await prisma.marketingEnquiry.create({ data: { shopKey: currentShopKey(), contactId, channelKind: 'WHATSAPP', status: 'NEW', productIds: [productId], createdBy: owner.username, createdAt: new Date(Date.now() - daysAgo * DAY) } })
  ids.enquiries.push(e.id)
  return e
}
async function draft(kind: string, productId: number) {
  const r = await createSuggestedDraft(prisma, { kind, productId, channelKind: 'SMS' }, owner.username, { storefrontHosts: HOSTS })
  ids.broadcasts.push(r.id)
  return r.id
}
const refusal = async (kind: string, productId: number) => {
  try { await draft(kind, productId); return null } catch (e) { assert.ok(e instanceof WebsiteError); return { status: e.status, message: e.message } }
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
const depsFor = (connector: Connector, extra: Partial<BroadcastDeps> = {}): BroadcastDeps => ({ fetch: async () => { throw new Error('the fake provider must be used') }, baseUrl: 'https://vyra.example', getConnector: () => connector, sleep: async () => {}, now: () => new Date('2026-11-30T10:00:00Z'), ...extra })
const approve = async (id: number, deps: BroadcastDeps) => { await broadcastAction(prisma, id, 'submit', staff, deps); return broadcastAction(prisma, id, 'approve', owner, deps) }
const which = (list: number[], people: { id: number }[]) => people.map((p) => p.id).filter((id) => list.includes(id)).sort((x, y) => x - y)

before(async () => {
  const s = await getSettings(prisma)
  saved = { liveEnabled: s.liveEnabled, messageDailyCap: s.messageDailyCap, messagePerPersonLimit: s.messagePerPersonLimit, quietHoursEnabled: s.quietHoursEnabled, quietHoursStart: s.quietHoursStart, quietHoursEnd: s.quietHoursEnd, policyDelivery: s.policyDelivery }
  savedChannels = await prisma.marketingChannel.findMany({ where: { kind: 'SMS' }, select: { id: true, status: true } })
  await prisma.marketingChannel.updateMany({ where: { id: { in: savedChannels.map((c) => c.id) } }, data: { status: 'NOT_CONNECTED' } })
  channelId = (await prisma.marketingChannel.create({ data: { kind: 'SMS', name: 'ZP1128 sug SMS', status: 'CONNECTED', credentialsEnc: encryptJson(SMS_CREDS), tokenHint: '1234', externalId: SMS_CREDS.accountSid } })).id
  process.env.GRACE_STOREFRONT_HOSTS = HOSTS[0]
})

after(async () => {
  await prisma.marketingFollowUp.deleteMany({ where: { id: { in: ids.followUps } } })
  await prisma.marketingBroadcast.deleteMany({ where: { id: { in: ids.broadcasts } } })
  await prisma.marketingEnquiry.deleteMany({ where: { id: { in: ids.enquiries } } })
  await prisma.saleRefund.deleteMany({ where: { saleId: { in: ids.sales } } })
  await prisma.saleItem.deleteMany({ where: { saleId: { in: ids.sales } } })
  await prisma.sale.deleteMany({ where: { id: { in: ids.sales } } })
  await prisma.product.deleteMany({ where: { id: { in: ids.products } } })
  await prisma.marketingContact.deleteMany({ where: { id: { in: ids.contacts } } })
  await prisma.marketingChannel.delete({ where: { id: channelId } })
  for (const c of savedChannels) await prisma.marketingChannel.update({ where: { id: c.id }, data: { status: c.status } })
  // Only this file's rows: its own actors, and anything recorded about the messages, contacts and follow-ups it made.
  await prisma.marketingAuditLog.deleteMany({ where: { OR: [{ actor: { in: [owner.username, staff.username] } }, { entity: 'broadcast', entityId: { in: ids.broadcasts } }, { entity: 'contact', entityId: { in: ids.contacts } }, { entity: 'followup', entityId: { in: ids.followUps } }] } })
  if (saved) {
    await prisma.marketingSettings.update({ where: { shopKey: 'vyra' }, data: saved })
    // The shared settings row is exactly as it was before this file ran (it was left at quiet 00:00 to 23:59 once).
    const s = await getSettings(prisma)
    assert.deepStrictEqual(Object.fromEntries(Object.keys(saved).map((k) => [k, (s as unknown as Record<string, unknown>)[k]])), saved)
  }
  for (const [k, v] of [['GRACE_MARKETING_LIVE', savedEnv.live], ['GRACE_ENV', savedEnv.env], ['GRACE_STOREFRONT_HOSTS', savedEnv.hosts]] as const) {
    if (v === undefined) delete process.env[k]; else process.env[k] = v
  }
  await prisma.$disconnect()
})

beforeEach(async () => {
  process.env.GRACE_MARKETING_LIVE = 'true'; process.env.GRACE_ENV = 'production'
  await prisma.marketingSettings.update({ where: { shopKey: 'vyra' }, data: { liveEnabled: true, messageDailyCap: 10000, messagePerPersonLimit: 20, quietHoursEnabled: false } })
})

describe('ZP-1128 step 4: the words (fixed templates, from the product\'s own fields only)', () => {
  const p: SuggestionProduct = { id: 1, productName: 'Linen dress', publicName: 'Sage linen dress', published: true, listingType: 'IN_STOCK', currentQuantity: 3, preorderShipFrom: null, preorderShipTo: null, wholesalePriceUsd: null, wholesaleMinQuantity: null, care: 'Wash cold, inside out. Dry in the shade', sellingPriceUsd: 40, priceDisplay: 'SHOW_PRICE', slug: 'sage-linen-dress' }
  const link = 'https://vyra.example/vyra/p/sage-linen-dress'
  test('each kind, word for word; no stock number, no urgency; price only when the website shows it', () => {
    assert.deepStrictEqual(suggestionWords('CARE_TIP', p, null), { name: 'Care tip: Sage linen dress', subject: 'Caring for your Sage linen dress', text: 'Hi {name}, a care tip for your Sage linen dress: Wash cold, inside out. Dry in the shade. Thank you for shopping with us.' })
    assert.deepStrictEqual(suggestionWords('BACK_IN_STOCK', p, link), { name: 'Back in stock: Sage linen dress', subject: 'Sage linen dress is back in stock', text: 'Hi {name}, you asked us about Sage linen dress. It is back in stock at $40. You can see it here: https://vyra.example/vyra/p/sage-linen-dress' })
    assert.deepStrictEqual(suggestionWords('BUY_AGAIN', p, link), { name: 'Buy again: Sage linen dress', subject: 'Sage linen dress', text: 'Hi {name}, thank you for buying Sage linen dress from us. If you would like another, it is here at $40: https://vyra.example/vyra/p/sage-linen-dress' })
    assert.strictEqual(suggestionWords('BUY_AGAIN', { ...p, priceDisplay: 'ASK_FOR_PRICE' }, link).text, 'Hi {name}, thank you for buying Sage linen dress from us. If you would like another, it is here: https://vyra.example/vyra/p/sage-linen-dress')
    assert.strictEqual(suggestionWords('BACK_IN_STOCK', { ...p, sellingPriceUsd: 39.5 }, link).text.includes('at $39.50.'), true)
    for (const k of ['CARE_TIP', 'BACK_IN_STOCK', 'BUY_AGAIN'] as const) {
      const w = suggestionWords(k, { ...p, currentQuantity: 2 }, link).text
      assert.ok(!/\b2\b|hurry|today|now|last|only|limited/i.test(w), `${k} has no stock number and no urgency`)
      assert.deepStrictEqual(productWordProblems(w, p), [], `${k} passes its own check`)
    }
  })

  test('the price and stock check on words, in plain words', () => {
    assert.deepStrictEqual(productWordProblems('Now $45.', p), ['The price in this message ($45) is not the price of Sage linen dress now ($40). Update the words, then save.'])
    assert.deepStrictEqual(productWordProblems('It is US$40.00 and USD 40', p), [])
    assert.deepStrictEqual(productWordProblems('Only $40', { ...p, priceDisplay: 'ASK_FOR_PRICE' }), ['This message gives a price ($40), but Sage linen dress does not show a price on the website now. Remove the price, then save.'])
    assert.deepStrictEqual(productWordProblems('Back in stock, only 3 left', p), ['Leave out how many are left ("only 3"): that number is not checked again before sending.'])
    assert.deepStrictEqual(productWordProblems('We have 4 left', p).length, 1)
  })
})

describe('ZP-1128 step 4: making a draft', () => {
  test('a draft only: DRAFT, offers consent, the product group; nothing planned or sent; one activity row', async () => {
    const pr = await product()
    const id = await draft('BUY_AGAIN', pr.id)
    const b = await prisma.marketingBroadcast.findUniqueOrThrow({ where: { id } })
    assert.deepStrictEqual({ status: b.status, purpose: b.purpose, suggestion: b.suggestion, productId: b.productId, channelKind: b.channelKind, approvedAt: b.approvedAt }, { status: 'DRAFT', purpose: 'PROMOTION', suggestion: 'BUY_AGAIN', productId: pr.id, channelKind: 'SMS', approvedAt: null })
    assert.deepStrictEqual(b.audienceFilter, { segment: 'BOUGHT_PRODUCT', segmentMonths: 12, productId: pr.id })
    assert.strictEqual(b.text, `Hi {name}, thank you for buying ${pr.productName} from us. If you would like another, it is here at $40: https://vyra.example/vyra/p/${pr.slug}`)
    assert.strictEqual(await prisma.marketingBroadcastRecipient.count({ where: { broadcastId: id } }), 0)
    const audit = await prisma.marketingAuditLog.findMany({ where: { entity: 'broadcast', entityId: id } })
    assert.deepStrictEqual(audit.map((a) => [a.action, a.detail]), [['broadcast.create', { channel: 'SMS', suggestion: 'BUY_AGAIN' }]])
    const care = await prisma.marketingBroadcast.findUniqueOrThrow({ where: { id: await draft('CARE_TIP', pr.id) } })
    assert.strictEqual(care.purpose, 'PROMOTION', 'a care tip needs a yes to offers too')
    const back = await prisma.marketingBroadcast.findUniqueOrThrow({ where: { id: await draft('BACK_IN_STOCK', pr.id) } })
    assert.deepStrictEqual(back.audienceFilter, { segment: 'ASKED_PRODUCT', segmentMonths: 12, productId: pr.id })
  })

  test('each refusal is one plain line', async () => {
    assert.deepStrictEqual(await refusal('CARE_TIP', (await product({ care: null, name: 'No care demo' })).id), { status: 409, message: 'No care demo has no care instructions yet. Add them to the product first.' })
    assert.deepStrictEqual(await refusal('BACK_IN_STOCK', (await product({ listingType: 'PRE_ORDER', name: 'Pre-order demo' })).id), { status: 409, message: 'Pre-order demo is on pre-order, not in stock, so a back-in-stock message cannot be made.' })
    assert.deepStrictEqual(await refusal('BACK_IN_STOCK', (await product({ quantity: 0, name: 'Sold out demo' })).id), { status: 409, message: '"Sold out demo" is sold out, so it is not marketed. Add stock or choose another piece.' })
    assert.deepStrictEqual(await refusal('BUY_AGAIN', (await product({ published: false, name: 'Withdrawn demo' })).id), { status: 409, message: '"Withdrawn demo" is not on the website any more, so it is not marketed. Publish it again or choose another piece.' })
    const long = await product({ care: 'Hand wash. '.repeat(30), name: 'Long care demo' })
    assert.match((await refusal('CARE_TIP', long.id))!.message, /too long for .*Choose email, or shorten the care instructions/)
    assert.deepStrictEqual(await refusal('SOMETHING', long.id), { status: 400, message: 'Choose what kind of message to start.' })
    assert.deepStrictEqual(await refusal('CARE_TIP', 0), { status: 400, message: 'Choose the product.' })
  })

  test('the product list: the 8 newest published before typing, a search after 2 letters', async () => {
    const pr = await product({ name: `Findme kaftan ${tag}` })
    await product({ published: false, name: `Findme hidden ${tag}` })
    const newest = await suggestionProducts(prisma, '')
    assert.ok(newest.length <= 8 && newest.some((x) => x.id === pr.id))
    assert.deepStrictEqual((await suggestionProducts(prisma, `findme kaftan ${tag}`)).map((x) => x.id), [pr.id])
    assert.deepStrictEqual((await suggestionProducts(prisma, `Findme hidden ${tag}`)), [], 'unpublished products are not offered')
  })
})

describe('ZP-1128 step 4: product groups follow every rule of the other groups', () => {
  test('bought this product: exact links only, consent by purpose, refunds, erased, another shop, the gap line', async () => {
    const pr = await product(); const other = await product()
    const yes = await person({ offers: true }); await bought(yes, pr.id)
    const feedbackOnly = await person({ feedback: true }); await bought(feedbackOnly, pr.id)
    const otherBuyer = await person({ offers: true }); await bought(otherBuyer, other.id)
    const fullRefund = await person({ offers: true }); const sf = await bought(fullRefund, pr.id)
    await prisma.saleRefund.create({ data: { saleId: sf.id, refundDate: new Date(), amount: 40, method: 'CASH', reason: 'demo', createdBy: owner.username } })
    const lineRefund = await person({ offers: true }); const sl = await bought(lineRefund, pr.id)
    await prisma.saleItem.create({ data: { saleId: sl.id, productId: other.id, quantity: 1, unitPrice: 40, totalAmount: 40 } })
    await prisma.sale.update({ where: { id: sl.id }, data: { totalAmount: 80, cashAmount: 80 } })
    await prisma.saleRefund.create({ data: { saleId: sl.id, saleItemId: sl.items[0].id, refundDate: new Date(), amount: 40, method: 'CASH', reason: 'demo', createdBy: owner.username } })
    const cancelled = await person({ offers: true }); await bought(cancelled, pr.id, { status: 'CANCELLED' })
    const erased = await person({ offers: true }); await bought(erased, pr.id)
    await eraseContact(prisma, erased.id, owner.username, null)
    const elsewhere = await person({ offers: true }); await bought(elsewhere, pr.id)
    await prisma.$executeRawUnsafe('UPDATE "MarketingContact" SET "shopKey" = $1 WHERE id = $2', 'another-shop', elsewhere.id)
    try {
      await bought(null, pr.id) // a sale with no phone: counted in the gap, never guessed
      const m = await segmentMembers(prisma, { segment: 'BOUGHT_PRODUCT', months: 12, productId: pr.id })
      assert.deepStrictEqual(which(m.contactIds, [yes, feedbackOnly, otherBuyer, fullRefund, lineRefund, cancelled, erased, elsewhere]), [yes.id, feedbackOnly.id].sort((x, y) => x - y))
      assert.ok(m.gap && m.gap.unmatched >= 1, 'the sale that matches nobody is in the gap line')
      const id = await draft('BUY_AGAIN', pr.id)
      const d = await getBroadcastDetail(prisma, id)
      assert.deepStrictEqual({ kind: d.audience.segment?.kind, eligible: d.audience.eligible, matched: d.audience.matched, noConsent: d.audience.withheld.noConsent }, { kind: 'BOUGHT_PRODUCT', eligible: 1, matched: 2, noConsent: 1 })
      assert.ok(d.audience.segment?.gap && d.audience.segment.gap.unmatched >= 1)
      const before = await prisma.marketingContact.count()
      await computeAudience(prisma, { channelKind: 'SMS', audienceFilter: { segment: 'BOUGHT_PRODUCT', productId: pr.id } })
      assert.strictEqual(await prisma.marketingContact.count(), before, 'a group never creates a contact')
    } finally {
      await prisma.$executeRawUnsafe('UPDATE "MarketingContact" SET "shopKey" = $1 WHERE id = $2', currentShopKey(), elsewhere.id)
    }
  })

  test('asked about this product, minus people who have bought it since they asked', async () => {
    const pr = await product(); const other = await product()
    const waiting = await person({ offers: true }); await asked(waiting.id, pr.id, 20)
    const boughtSince = await person({ offers: true }); await asked(boughtSince.id, pr.id, 20); await bought(boughtSince, pr.id, { daysAgo: 5 })
    const boughtBefore = await person({ offers: true }); await bought(boughtBefore, pr.id, { daysAgo: 60 }); await asked(boughtBefore.id, pr.id, 20)
    const boughtOther = await person({ offers: true }); await asked(boughtOther.id, pr.id, 20); await bought(boughtOther, other.id, { daysAgo: 5 })
    const refundedSince = await person({ offers: true }); await asked(refundedSince.id, pr.id, 20)
    const rs = await bought(refundedSince, pr.id, { daysAgo: 5 })
    await prisma.saleRefund.create({ data: { saleId: rs.id, refundDate: new Date(), amount: 40, method: 'CASH', reason: 'demo', createdBy: owner.username } })
    const askedOther = await person({ offers: true }); await asked(askedOther.id, other.id, 20)
    const tooLongAgo = await person({ offers: true }); await asked(tooLongAgo.id, pr.id, 400)
    const erased = await person({ offers: true }); await asked(erased.id, pr.id, 20)
    await eraseContact(prisma, erased.id, owner.username, null)
    const m = await segmentMembers(prisma, { segment: 'ASKED_PRODUCT', months: 12, productId: pr.id })
    assert.deepStrictEqual(m.contactIds, [waiting.id, boughtBefore.id, boughtOther.id, refundedSince.id].sort((x, y) => x - y))
    assert.strictEqual(m.boughtSince, 1)
    const id = await draft('BACK_IN_STOCK', pr.id)
    const d = await getBroadcastDetail(prisma, id)
    assert.deepStrictEqual({ kind: d.audience.segment?.kind, boughtSince: d.audience.segment?.boughtSince, eligible: d.audience.eligible }, { kind: 'ASKED_PRODUCT', boughtSince: 1, eligible: 4 })
  })

  test('a product group needs its product, and only a product group takes one', async () => {
    await assert.rejects(computeAudience(prisma, { channelKind: 'SMS', audienceFilter: { segment: 'BOUGHT_PRODUCT' } }), /Choose the product for this group\./)
    await assert.rejects(computeAudience(prisma, { channelKind: 'SMS', audienceFilter: { segment: 'PAST_BUYERS', productId: 3 } }), /Only a group about one product takes a product\./)
  })
})

describe('ZP-1128 step 4: approval and sending, with the price and stock checked again', () => {
  test('normal approval; the approved list is fixed; it goes through the one send point with the limits', async () => {
    const pr = await product()
    const a = await person({ offers: true, name: 'Tariro Demo' }); await bought(a, pr.id)
    const id = await draft('BUY_AGAIN', pr.id)
    const p = fakeProvider()
    const approved = await approve(id, depsFor(p.connector))
    assert.deepStrictEqual({ count: approved.broadcast.approvedCount, ids: (approved.broadcast.approvedAudience as { contactIds: number[] }).contactIds }, { count: 1, ids: [a.id] })
    const late = await person({ offers: true }); await bought(late, pr.id) // after approval: not added
    await prisma.marketingSettings.update({ where: { shopKey: 'vyra' }, data: { quietHoursEnabled: true, quietHoursStart: 0, quietHoursEnd: 23 * 60 + 59 } })
    const quiet = await broadcastAction(prisma, id, 'send', owner, depsFor(p.connector))
    assert.match(quiet.run?.stoppedBecause ?? '', /^Quiet hours/, 'quiet hours apply')
    assert.strictEqual(p.sent.length, 0)
    await prisma.marketingSettings.update({ where: { shopKey: 'vyra' }, data: { quietHoursEnabled: false } })
    const { continueSending } = await import('../src/lib/marketing/broadcasts')
    await continueSending(prisma, id, owner, depsFor(p.connector))
    assert.deepStrictEqual(p.sent.map((m) => [m.to, m.text]), [[a.phone, `Hi Tariro, thank you for buying ${pr.productName} from us. If you would like another, it is here at $40: https://vyra.example/vyra/p/${pr.slug}?src=${(await prisma.marketingBroadcast.findUniqueOrThrow({ where: { id } })).trackingTag}`]])
  })

  test('the price changes after approval: the send is blocked with a plain reason and nothing goes out', async () => {
    const pr = await product({ price: 40 })
    const a = await person({ offers: true }); await bought(a, pr.id)
    const id = await draft('BUY_AGAIN', pr.id)
    const p = fakeProvider()
    await approve(id, depsFor(p.connector))
    await prisma.product.update({ where: { id: pr.id }, data: { sellingPriceUsd: 45 } })
    const why = `The price in this message ($40) is not the price of ${pr.productName} now ($45). Update the words, then save.`
    await assert.rejects(broadcastAction(prisma, id, 'send', owner, depsFor(p.connector)), (e: unknown) => e instanceof WebsiteError && e.status === 409 && e.message === why)
    assert.strictEqual(p.sent.length, 0)
    assert.ok((await getBroadcastDetail(prisma, id)).blockedReasons.includes(why))
    assert.strictEqual((await prisma.marketingBroadcast.findUniqueOrThrow({ where: { id } })).status, 'APPROVED')
    // The owner updates the words: back to a draft, approved again, then it goes.
    const b = await prisma.marketingBroadcast.findUniqueOrThrow({ where: { id } })
    await updateBroadcast(prisma, id, { text: b.text.replace('$40', '$45'), revision: b.revision }, owner)
    await approve(id, depsFor(p.connector))
    await broadcastAction(prisma, id, 'send', owner, depsFor(p.connector))
    assert.strictEqual(p.sent.length, 1)
  })

  test('the price changes during a send: the rest stop with the reason', async () => {
    const pr = await product({ price: 40 })
    const a = await person({ offers: true }); await bought(a, pr.id)
    const b2 = await person({ offers: true }); await bought(b2, pr.id)
    const id = await draft('BUY_AGAIN', pr.id)
    const p = fakeProvider()
    await approve(id, depsFor(p.connector))
    const r = await broadcastAction(prisma, id, 'send', owner, depsFor(p.connector, { sleep: async () => { await prisma.product.update({ where: { id: pr.id }, data: { sellingPriceUsd: 50 } }) } }))
    assert.strictEqual(p.sent.length, 1)
    assert.match(r.run?.stoppedBecause ?? '', /is not the price of .* now \(\$50\)/)
  })

  test('a price before approval, a stock number, a sold-out piece and a pre-order are each refused at approval', async () => {
    const pr = await product({ price: 40 })
    const a = await person({ offers: true }); await bought(a, pr.id); await asked(a.id, pr.id, 30)
    const p = fakeProvider()
    const id = await draft('BUY_AGAIN', pr.id)
    await prisma.product.update({ where: { id: pr.id }, data: { sellingPriceUsd: 42 } })
    await assert.rejects(approve(id, depsFor(p.connector)), /is not the price of .* now \(\$42\)/)

    await prisma.product.update({ where: { id: pr.id }, data: { sellingPriceUsd: 40 } })
    const back = await draft('BACK_IN_STOCK', pr.id)
    const b = await prisma.marketingBroadcast.findUniqueOrThrow({ where: { id: back } })
    await updateBroadcast(prisma, back, { text: `${b.text} Only 2 left.`, revision: b.revision }, owner)
    await assert.rejects(approve(back, depsFor(p.connector)), /Leave out how many are left \("Only 2"\)/)

    const care = await draft('CARE_TIP', pr.id)
    await prisma.product.update({ where: { id: pr.id }, data: { currentQuantity: 0 } })
    await assert.rejects(approve(care, depsFor(p.connector)), /is sold out, so it is not marketed/)

    await prisma.product.update({ where: { id: pr.id }, data: { currentQuantity: 5, listingType: 'PRE_ORDER' } })
    const fresh = await prisma.marketingBroadcast.findUniqueOrThrow({ where: { id: back } })
    await updateBroadcast(prisma, back, { text: fresh.text.replace(' Only 2 left.', ''), revision: fresh.revision }, owner)
    await assert.rejects(approve(back, depsFor(p.connector)), /is not in stock now, so this back-in-stock message cannot go out/)

    await prisma.product.delete({ where: { id: pr.id } }).catch(() => {})
    assert.strictEqual(p.sent.length, 0)
  })

  test('the truth checker runs on the words: an unknown delivery policy cannot be promised', async () => {
    const pr = await product()
    const a = await person({ offers: true }); await bought(a, pr.id)
    const id = await draft('BUY_AGAIN', pr.id)
    const s = await getSettings(prisma)
    const was = s.policyDelivery
    await prisma.marketingSettings.update({ where: { shopKey: 'vyra' }, data: { policyDelivery: null } })
    try {
      const b = await prisma.marketingBroadcast.findUniqueOrThrow({ where: { id } })
      await updateBroadcast(prisma, id, { text: `${b.text} Free delivery.`, revision: b.revision }, owner)
      await assert.rejects(approve(id, depsFor(fakeProvider().connector)), /talks about delivery/)
    } finally {
      await prisma.marketingSettings.update({ where: { shopKey: 'vyra' }, data: { policyDelivery: was } })
    }
  })
})

describe('ZP-1128 step 4: a follow-up\'s person links to their contact', () => {
  test('the link opens that one person; an erased person has no link and is not listed', async () => {
    const c = await person({ name: 'Nyasha Demo' })
    const t = await createFollowUp(prisma, { contactId: c.id, dueAt: new Date(Date.now() - DAY).toISOString(), note: 'Fitting' }, owner.username)
    ids.followUps.push(t.id)
    const it = (await listFollowUps(prisma, { view: 'due' })).items.find((x) => x.key === `task-${t.id}`)
    assert.strictEqual(it?.contactHref, `/marketing/contacts?contact=${c.id}`)
    assert.deepStrictEqual((await listContacts(prisma, { id: c.id })).contacts.map((x) => x.id), [c.id])
    const gone = await person({ name: 'Erased Demo' })
    const t2 = await createFollowUp(prisma, { contactId: gone.id, dueAt: new Date(Date.now() - DAY).toISOString() }, owner.username)
    ids.followUps.push(t2.id)
    const closed = await prisma.marketingFollowUp.update({ where: { id: t2.id }, data: { status: 'DONE', closedAt: new Date(), closedBy: owner.username } })
    await eraseContact(prisma, gone.id, owner.username, null)
    const done = (await listFollowUps(prisma, { view: 'done' })).items.find((x) => x.key === `task-${closed.id}`)
    assert.strictEqual(done?.contactHref, null)
    assert.deepStrictEqual((await listContacts(prisma, { id: gone.id })).contacts, [])
  })
})

describe('ZP-1128 step 4: the suggestion route is for the owner only and only makes drafts', () => {
  test('401 signed out, 403 staff; the owner lists products and makes a draft', async () => {
    const pr = await product()
    const ownerCookie = `auth-token=${await createToken(1, owner.username, 'OWNER')}`
    const staffCookie = `auth-token=${await createToken(2, staff.username, 'STAFF')}`
    const req = (cookie?: string, body?: unknown) => new Request(`http://localhost/api/marketing/message-suggestions${body ? '' : `?q=${encodeURIComponent(pr.productName)}`}`, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) })
    assert.strictEqual((await productsRoute(req())).status, 401)
    assert.strictEqual((await productsRoute(req(staffCookie))).status, 403)
    assert.strictEqual((await makeRoute(req(staffCookie, { kind: 'CARE_TIP', productId: pr.id }))).status, 403)
    const list = await productsRoute(req(ownerCookie))
    assert.deepStrictEqual(((await list.json()) as { products: { id: number }[] }).products.map((x) => x.id), [pr.id])
    const made = await makeRoute(req(ownerCookie, { kind: 'CARE_TIP', productId: pr.id, channelKind: 'EMAIL' }))
    assert.strictEqual(made.status, 201)
    const { id } = (await made.json()) as { id: number }
    ids.broadcasts.push(id)
    const b = await prisma.marketingBroadcast.findUniqueOrThrow({ where: { id } })
    assert.deepStrictEqual({ status: b.status, subject: b.subject }, { status: 'DRAFT', subject: `Caring for your ${pr.productName}` })
    const refused = await makeRoute(req(ownerCookie, { kind: 'CARE_TIP', productId: (await product({ care: '' })).id }))
    assert.strictEqual(refused.status, 409)
    assert.match(((await refused.json()) as { error: string }).error, /has no care instructions yet/)
  })
})
