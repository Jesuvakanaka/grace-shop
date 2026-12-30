// ZP-1667, ZP-1666: the owner's agreement and the request for credits, against DATABASE_URL. No money and no AI.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { after, beforeEach, test } from 'node:test'
import prisma from '../src/lib/db'
import { STUDIO_PRICE, STUDIO_TERMS, WEBSITE_TERMS, websitePrice } from '../src/lib/plans/agreement'
import { agree, hasAgreed, needStudioAgreed, studioAgreement } from '../src/lib/plans/agreements'
import { syncMessages } from '../src/lib/plans/message-store'
import { post, readBalance } from '../src/lib/studio/credits'
import { answerRequest, askForCredits, openRequest, takeBack } from '../src/lib/studio/requests'

const clear = async () => {
  await prisma.$executeRawUnsafe('TRUNCATE "ServiceAgreement", "StudioCreditRequest", "StudioEntry" RESTART IDENTITY')
  await prisma.ownerMessage.deleteMany({ where: { kind: 'credits' } })
  await prisma.studioAccount.update({ where: { id: 1 }, data: { available: 0, held: 0, monthlyLimit: null } })
}
beforeEach(clear)
after(async () => { await clear(); await prisma.$disconnect() })
const refusal = (status: number, words: RegExp) => (e: { status?: number; message: string }) => e.status === status && words.test(e.message)

