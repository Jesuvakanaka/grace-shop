// ZP-1666: Studio credits against DATABASE_URL, with made-up AI. Empties the two Studio tables, which nothing else uses here.
import assert from 'node:assert/strict'
import { AsyncLocalStorage } from 'node:async_hooks'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { after, before, beforeEach, test } from 'node:test'

process.env.OPENAI_API_KEY = process.env.OPENAI_API_KEY || 'test-openai-key'
process.env.ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY || 'test-anthropic-key'

import sharp from 'sharp'
import prisma from '../src/lib/db'
import { aiStatus, studioStatus } from '../src/lib/ai/config'
import { approveDraft } from '../src/lib/capture/approve'
import { createDraft, rejectDraft } from '../src/lib/capture/drafts'
import { regenerateSlot, runNextStep, type RunDeps } from '../src/lib/capture/run'
import { hasAiKey } from '../src/lib/marketing/ai/call'
import { aiAvailable } from '../src/lib/marketing/ai/recommend'
import { LocalImageStorage } from '../src/lib/storage/local'
import { creditsOn, post, readBalance, replay, reserve, setMonthlyLimit } from '../src/lib/studio/credits'
import { sampleAi } from '../src/lib/studio/sample'

const business = new AsyncLocalStorage<unknown>()
const shop = <T>(work: () => Promise<T>): Promise<T> => business.run({ id: 'zp1666', brand: { name: 'Zp1666', tagline: '' } }, work)
let storage: LocalImageStorage, dir = '', made = 0, broken = false
const drafts: number[] = []
const clear = async () => {
  await prisma.$executeRawUnsafe('TRUNCATE "StudioEntry" RESTART IDENTITY') // rows cannot be deleted; only an empty table can be asked for
  await prisma.studioAccount.update({ where: { id: 1 }, data: { available: 0, held: 0, monthlyLimit: null } })
}
/** A clearly different picture each time: the same one twice is refused (tests/studio-products.test.ts). */
const pic = async () => { made++; return Buffer.from(await sharp(Buffer.from(Array.from({ length: 64 }, (_, i) => Math.imul(made * 64 + i + 1, 2654435761) >>> 24)), { raw: { width: 8, height: 8, channels: 1 } }).resize(80, 120, { kernel: 'nearest', fit: 'fill' }).png().toBuffer()) }
const deps = (): RunDeps => ({
  storage,
  writeListing: async () => ({ listing: { publicName: 'Zp1666 dress', description: 'Soft.', categoryId: null, colours: null, sizes: null, fabric: null, care: null, altText: 'Dress', details: [] }, costCents: 1, writer: 'claude' }),
  generateFashionPhoto: async () => { if (broken) throw new Error('The image service is busy'); return { png: await pic(), costCents: 16 } },
})
const draft = async (imageMode: 'AI' | 'OWN' = 'AI') => {
  const d = await shop(async () => createDraft(prisma, { imageMode, sellingPriceUsd: 20 }, { reference: [await pic()], own: imageMode === 'OWN' ? [await pic()] : [] }, storage))
  drafts.push(d.id)
  return d.id
}
const run = async (id: number, times: number) => { let d; for (let i = 0; i < times; i++) d = await shop(() => runNextStep(prisma, id, deps(), 'tendai')); return d! }
const amounts = async () => { const { available, held } = await readBalance(prisma); assert.deepEqual(await replay(prisma), { available, held }, 'the journal adds up to the balance'); return [available, held] }
const fund = (credits: number, ref = 'pay-1') => post(prisma, 'FUND', credits, ref, 'vyra')

before(async () => {
  process.env.GRACE_MULTI_BUSINESS = 'true'
  ;(globalThis as Record<symbol, unknown>)[Symbol.for('vyra.business')] = business
  dir = await mkdtemp(path.join(os.tmpdir(), 'zp1666-')); storage = new LocalImageStorage(dir)
})
beforeEach(async () => { broken = false; await clear() })
after(async () => {
  const products = (await prisma.captureDraft.findMany({ where: { id: { in: drafts } }, select: { productId: true } })).flatMap((d) => d.productId ?? [])
  await prisma.captureDraft.deleteMany({ where: { id: { in: drafts } } })
  await prisma.stockMovement.deleteMany({ where: { productId: { in: products } } })
  await prisma.product.deleteMany({ where: { id: { in: products } } })
  await clear(); await rm(dir, { recursive: true, force: true }); await prisma.$disconnect()
  delete process.env.GRACE_MULTI_BUSINESS; delete (globalThis as Record<symbol, unknown>)[Symbol.for('vyra.business')]
})

