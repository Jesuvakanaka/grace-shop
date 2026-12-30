// ZP-1678, ZP-1560: the numbers Vyra sees of one business, against DATABASE_URL. Made-up data.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { after, beforeEach, test } from 'node:test'
import prisma from '../src/lib/db'
import { readResults } from '../src/lib/plans/results'
import { planDay } from '../src/lib/plans/service'
import { shopDayDate } from '../src/lib/shop-day'

const HOUR = 3600_000, NOW = Date.now(), ago = (h: number) => new Date(NOW - h * HOUR)
const clear = async () => {
  await prisma.$executeRawUnsafe('TRUNCATE "VyraBillEntry", "VyraBill", "ServicePlanChange", "StudioCreditRequest", "StudioEntry", "StudioAttempt", "SupportChange", "SupportVisit", "SupportAccess" RESTART IDENTITY CASCADE')
  await prisma.studioAccount.update({ where: { id: 1 }, data: { available: 0, held: 0 } })
  await prisma.analyticsEvent.deleteMany({ where: { websiteId: { in: ['s', 't'] } } })
  await prisma.captureDraft.deleteMany({ where: { createdBy: 'results-test' } })
  await prisma.product.deleteMany({ where: { itemNumber: { startsWith: 'RESULTS-' } } })
  await prisma.website.deleteMany({ where: { id: { in: ['s', 't'] } } })
}
beforeEach(clear)
after(async () => { await clear(); await prisma.$disconnect() })
const event = (websiteId: string, type: string, at: Date) => prisma.analyticsEvent.create({ data: { eventId: randomUUID(), visitId: randomUUID(), occurredAt: at, day: shopDayDate(planDay(at)), type, websiteId } })
const attempt = (draftId: number, unit: string, cents: number, outcome: 'DELIVERED' | 'UNUSED' | 'UNKNOWN' = 'DELIVERED') => prisma.studioAttempt.create({ data: { draftId, unit, provider: 'made-up', model: 'made-up', outcome, costMicroUsd: cents * 10_000, estimated: outcome === 'UNKNOWN', endedAt: new Date() } })

test('an empty business: nothing is guessed, nothing divides by zero', async () => {
  await prisma.website.create({ data: { id: 's', name: 'Style', createdAt: ago(5) } })
  const r = await readResults(prisma, 30), [w] = r.websites.filter((x) => x.id === 's')
  assert.deepEqual({ first: w.hoursToFirstProduct, open: w.hoursToOpen, day: w.firstDay, products: w.products, last: w.last }, { first: null, open: null, day: null, products: 0, last: { visits: 0, asked: 0 } })
  assert.deepEqual(r.studio, { started: 0, accepted: 0, thrownAway: 0, open: 0, costUsd: 0, estimatedUsd: 0, costPerAcceptedUsd: null, creditsUsd: 0 })
  assert.deepEqual({ ...r.money, ...r.help }, { paidUsd: 0, returnedUsd: 0, waitingUsd: 0, wrong: 0, look: 0, asked: 0, visits: 0, changes: 0 })
  assert.ok(r.databaseMb > 0); for (const bad of [0, 91, 1.5, NaN]) await assert.rejects(readResults(prisma, bad), /1 to 90/)
})