test('the prices on the screen are the offer’s', () => {
  assert.equal(STUDIO_PRICE, '100 credits cost $1. A description uses 5 credits and a photo 25.')
  assert.match(websitePrice('trial', null)!, /^Free for 14 days .* up to 20 products\. .* start at \$15 a month\. .* kept for 60 days\.$/)
  assert.equal(websitePrice('paid', 'plus'), 'The Plus plan: $30 a month, less any discount you agreed with Vyra.')
  assert.equal(websitePrice('paid', null), 'The price you agreed with Vyra.'); assert.equal(websitePrice('none', 'plus'), null)
  assert.match(WEBSITE_TERMS.points.join(' '), /7 more days[^]*at least 90 days[^]*without a penalty/)
  assert.match(STUDIO_TERMS.points.join(' '), /correct it free[^]*sent to the AI companies/)
})
test('a yes counts for the words and the price that were on the screen, once', async () => {
  const website = { ...WEBSITE_TERMS, price: websitePrice('trial', null)! }
  assert.equal(await hasAgreed(prisma, 'website:a', website), false)
  await assert.rejects(agree(prisma, 'website:a', website, { version: website.version, price: 'Free for ever' }, 'tendai'), refusal(409, /changed\. Read them again/))
  await assert.rejects(agree(prisma, 'website:a', website, {}, 'tendai'), refusal(409, /Read them again/))
  await Promise.all([1, 2, 3].map(() => agree(prisma, 'website:a', website, website, 'tendai')))
  assert.equal(await prisma.serviceAgreement.count(), 1); assert.equal(await hasAgreed(prisma, 'website:a', website), true)
  assert.equal(await hasAgreed(prisma, 'website:b', website), false, 'another website is another yes')
  const paid = { ...website, price: websitePrice('paid', 'plus')! }
  assert.equal(await hasAgreed(prisma, 'website:a', paid), false, 'another price is asked again')
  assert.equal(await hasAgreed(prisma, 'website:a', { ...website, version: 'website-2' }), false)
  const [row] = await prisma.serviceAgreement.findMany(); assert.deepEqual([row.service, row.version, row.price, row.agreedBy], ['website:a', 'website-1', website.price, 'tendai'])
  await assert.rejects(prisma.serviceAgreement.update({ where: { id: row.id }, data: { price: 'x' } }), /never edited/); await assert.rejects(prisma.serviceAgreement.delete({ where: { id: row.id } }), /never edited/)
})
test('AI photos do not start before the owner agreed; credits alone are not a yes', async () => {
  await post(prisma, 'FUND', 500, 'pay-1', 'vyra')
  await assert.rejects(needStudioAgreed(prisma), refusal(409, /owner has to agree/))
  assert.deepEqual((await readBalance(prisma)).agreement, studioAgreement)
  await agree(prisma, 'studio', studioAgreement, studioAgreement, 'tendai'); await needStudioAgreed(prisma)
  assert.equal((await readBalance(prisma)).agreement, null)
})
test('asking for credits adds nothing, and asking twice is one request', async () => {
  for (const bad of [0, 50, 150, -100, 10_100, 1.5, '500', null]) await assert.rejects(askForCredits(prisma, bad, 'tendai'), refusal(400, /in hundreds/), String(bad))
  await Promise.all([1, 2, 3].map(() => askForCredits(prisma, 1000, 'tendai')))
  assert.equal(await prisma.studioCreditRequest.count(), 1)
  const b = await readBalance(prisma); assert.deepEqual([b.available, b.request?.credits, b.request?.usd], [0, 1000, 10])
  await assert.rejects(askForCredits(prisma, 500, 'tendai'), refusal(409, /already asked for 1,000/))
  await takeBack(prisma); await takeBack(prisma); assert.equal(await openRequest(prisma), null)
  await askForCredits(prisma, 500, 'tendai')
  assert.equal(await answerRequest(prisma, 400), 500, 'another number does not answer it'); assert.ok(await openRequest(prisma))
  assert.equal(await answerRequest(prisma, 500), null); assert.equal(await openRequest(prisma), null)
  assert.deepEqual((await prisma.studioCreditRequest.findMany({ orderBy: { id: 'asc' } })).map((r) => r.ending), ['TAKEN_BACK', 'ADDED'])
  await assert.rejects(prisma.studioCreditRequest.updateMany({ data: { credits: 9000 } }), /only be ended/); await assert.rejects(prisma.studioCreditRequest.deleteMany(), /only be ended/)
})
test('the whole purchase, pretended: asked, listed, paid, added once, and the owner is told once', async () => {
  const directory = JSON.stringify([{ id: 'shop-a', name: 'Shop A', office: 'office.a.example', websites: { s: 'a.example' }, photos: 'p' }])
  const tool = (...args: string[]) => { const r = spawnSync(process.execPath, ['--import', 'tsx', 'server/studio-credits.ts', ...args], { env: { ...process.env, VYRA_DIRECTORY: directory, VYRA_DB_SHOP_A: process.env.DATABASE_URL }, encoding: 'utf8' }); return { code: r.status, out: r.stdout + r.stderr } }
  assert.deepEqual(tool('requests'), { code: 0, out: '0 request(s).\n' })
  await askForCredits(prisma, 1000, 'tendai')
  const list = tool('requests'); assert.match(list.out, /shop-a \| Shop A \| 1000 credits, \$10\.00 \| asked \d{4}-/); assert.match(list.out, /shop-a fund 1000 <reference> <who>/); assert.match(list.out, /1 request\(s\)/)
  const less = tool('shop-a', 'fund', '500', 'ECO-1', 'tendai'); assert.match(less.out, /500 credits, 0 set aside/); assert.match(less.out, /LOOK AT THIS: the owner asked for 1000 credits, not 500/); assert.ok(await openRequest(prisma))
  assert.doesNotMatch(tool('shop-a', 'fund', '1000', 'ECO-2', 'tendai').out, /LOOK/); assert.equal(await openRequest(prisma), null)
  await askForCredits(prisma, 1000, 'tendai')
  assert.match(tool('shop-a', 'fund', '1000', 'ECO-2', 'tendai').out, /Already written before; nothing changed/); assert.ok(await openRequest(prisma), 'the old payment does not answer a new request')
  assert.equal((await readBalance(prisma)).available, 1500)
  await syncMessages(prisma, {}); await syncMessages(prisma, {})
  const told = await prisma.ownerMessage.findMany({ where: { kind: 'credits' }, orderBy: { id: 'asc' } })
  assert.equal(told.length, 2); assert.match(told[1].text, /1,000 AI credits were added/)
})