test('100 credits, two requests for 80 at the same moment: one is set aside, the other is refused', async () => {
  await fund(100)
  const two = [await draft(), await draft()]
  const done = await Promise.allSettled(two.map((id) => reserve(prisma, { id, imageMode: 'AI' }, 'tendai')))
  assert.equal(done.filter((r) => r.status === 'fulfilled').length, 1)
  assert.match(String((done.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason.message), /needs 80 credits and you have 20/)
  assert.deepEqual(await amounts(), [20, 80])
})

test('three photos and a description use 80, and asking again costs nothing more', async () => {
  await fund(100)
  const d = await run(await draft(), 6)
  assert.equal(d.status, 'READY'); assert.deepEqual(await amounts(), [20, 0])
  const entries = await prisma.studioEntry.findMany({ where: { draftId: d.id }, orderBy: { id: 'asc' } })
  assert.deepEqual(entries.map((e) => [e.kind, e.available, e.held, e.unit]), [['HOLD', -80, 80, null], ['CHARGE', 0, -5, 'listing'], ['CHARGE', 0, -25, 'photo-0'], ['CHARGE', 0, -25, 'photo-1'], ['CHARGE', 0, -25, 'photo-2']])
  assert.ok(entries.every((e) => e.actor === 'tendai'))
})

test('two photos and a description: 55 used and 25 given back when the owner finishes with those', async () => {
  await fund(100)
  const id = await draft(); await run(id, 3); broken = true
  assert.equal((await run(id, 2)).status, 'FAILED'); assert.deepEqual(await amounts(), [20, 25], 'a failed try uses nothing, and the rest stays set aside for another')
  const { productId } = await shop(() => approveDraft(prisma, id, { publish: false, username: 'tendai' }))
  assert.equal(await prisma.productImage.count({ where: { productId } }), 2); assert.deepEqual(await amounts(), [45, 0])
  await assert.rejects(shop(() => approveDraft(prisma, id, { publish: false }))); assert.deepEqual(await amounts(), [45, 0])
})

test('nothing made and thrown away: all 100 come back', async () => {
  await fund(100)
  const id = await draft()
  const text = { ...deps(), writeListing: async () => { throw new Error('The writer is busy') } }
  assert.equal((await shop(() => runNextStep(prisma, id, text))).status, 'FAILED'); assert.deepEqual(await amounts(), [20, 80])
  await shop(() => rejectDraft(prisma, id)); assert.deepEqual(await amounts(), [100, 0])
  await shop(() => rejectDraft(prisma, id)); assert.deepEqual(await amounts(), [100, 0], 'throwing it away twice gives back once')
  assert.equal(await prisma.studioEntry.count({ where: { kind: 'RELEASE' } }), 1)
})

test('not enough credits: the photos are kept, no AI is asked, and it goes on after credits are added', async () => {
  await fund(79)
  const id = await draft()
  const never = { ...deps(), writeListing: async () => assert.fail('no AI without credits') }
  const d = await shop(() => runNextStep(prisma, id, never))
  assert.equal(d.status, 'FAILED'); assert.match(d.error!, /needs 80 credits and you have 79/); assert.equal(d.photos.reference.length, 1)
  await fund(1, 'pay-2'); assert.equal((await run(id, 4)).status, 'READY'); assert.deepEqual(await amounts(), [0, 0])
})

test('own photos: only the description is paid', async () => {
  await fund(5); assert.equal((await run(await draft('OWN'), 1)).status, 'READY'); assert.deepEqual(await amounts(), [0, 0])
})

test('making a photo again: once free, then only after the owner agrees to the price', async () => {
  await fund(130)
  const id = await draft(); await run(id, 4); assert.deepEqual(await amounts(), [50, 0])
  await shop(() => regenerateSlot(prisma, id, 1)); await run(id, 1); assert.deepEqual(await amounts(), [50, 0])
  await assert.rejects(shop(() => regenerateSlot(prisma, id, 1)), /uses 25 credits/)
  assert.equal((await prisma.captureDraft.findUniqueOrThrow({ where: { id } })).status, 'READY', 'the photo is still there')
  await shop(() => regenerateSlot(prisma, id, 1, { agreed: true })); assert.deepEqual(await amounts(), [25, 25])
  await run(id, 1); assert.deepEqual(await amounts(), [25, 0])
  await shop(() => regenerateSlot(prisma, id, 0)); assert.deepEqual(await amounts(), [25, 0], 'each photo has its own free correction')
})

test('two answers for one photo are charged once', async () => {
  await fund(100)
  const id = await draft(); await run(id, 1)
  // The first try takes so long that another one starts; both come back.
  let go = () => {}
  const wait = new Promise<void>((r) => { go = r })
  const slow = shop(() => runNextStep(prisma, id, { ...deps(), generateFashionPhoto: async () => { await wait; return { png: await pic(), costCents: 16 } } }))
  await new Promise((r) => setTimeout(r, 300))
  await prisma.captureDraft.update({ where: { id }, data: { busySince: new Date(Date.now() - 10 * 60_000) } })
  await run(id, 1); go(); await slow
  assert.equal(await prisma.studioEntry.count({ where: { draftId: id, unit: 'photo-0', kind: 'CHARGE' } }), 1); assert.deepEqual(await amounts(), [20, 50])
})

test('a payment counts once, and giving back, undoing and paying back are different things', async () => {
  const same = await Promise.all([fund(100), fund(100)])
  assert.deepEqual(same.map((r) => r.repeated).sort(), [false, true]); assert.deepEqual(await amounts(), [100, 0])
  await assert.rejects(fund(50), /already used/); await assert.rejects(fund(0, 'x')); await assert.rejects(fund(10, ' '))
  await post(prisma, 'REVERSAL', 25, 'undo-1', 'vyra'); await post(prisma, 'REFUND', 60, 'cash-1', 'vyra'); assert.deepEqual(await amounts(), [65, 0])
  await assert.rejects(post(prisma, 'REFUND', 66, 'cash-2', 'vyra'), /not that many/)
  await assert.rejects(prisma.studioEntry.updateMany({ data: { actor: 'x' } })); await assert.rejects(prisma.studioEntry.deleteMany({}))
  await assert.rejects(prisma.studioAccount.update({ where: { id: 1 }, data: { available: -1 } }))
})

test('the owner’s own monthly limit', async () => {
  await fund(1000); await setMonthlyLimit(prisma, 100)
  const id = await draft(); await run(id, 4)
  const second = await draft(); assert.match((await run(second, 1)).error!, /limit of 100 credits a month/); assert.deepEqual(await amounts(), [920, 0])
  await setMonthlyLimit(prisma, 160); assert.equal((await run(second, 4)).status, 'READY'); assert.equal((await readBalance(prisma)).usedThisMonth, 160)
})

test('AI that no credits pay for is off where businesses share a server, and a single shop is as before', async () => {
  await shop(async () => { assert.equal(creditsOn(), true); assert.deepEqual(aiStatus(), { photos: false, text: false }); assert.deepEqual(hasAiKey(), { claude: false, openai: false }); assert.equal(aiAvailable(), false); assert.equal(studioStatus().photos, true) })
  assert.equal(sampleAi(), false)
  process.env.VYRA_SAMPLE_AI = 'true'; assert.equal(sampleAi(), false, 'never beside a real key'); delete process.env.VYRA_SAMPLE_AI
  process.env.GRACE_MULTI_BUSINESS = 'false'
  try {
    assert.equal(creditsOn(), false); assert.equal(aiStatus().photos, true); assert.equal(aiAvailable(), true)
    const id = await draft(); let d; for (let i = 0; i < 4; i++) d = await runNextStep(prisma, id, deps())
    assert.equal(d!.status, 'READY'); assert.equal(await prisma.studioEntry.count(), 0)
  } finally { process.env.GRACE_MULTI_BUSINESS = 'true' }
})