test('two websites, each its own numbers; a thrown-away product counts in the cost', async () => {
  await prisma.website.create({ data: { id: 's', name: 'Secret Style', createdAt: ago(100), openedAt: ago(50), openedBy: 'x' } })
  await prisma.website.create({ data: { id: 't', name: 'Tech', createdAt: ago(20), openedAt: ago(10), openedBy: 'x' } })
  for (const [i, live] of [true, true, false].entries()) await prisma.product.create({ data: { itemNumber: `RESULTS-${i}`, productName: 'Secret dress', published: true, sellingPriceUsd: 5, websiteOffers: { create: { websiteId: 's', title: 'x', imageKeys: ['products/x.webp'], live, createdAt: ago(97.5 - i) } } } })
  for (const h of [49, 30, 27, 25, 3]) await event('s', 'visit_start', ago(h))
  await event('s', 'whatsapp_enquire', ago(40)); await event('s', 'whatsapp_enquire', ago(2)); await event('t', 'visit_start', ago(1)); await event('s', 'visit_start', ago(80 * 24))
  const [s, t] = (await readResults(prisma, 30)).websites.filter((w) => ['s', 't'].includes(w.id))
  assert.deepEqual([s.hoursToFirstProduct, s.hoursToOpen, s.products, s.last, s.firstDay], [2.5, 50, 2, { visits: 5, asked: 2 }, { visits: 3, asked: 1, over: true }])
  assert.deepEqual([t.hoursToFirstProduct, t.hoursToOpen, t.products, t.last, t.firstDay], [null, 10, 0, { visits: 1, asked: 0 }, { visits: 1, asked: 0, over: false }])
  assert.equal((await readResults(prisma, 90)).websites.find((w) => w.id === 's')!.last.visits, 6)

  const draft = async (status: 'APPROVED' | 'REJECTED' | 'READY') => (await prisma.captureDraft.create({ data: { status, imageMode: 'AI', createdBy: 'results-test' } })).id
  const [good, bad, open, gone] = [await draft('APPROVED'), await draft('REJECTED'), await draft('READY'), await draft('READY')]
  await attempt(good, 'listing', 5); await attempt(good, 'photo-0', 16); await attempt(good, 'check-photo-0', 3); await attempt(bad, 'photo-0', 16, 'UNUSED'); await attempt(open, 'photo-0', 16, 'UNKNOWN'); await attempt(gone, 'photo-0', 16)
  await prisma.captureDraft.delete({ where: { id: gone } })
  const { studio } = await readResults(prisma, 30)
  assert.deepEqual(studio, { started: 4, accepted: 1, thrownAway: 2, open: 1, costUsd: 0.72, estimatedUsd: 0.16, costPerAcceptedUsd: 0.72, creditsUsd: 0 })

  // As the person at Vyra sees it: numbers only, and one database that is away does not hide the other.
  const directory = [{ id: 'shop-a', name: 'Shop A', office: 'office.a.example', websites: { s: 's.example', t: 't.example' }, photos: 'p' }, { id: 'shop-b', name: 'Shop B', office: 'office.b.example', websites: { m: 'm.example' }, photos: 'q' }]
  const tool = (...args: string[]) => { const r = spawnSync(process.execPath, ['--import', 'tsx', 'server/results.ts', ...args], { env: { ...process.env, VYRA_DIRECTORY: JSON.stringify(directory), VYRA_DB_SHOP_A: process.env.DATABASE_URL, VYRA_DB_SHOP_B: 'postgresql://nobody:secretword@localhost:1/none' }, encoding: 'utf8' }); return { code: r.status, out: r.stdout + r.stderr } }
  const one = tool('shop-a', '7'); assert.equal(one.code, 0, one.out)
  assert.match(one.out, /website s\n.*first product +2\.5 hours[^\n]*\n.*open to customers +2 days[^\n]*\n.*products shown +2\n.*visits +5, and 2 taps on WhatsApp\n.*first 24 hours +3 visits, 1 taps/)
  assert.match(one.out, /4 products started: 1 accepted, 2 thrown away, 1 open/); assert.match(one.out, /\$0\.72, of which \$0\.16 is an estimate; \$0\.72 for each accepted product/); assert.match(one.out, /paid, less the AI +-\$0\.72/)
  assert.doesNotMatch(one.out, /Secret|Shop A|results-test/)
  const all = tool(); assert.equal(all.code, 1); assert.match(all.out, /website s/); assert.match(all.out, /shop-b: FAILED/); assert.doesNotMatch(all.out, /secretword/)
  assert.match(tool('shop-z').out, /There is no business/); assert.match(tool('shop-a', '91').out, /1 to 90/)
})
