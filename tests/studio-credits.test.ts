// ZP-1666: Studio credits against DATABASE_URL, with made-up AI. Empties the two Studio tables, which nothing else uses here.
import assert from 'node:assert/strict'
import { AsyncLocalStorage } from 'node:async_hooks'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { after, before, beforeEach, mock, test } from 'node:test'

process.env.OPENAI_API_KEY = process.env.OPENAI_API_KEY || 'test-openai-key'
process.env.ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY || 'test-anthropic-key'

import sharp from 'sharp'
import prisma from '../src/lib/db'
import { addShopDays } from '../src/lib/shop-day'
import { aiStatus, studioStatus } from '../src/lib/ai/config'
import { approveDraft } from '../src/lib/capture/approve'
import { createDraft, rejectDraft, updateDraft } from '../src/lib/capture/drafts'
import { regenerateSlot, runNextStep, type RunDeps } from '../src/lib/capture/run'
import { hasAiKey } from '../src/lib/marketing/ai/call'
import { aiAvailable } from '../src/lib/marketing/ai/recommend'
import { LocalImageStorage } from '../src/lib/storage/local'
import { creditsOn, post, readBalance, replay, reserve, setMonthlyLimit, takeCreditsBack } from '../src/lib/studio/credits'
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
  check: async () => ({ findings: [], model: 'zp1666-check' }),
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

// The VS11 offer: "Vyra corrects its errors free of charge. A new creative direction requires a new quote."
test('a mistake of the AI is corrected free, more than once, and then goes to a person: never a charge', async () => {
  await fund(80)
  const id = await draft(), wrong = (words = 'The sleeves are too short') => shop(() => regenerateSlot(prisma, id, 1, { reason: 'error', words, actor: 'tendai' })); await run(id, 4); assert.deepEqual(await amounts(), [0, 0])
  for (let n = 0; n < 3; n++) { await wrong(); await run(id, 1); assert.deepEqual(await amounts(), [0, 0], 'also with no credits left') }
  await assert.rejects(wrong(), /tell Vyra: a person needs to look/); assert.equal((await prisma.captureDraft.findUniqueOrThrow({ where: { id } })).status, 'READY', 'the photo is still there')
  assert.equal(await prisma.studioEntry.count({ where: { draftId: id, kind: 'FREE_REDO' } }), 3); assert.equal(await prisma.studioEntry.count({ where: { draftId: id, kind: 'CHARGE' } }), 4)
})
test('another look is new work from the first time: its price is agreed first, and a mistake in it is free again', async () => {
  await fund(130)
  const id = await draft(); await run(id, 4); assert.deepEqual(await amounts(), [50, 0])
  const look = (agreed: boolean) => shop(() => regenerateSlot(prisma, id, 1, { reason: 'change', words: 'A darker background', agreed }))
  await assert.rejects(look(false), /uses 25 credits/); assert.deepEqual(await amounts(), [50, 0]); assert.ok((await prisma.captureDraft.findUniqueOrThrow({ where: { id } })).generatedKeys[1])
  await look(true); assert.deepEqual(await amounts(), [25, 25]); await look(true); assert.deepEqual(await amounts(), [25, 25], 'tapped twice, paid once')
  await run(id, 1); assert.deepEqual(await amounts(), [25, 0])
  await shop(() => regenerateSlot(prisma, id, 1, { reason: 'error', words: 'One button is missing' })); await run(id, 1); assert.deepEqual(await amounts(), [25, 0])
})
test('the owner has to say why, and the words reach the photo\u2019s instructions without loosening the rules', async () => {
  await fund(80)
  const id = await draft(); await run(id, 4)
  for (const o of [{}, { reason: 'gift', words: 'Something' }, { reason: 'error', words: ' ' }, { reason: 'change', words: 'x'.repeat(201), agreed: true }]) await assert.rejects(shop(() => regenerateSlot(prisma, id, 0, o)), (e: { status?: number }) => e.status === 400)
  await shop(() => regenerateSlot(prisma, id, 0, { reason: 'error', words: 'The collar is\n round' }))
  let prompt = ''
  await shop(() => runNextStep(prisma, id, { ...deps(), generateFashionPhoto: async (o) => { prompt = o.prompt; return { png: await pic(), costCents: 16 } } }))
  assert.match(prompt, /earlier version of this photograph was wrong\. The owner says: "The collar is round"/)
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
  // Checkpoint 25: a charge undone by hand gives back only what was charged, and money paid back must name its payment
  // (payment-once.ts refundByHand; experiments/vs11-isolation/credit-refunds.test.ts).
  await assert.rejects(post(prisma, 'REVERSAL', 25, 'undo-1', 'vyra'), /No credits were charged/)
  await assert.rejects(post(prisma, 'REFUND' as never, 60, 'cash-1', 'vyra'), /must name the payment/); assert.deepEqual(await amounts(), [100, 0])
  const id = await draft(); await run(id, 4); assert.deepEqual(await amounts(), [20, 0])
  await post(prisma, 'REVERSAL', 25, 'undo-1', 'vyra'); assert.deepEqual(await amounts(), [45, 0]); await assert.rejects(post(prisma, 'REVERSAL', 60, 'undo-2', 'vyra'), /Only 55 credits were charged/)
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

// ZP-992/ZP-1666: credits are bought apart from the websites. Nothing about a plan may add, take or lock them.
test('a trial, a plan, a payment and a change of plan never touch the credits', async () => {
  const { choosePlan, pay, planDay, startTrial } = await import('@/lib/plans/service')
  const noPlans = () => prisma.$executeRawUnsafe('TRUNCATE "ServicePlan", "ServicePlanChange" RESTART IDENTITY CASCADE')
  await noPlans(); await fund(80); const before = await prisma.studioEntry.count()
  await shop(async () => {
    await startTrial(prisma, 'website:one', 'test'); await choosePlan(prisma, 'website:one', 'essential', 'test')
    await pay(prisma, 'website:one', addShopDays(planDay(), 60), 'credits-apart-1', 'made up', 'test'); await choosePlan(prisma, 'website:one', 'premium', 'test')
  })
  assert.deepEqual(await amounts(), [80, 0]); assert.equal(await prisma.studioEntry.count(), before); await noPlans()
})

// Checkpoint 23 (review of 1 Jan 2027, 14:38: "complete AI credit concurrency and partial delivery handling").
test('thrown away at the very moment a photo is being made, many times over: a draft that gave its credits back stays thrown away, and nothing is delivered that was not paid', async () => {
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
  const slow = { ...deps(), generateFashionPhoto: async () => { await wait(25); return { png: await pic(), costCents: 16 } } }
  const tally = { thrownFirst: 0, madeFirst: 0, refused: 0 }
  for (let round = 0; round < 24; round++) {
    await clear(); await fund(100, `pay-${round}`)
    const id = await draft(); await run(id, 1) // the words are written, 75 are still set aside
    const [step, away] = await Promise.allSettled([shop(() => runNextStep(prisma, id, slow, 'tendai')), (async () => { await wait(round % 6); return shop(() => rejectDraft(prisma, id)) })()])
    assert.equal(step.status, 'fulfilled', String((step as PromiseRejectedResult).reason))
    const row = await prisma.captureDraft.findUniqueOrThrow({ where: { id } }), entries = await prisma.studioEntry.findMany({ where: { draftId: id }, orderBy: { id: 'asc' } }), kinds = entries.map((e) => e.kind), photos = row.generatedKeys.filter(Boolean).length
    const given = kinds.includes('RELEASE'), [available, held] = await amounts(), where = `round ${round}: ${row.status}, ${kinds.join(' ')}, ${photos} photo(s), balance ${available}/${held}`
    if (away.status === 'rejected') { tally.refused++; assert.match(String(away.reason.message), /being made right now/, where); assert.ok(!given, where) }
    if (given) {
      assert.equal(row.status, 'REJECTED', `credits went back, so the draft must be thrown away. ${where}`)
      assert.equal(kinds[kinds.length - 1], 'RELEASE', `nothing may follow the giving back. ${where}`)
      assert.equal(held, 0, where)
      assert.equal(photos, kinds.filter((k) => k === 'CHARGE').length - 1, `every photo kept is a photo paid. ${where}`)
      // And it stays thrown away: no more work for it, paid or free.
      await assert.rejects(shop(() => runNextStep(prisma, id, slow, 'tendai')), /rejected/, where)
      if (photos) tally.madeFirst++; else tally.thrownFirst++
    } else assert.deepEqual([row.status === 'REJECTED', available + held + 5 + 25 * photos], [false, 100], where)
  }
  console.log(`# thrown away at the moment of making, 24 rounds: ${JSON.stringify(tally)}`)
})

test('a making that took so long that it was given up: the draft is thrown away meanwhile, and the late photo is not kept, not charged and does not bring the draft back', async () => {
  for (const end of ['thrown away'] as const) {
    await clear(); await fund(100, `late-${end}`)
    const id = await draft(); await run(id, 1)
    let go = () => {}; const gate = new Promise<void>((r) => { go = r })
    const slow = { ...deps(), generateFashionPhoto: async () => { await gate; return { png: await pic(), costCents: 16 } } }
    const step = shop(() => runNextStep(prisma, id, slow, 'tendai'))
    for (let i = 0; i < 100 && !(await prisma.captureDraft.findUniqueOrThrow({ where: { id } })).busySince; i++) await new Promise((r) => setTimeout(r, 10))
    // While it is fresh, neither is allowed.
    await assert.rejects(shop(() => rejectDraft(prisma, id)), /being made right now/); await assert.rejects(shop(() => approveDraft(prisma, id, { publish: false })), /still running/)
    await prisma.captureDraft.update({ where: { id }, data: { busySince: new Date(Date.now() - 3600_000) } }) // an hour ago: given up
    // Given up or not, a draft in the middle of its photos cannot be finished; it can be thrown away.
    await assert.rejects(shop(() => approveDraft(prisma, id, { publish: false, username: 'tendai' })), /not all ready|no finished photo/)
    await shop(() => rejectDraft(prisma, id))
    assert.deepEqual(await amounts(), [95, 0], end)
    go(); await step
    const row = await prisma.captureDraft.findUniqueOrThrow({ where: { id } }), kinds = (await prisma.studioEntry.findMany({ where: { draftId: id }, orderBy: { id: 'asc' } })).map((e) => e.kind)
    assert.equal(row.status, 'REJECTED', end); assert.deepEqual(kinds, ['HOLD', 'CHARGE', 'RELEASE'], end); assert.equal(row.generatedKeys.filter(Boolean).length, 0, end); assert.deepEqual(await amounts(), [95, 0], end)
    // The same when the late making fails instead: the draft is not turned into a failed one.
  }
  await clear(); await fund(100, 'late-fail')
  const id = await draft(); await run(id, 1)
  let go = () => {}; const gate = new Promise<void>((r) => { go = r })
  const step = shop(() => runNextStep(prisma, id, { ...deps(), generateFashionPhoto: async () => { await gate; throw new Error('The image service is busy') } }, 'tendai'))
  for (let i = 0; i < 100 && !(await prisma.captureDraft.findUniqueOrThrow({ where: { id } })).busySince; i++) await new Promise((r) => setTimeout(r, 10))
  await prisma.captureDraft.update({ where: { id }, data: { busySince: new Date(Date.now() - 3600_000) } }); await shop(() => rejectDraft(prisma, id)); go(); await step
  assert.equal((await prisma.captureDraft.findUniqueOrThrow({ where: { id } })).status, 'REJECTED'); assert.deepEqual(await amounts(), [95, 0])
})

test('the same moment, pair by pair: two "another look" taps, finish and throw away, throw away twice, two requests under a monthly limit, and money going back while credits are being set aside', async () => {
  const settle = async <T>(work: (() => Promise<T>)[]) => Promise.allSettled(work.map((w) => w()))
  const ok = (r: PromiseSettledResult<unknown>[]) => r.filter((x) => x.status === 'fulfilled').length
  for (let round = 0; round < 6; round++) {
    // Another look, tapped twice at once (two sign-ins or two phones): 25 set aside once.
    await clear(); await fund(130, `a-${round}`)
    let id = await draft(); await run(id, 4)
    const look = () => shop(() => regenerateSlot(prisma, id, 1, { reason: 'change', words: 'A darker background', agreed: true }))
    const looks = await settle([look, look]); assert.ok(ok(looks) >= 1, `round ${round}`); assert.deepEqual(await amounts(), [25, 25], `another look twice at once, round ${round}`)
    await run(id, 1); assert.deepEqual(await amounts(), [25, 0])
    // Finish and throw away at once (two photos made, the third failed): one of them happens, 25 come back once.
    await clear(); await fund(100, `b-${round}`)
    id = await draft(); await run(id, 3); broken = true; await run(id, 2); broken = false
    const ends = await settle<unknown>([() => shop(() => approveDraft(prisma, id, { publish: false, username: 'tendai' })), () => shop(() => rejectDraft(prisma, id))])
    const status = (await prisma.captureDraft.findUniqueOrThrow({ where: { id } })).status
    assert.ok(['APPROVED', 'REJECTED'].includes(status), `round ${round}: ${status}`); assert.deepEqual(await amounts(), [45, 0], `finish and throw away at once, round ${round}: ${status}`); assert.equal(await prisma.studioEntry.count({ where: { draftId: id, kind: 'RELEASE' } }), 1)
    if (status === 'REJECTED') assert.equal(ends[0].status, 'rejected', 'a thrown-away draft made no product')
    // Thrown away twice at once: given back once.
    await clear(); await fund(100, `c-${round}`)
    id = await draft(); await run(id, 2)
    await settle([() => shop(() => rejectDraft(prisma, id)), () => shop(() => rejectDraft(prisma, id))]); assert.deepEqual(await amounts(), [70, 0]); assert.equal(await prisma.studioEntry.count({ where: { draftId: id, kind: 'RELEASE' } }), 1)
    // A limit of 100 a month and plenty of credits: two requests for 80 at once, one is set aside.
    await clear(); await fund(1000, `d-${round}`); await setMonthlyLimit(prisma, 100)
    const two = [await draft(), await draft()], held = await settle(two.map((d) => () => reserve(prisma, { id: d, imageMode: 'AI' as const }, 'tendai')))
    assert.equal(ok(held), 1, `round ${round}`); assert.match(String((held.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason.message), /limit of 100 credits a month/); assert.deepEqual(await amounts(), [920, 80])
    // The money for 100 credits goes back while 80 are being set aside: never below nothing, and what could not be taken is said.
    await clear(); await fund(100, `e-${round}`)
    id = await draft()
    const [hold, back] = await settle<unknown>([() => reserve(prisma, { id, imageMode: 'AI' }, 'tendai'), () => prisma.$transaction((tx) => takeCreditsBack(tx, 100, `e-${round}-back`, 'vyra'))])
    const [available, heldNow] = await amounts(), took = back.status === 'fulfilled' ? (back.value as number) : -1
    assert.ok(available >= 0 && took >= 0, `round ${round}`)
    if (hold.status === 'fulfilled') { assert.deepEqual([available, heldNow, took], [0, 80, 20], `set aside first, round ${round}`) } else { assert.deepEqual([available, heldNow, took], [0, 0, 100], `money back first, round ${round}`); assert.match(String(hold.reason.message), /needs 80 credits and you have 0/) }
  }
})

// From the separate check of checkpoint 23: a making given up as too slow that answers after the draft went on.
const gated = (fail = false) => { let go = () => {}; const gate = new Promise<void>((r) => { go = r }); return { go, deps: { ...deps(), generateFashionPhoto: async () => { await gate; if (fail) throw new Error('The image service is busy'); return { png: await pic(), costCents: 16 } } } } }
const givenUp = async (id: number, fail = false) => {
  const g = gated(fail), step = shop(() => runNextStep(prisma, id, g.deps, 'tendai'))
  for (let i = 0; i < 200 && !(await prisma.captureDraft.findUniqueOrThrow({ where: { id } })).busySince; i++) await new Promise((r) => setTimeout(r, 10))
  await prisma.captureDraft.update({ where: { id }, data: { busySince: new Date(Date.now() - 3600_000) } })
  return { late: async () => { g.go(); await step } }
}
const keys = async (id: number) => (await prisma.captureDraft.findUniqueOrThrow({ where: { id } })).generatedKeys
const journal = async (id: number) => (await prisma.studioEntry.findMany({ where: { draftId: id }, orderBy: { id: 'asc' } })).map((e) => `${e.kind}${e.unit ? `:${e.unit}` : ''}`).join(' ')

test('a making that was given up answers after the draft went on without it: paid photos are not wiped, a paid new look is not replaced by the old photo, a finished draft does not change', async () => {
  // All three photos made by a second try; then the first answers.
  await fund(100); let id = await draft(); await run(id, 1)
  let first = await givenUp(id); assert.equal((await run(id, 5)).status, 'READY'); const made = await keys(id)
  await first.late(); assert.deepEqual(await keys(id), made, 'the three paid photos are still there'); assert.equal((await prisma.captureDraft.findUniqueOrThrow({ where: { id } })).status, 'READY'); assert.deepEqual(await amounts(), [20, 0])
  // A paid "another look" for photo 0 is made while a given-up making of photo 2 is still out.
  await clear(); await fund(200, 'look'); id = await draft(); await run(id, 3)
  first = await givenUp(id); const old0 = (await keys(id))[0]
  await shop(() => regenerateSlot(prisma, id, 0, { reason: 'change', words: 'A darker background', agreed: true })); await run(id, 1); const new0 = (await keys(id))[0]; assert.ok(new0 && new0 !== old0)
  await first.late(); assert.equal((await keys(id))[0], new0, 'the new look that was paid is the one kept'); assert.equal((await run(id, 3)).status, 'READY'); assert.equal(await journal(id), 'HOLD CHARGE:listing CHARGE:photo-0 CHARGE:photo-1 HOLD:photo-0 CHARGE:photo-0 CHARGE:photo-2'); assert.deepEqual(await amounts(), [95, 0])
  // Finished with one photo after a failure, while a given-up making is still out: it answers, or fails, and nothing changes.
  for (const fail of [false, true]) {
    await clear(); await fund(100, `fin-${fail}`); id = await draft(); await run(id, 2)
    first = await givenUp(id, fail); broken = true; assert.equal((await run(id, 1)).status, 'FAILED'); broken = false
    const { productId } = await shop(() => approveDraft(prisma, id, { publish: false, username: 'tendai' })); assert.deepEqual(await amounts(), [70, 0])
    await first.late(); const row = await prisma.captureDraft.findUniqueOrThrow({ where: { id } })
    assert.equal(row.status, 'APPROVED'); assert.equal(row.generatedKeys.filter(Boolean).length, 1); assert.equal(await prisma.productImage.count({ where: { productId } }), 1); assert.deepEqual(await amounts(), [70, 0]); assert.equal(await journal(id), 'HOLD CHARGE:listing CHARGE:photo-0 RELEASE')
  }
  // A given-up making fails late while a second making is really running: the second keeps its turn, so the draft cannot be thrown away under it.
  await clear(); await fund(100, 'turn'); id = await draft(); await run(id, 1)
  first = await givenUp(id, true); const second = gated(), running = shop(() => runNextStep(prisma, id, second.deps, 'tendai'))
  for (let i = 0; i < 200 && Date.now() - ((await prisma.captureDraft.findUniqueOrThrow({ where: { id } })).busySince?.getTime() ?? 0) > 60_000; i++) await new Promise((r) => setTimeout(r, 10))
  await first.late(); assert.ok((await prisma.captureDraft.findUniqueOrThrow({ where: { id } })).busySince, 'the second making still has its turn')
  await assert.rejects(shop(() => rejectDraft(prisma, id)), /being made right now/); second.go(); await running
  assert.equal((await keys(id)).filter(Boolean).length, 1); assert.deepEqual(await amounts(), [20, 50])
})

test('a photo sent back as a mistake that could not be made again: finishing without it gives its 25 back, once; a photo sent back for another look does not', async () => {
  await fund(80); let id = await draft(); await run(id, 4); assert.deepEqual(await amounts(), [0, 0])
  await shop(() => regenerateSlot(prisma, id, 1, { reason: 'error', words: 'One button is missing' })); broken = true; assert.equal((await run(id, 2)).status, 'FAILED'); broken = false
  const { productId } = await shop(() => approveDraft(prisma, id, { publish: false, username: 'tendai' }))
  assert.equal(await prisma.productImage.count({ where: { productId } }), 2); assert.deepEqual(await amounts(), [25, 0]); assert.equal(await journal(id), 'HOLD CHARGE:listing CHARGE:photo-0 CHARGE:photo-1 CHARGE:photo-2 FREE_REDO:photo-1 REVERSAL:photo-1')
  await assert.rejects(shop(() => approveDraft(prisma, id, { publish: false }))); assert.deepEqual(await amounts(), [25, 0])
  // Corrected in the end: nothing comes back, the photo is there.
  await clear(); await fund(80, 'ok'); id = await draft(); await run(id, 4)
  await shop(() => regenerateSlot(prisma, id, 1, { reason: 'error', words: 'One button is missing' })); await run(id, 1); await shop(() => approveDraft(prisma, id, { publish: false, username: 'tendai', looked: true })); assert.deepEqual(await amounts(), [0, 0])
})

// Michael's decisions of 1 Jan 2027, 16:01 (checkpoint 24).
const files = async () => (await (await import('node:fs/promises')).readdir(dir, { recursive: true })).filter((f) => /\.(webp|png|jpe?g)$/.test(String(f))).length
test('decision 1: a mistake that could not be corrected is not paid, also when the draft is thrown away, and never twice', async () => {
  await fund(80); const id = await draft(); await run(id, 4); assert.deepEqual(await amounts(), [0, 0])
  await shop(() => regenerateSlot(prisma, id, 1, { reason: 'error', words: 'One button is missing' })); broken = true; assert.equal((await run(id, 2)).status, 'FAILED'); broken = false
  await Promise.allSettled([shop(() => rejectDraft(prisma, id)), shop(() => rejectDraft(prisma, id))]); await shop(() => rejectDraft(prisma, id))
  assert.deepEqual(await amounts(), [25, 0]); assert.equal(await journal(id), 'HOLD CHARGE:listing CHARGE:photo-0 CHARGE:photo-1 CHARGE:photo-2 FREE_REDO:photo-1 REVERSAL:photo-1')
  await assert.rejects(shop(() => approveDraft(prisma, id, { publish: false }))); assert.deepEqual(await amounts(), [25, 0])
  // Thrown away with nothing wrong: what was made stays paid (nothing comes back but what was not made).
  await clear(); await fund(80, 'plain'); const plain = await draft(); await run(plain, 3); await shop(() => rejectDraft(prisma, plain)); assert.deepEqual(await amounts(), [25, 0]); assert.equal(await prisma.studioEntry.count({ where: { kind: 'REVERSAL' } }), 0)
  // Sent back as a mistake and thrown away before the correction was tried: 25 back, once.
  await clear(); await fund(80, 'early'); const early = await draft(); await run(early, 4)
  await shop(() => regenerateSlot(prisma, early, 2, { reason: 'error', words: 'The colour is wrong' })); await shop(() => rejectDraft(prisma, early)); await shop(() => rejectDraft(prisma, early)); assert.deepEqual(await amounts(), [25, 0])
  // A thrown-away draft is closed: it cannot be edited any more.
  await assert.rejects(shop(() => updateDraft(prisma, early, { notes: 'changed after throwing away' })), /thrown away/)
})

test('decision 2: another look that fails leaves the first photo, gives the 25 for the look back at once, charges nothing more; asked again it is charged once', async () => {
  await fund(130); const id = await draft(); await run(id, 4); assert.deepEqual(await amounts(), [50, 0]); const first = (await keys(id))[1], before = await files()
  const look = () => shop(() => regenerateSlot(prisma, id, 1, { reason: 'change', words: 'A darker background', agreed: true }))
  await look(); assert.deepEqual(await amounts(), [25, 25]); broken = true
  const failed = await run(id, 1); broken = false
  assert.equal(failed.status, 'FAILED'); assert.match(failed.error!, /could not be made\. Your first photo is kept, and the 25 credits for the new look are back/)
  assert.equal((await keys(id))[1], first, 'the first photo is back in its place'); assert.deepEqual(await amounts(), [50, 0]); assert.equal(await files(), before, 'the first photo\u2019s file was never removed')
  assert.equal(await journal(id), 'HOLD CHARGE:listing CHARGE:photo-0 CHARGE:photo-1 CHARGE:photo-2 HOLD:photo-1 RELEASE:photo-1')
  // Asked again and made this time: charged once; a second answer for it is not charged.
  await look(); assert.deepEqual(await amounts(), [25, 25]); assert.equal((await run(id, 1)).status, 'READY'); const second = (await keys(id))[1]; assert.ok(second && second !== first); assert.deepEqual(await amounts(), [25, 0])
  await run(id, 2); assert.deepEqual(await amounts(), [25, 0]); assert.equal(await prisma.studioEntry.count({ where: { draftId: id, unit: 'photo-1', kind: 'CHARGE' } }), 2)
  const { productId } = await shop(() => approveDraft(prisma, id, { publish: false, username: 'tendai', looked: true })); assert.equal(await prisma.productImage.count({ where: { productId } }), 3); assert.deepEqual(await amounts(), [25, 0]); assert.equal(await prisma.studioEntry.count({ where: { draftId: id, kind: 'REVERSAL' } }), 0)
})

test('decision 2: another look asked and not made when the owner finishes or throws away: finishing uses the first photo; nothing is given back for a photo that is there', async () => {
  // Photo 2 fails for good while a look at photo 0 waits: finish. The product has photo 0 (the first one) and photo 1.
  await fund(130); let id = await draft(); await run(id, 3); const first = (await keys(id))[0]
  await shop(() => regenerateSlot(prisma, id, 0, { reason: 'change', words: 'A darker background', agreed: true })); assert.deepEqual(await amounts(), [25, 50])
  await prisma.captureDraft.update({ where: { id }, data: { status: 'FAILED', error: 'The image service is busy' } }) // as after a failure of another part
  const { productId } = await shop(() => approveDraft(prisma, id, { publish: false, username: 'tendai' }))
  assert.deepEqual((await prisma.productImage.findMany({ where: { productId }, orderBy: { id: 'asc' } })).map((i) => i.imageKey).includes(first), true); assert.equal(await prisma.productImage.count({ where: { productId } }), 2); assert.deepEqual(await amounts(), [75, 0]); assert.equal(await prisma.studioEntry.count({ where: { draftId: id, kind: 'REVERSAL' } }), 0)
  // Thrown away while a look waits: the first photo was usable, so only what was set aside comes back.
  await clear(); await fund(130, 'away'); id = await draft(); await run(id, 4)
  await shop(() => regenerateSlot(prisma, id, 0, { reason: 'change', words: 'A darker background', agreed: true })); await shop(() => rejectDraft(prisma, id)); assert.deepEqual(await amounts(), [50, 0]); assert.equal(await prisma.studioEntry.count({ where: { draftId: id, kind: 'REVERSAL' } }), 0)
  // No first photo to put back (a draft from before this rule: the look was asked and the old photo was dropped): the look fails, the owner finishes, and the 25 paid for that photo come back once.
  await clear(); await fund(130, 'old'); id = await draft(); await run(id, 4)
  await shop(() => regenerateSlot(prisma, id, 1, { reason: 'change', words: 'A darker background', agreed: true }))
  await prisma.captureDraft.update({ where: { id }, data: { photoWords: { 1: { reason: 'change', words: 'A darker background' } } } }) // as it was stored before: no kept photo
  broken = true; assert.equal((await run(id, 2)).status, 'FAILED'); broken = false; assert.deepEqual(await amounts(), [25, 25])
  await shop(() => approveDraft(prisma, id, { publish: false, username: 'tendai' })); assert.deepEqual(await amounts(), [75, 0]); assert.equal(await journal(id), 'HOLD CHARGE:listing CHARGE:photo-0 CHARGE:photo-1 CHARGE:photo-2 HOLD:photo-1 RELEASE REVERSAL:photo-1')
})

test('a photo that the draft does not keep is not left in storage: thrown away meanwhile, or overtaken by a second making', async () => {
  await fund(100); let id = await draft(); await run(id, 1); let before = await files()
  let first = await givenUp(id); await shop(() => rejectDraft(prisma, id)); await first.late(); assert.equal(await files(), before, 'thrown away meanwhile: the late photo is not left behind')
  await clear(); await fund(100, 'over'); id = await draft(); await run(id, 1)
  first = await givenUp(id); assert.equal((await run(id, 5)).status, 'READY'); before = await files(); const made = await keys(id)
  await first.late(); assert.equal(await files(), before, 'overtaken: the late photo is not left behind'); assert.deepEqual(await keys(id), made)
  for (const k of made) assert.ok(await storage.get(k), 'the three kept photos are still readable')
})

test('the monthly limit at the turn of a month: last month\u2019s use does not count, what is set aside does, and use is counted in the month it is charged', async () => {
  await fund(1000); await setMonthlyLimit(prisma, 100)
  const last = new Date(Date.now() - 40 * 86_400_000)
  for (const [eventId, kind, available, held] of [['old-hold', 'HOLD', -80, 80], ['old-charge', 'CHARGE', 0, -80]] as const) await prisma.$executeRaw`INSERT INTO "StudioEntry" ("eventId", kind, available, held, actor, "createdAt") VALUES (${eventId}, ${kind}::"StudioEntryKind", ${available}, ${held}, 'tendai', ${last})`
  await prisma.studioAccount.update({ where: { id: 1 }, data: { available: { decrement: 80 } } })
  assert.equal((await readBalance(prisma)).usedThisMonth, 0); assert.deepEqual(await amounts(), [920, 0])
  const id = await draft(); assert.equal((await run(id, 4)).status, 'READY'); assert.equal((await readBalance(prisma)).usedThisMonth, 80)
  const second = await draft(); assert.match((await run(second, 1)).error!, /limit of 100 credits a month/)
  // Set aside last month and delivered this month: it counts for this month (where it is charged), and while it waits it counts as set aside.
  await clear(); await fund(1000, 'turn'); await setMonthlyLimit(prisma, 100)
  await prisma.$executeRaw`INSERT INTO "StudioEntry" ("eventId", kind, available, held, actor, "createdAt") VALUES ('wait-hold', 'HOLD'::"StudioEntryKind", -80, 80, 'tendai', ${last})`; await prisma.studioAccount.update({ where: { id: 1 }, data: { available: { decrement: 80 }, held: { increment: 80 } } })
  const third = await draft(); assert.match((await run(third, 1)).error!, /limit of 100 credits a month/, 'what waits from last month still counts against this month')
})

// From the separate check of checkpoint 24: a making given up BY TIME ALONE (its turn is simply older than six minutes and
// nobody took a new one) answers after the draft was changed. The clock is put back only while the turn is taken.
const oldTurn = async (id: number) => {
  const g = gated(); mock.timers.enable({ apis: ['Date'], now: Date.now() - 7 * 60_000 })
  let step: Promise<unknown>
  try { step = shop(() => runNextStep(prisma, id, g.deps, 'tendai')); for (let i = 0; i < 300 && !(await prisma.captureDraft.findUniqueOrThrow({ where: { id } })).busySince; i++) await new Promise((r) => setTimeout(r, 10)) } finally { mock.timers.reset() }
  return { late: async () => { g.go(); await step } }
}
test('a making given up by time alone answers after the draft was changed: a photo sent back stays sent back, an agreed look is still made, and another photo\u2019s notes are not wiped', async () => {
  // Photo 0 is sent back as a mistake while the old making of photo 2 is out.
  await fund(100); let id = await draft(); await run(id, 3)
  let old = await oldTurn(id); const wrong = (await keys(id))[0]
  await shop(() => regenerateSlot(prisma, id, 0, { reason: 'error', words: 'One button is missing' })); await old.late()
  let now = await keys(id); assert.equal(now[0], '', 'the photo sent back is not shown again'); assert.ok(now[2], 'the late photo itself is kept, in its own place'); assert.notEqual(now[2], wrong)
  assert.equal((await prisma.captureDraft.findUniqueOrThrow({ where: { id } })).status, 'GENERATING'); assert.equal((await run(id, 1)).status, 'READY'); assert.ok((await keys(id))[0] !== wrong); assert.deepEqual(await amounts(), [20, 0])
  // The same, and the correction fails and the draft is thrown away: decision 1 applies.
  await clear(); await fund(100, 'b'); id = await draft(); await run(id, 3); old = await oldTurn(id)
  await shop(() => regenerateSlot(prisma, id, 0, { reason: 'error', words: 'One button is missing' })); await old.late(); broken = true; await run(id, 1); broken = false
  await shop(() => rejectDraft(prisma, id)); assert.equal(await prisma.studioEntry.count({ where: { draftId: id, kind: 'REVERSAL' } }), 1); assert.deepEqual(await amounts(), [45, 0])
  // An agreed look at photo 0 while the old making of photo 2 is out: the look is still made, and charged once.
  await clear(); await fund(200, 'c'); id = await draft(); await run(id, 3); old = await oldTurn(id); const first = (await keys(id))[0]
  await shop(() => regenerateSlot(prisma, id, 0, { reason: 'change', words: 'A darker background', agreed: true })); await old.late()
  now = await keys(id); assert.equal(now[0], '', 'the look is still to be made'); assert.ok(now[2]); assert.equal((await run(id, 1)).status, 'READY'); assert.ok((await keys(id))[0] && (await keys(id))[0] !== first); assert.deepEqual(await amounts(), [95, 0])
  // The old making is itself a look at photo 1; meanwhile a look at photo 0 is agreed: both are made, both notes are right.
  await clear(); await fund(300, 'd'); id = await draft(); await run(id, 4)
  await shop(() => regenerateSlot(prisma, id, 1, { reason: 'change', words: 'Warmer light', agreed: true })); old = await oldTurn(id)
  await shop(() => regenerateSlot(prisma, id, 0, { reason: 'change', words: 'A darker background', agreed: true })); await old.late()
  const notes = (await prisma.captureDraft.findUniqueOrThrow({ where: { id } })).photoWords as Record<string, { words: string; was?: string }>
  assert.equal(notes['0']?.words, 'A darker background'); assert.ok(notes['0']?.was, 'the first photo of place 0 is still kept for its look'); assert.equal(notes['1']?.was, undefined)
  assert.equal((await run(id, 1)).status, 'READY'); assert.deepEqual(await amounts(), [170, 0]); assert.equal(await journal(id), 'HOLD CHARGE:listing CHARGE:photo-0 CHARGE:photo-1 CHARGE:photo-2 HOLD:photo-1 HOLD:photo-0 CHARGE:photo-1 CHARGE:photo-0')
})

test('the monthly limit is not made wider by giving back for a photo of last month', async () => {
  await fund(1000); await setMonthlyLimit(prisma, 100)
  const last = new Date(Date.now() - 40 * 86_400_000), old = await draft(); await run(old, 4)
  await prisma.$executeRaw`ALTER TABLE "StudioEntry" DISABLE TRIGGER USER`; try { await prisma.studioEntry.updateMany({ where: { draftId: old }, data: { createdAt: last } }) } finally { await prisma.$executeRaw`ALTER TABLE "StudioEntry" ENABLE TRIGGER USER` }
  assert.equal((await readBalance(prisma)).usedThisMonth, 0)
  const now = await draft(); assert.equal((await run(now, 4)).status, 'READY'); assert.equal((await readBalance(prisma)).usedThisMonth, 80)
  const look = () => shop(() => regenerateSlot(prisma, now, 0, { reason: 'change', words: 'A darker background', agreed: true }))
  await assert.rejects(look(), /limit of 100 credits a month/)
  // Last month's draft: a mistake sent back, then thrown away. 25 come back, and this month's use stays 80.
  await shop(() => regenerateSlot(prisma, old, 1, { reason: 'error', words: 'One button is missing' })); await shop(() => rejectDraft(prisma, old))
  assert.equal(await prisma.studioEntry.count({ where: { draftId: old, kind: 'REVERSAL' } }), 1); assert.equal((await readBalance(prisma)).usedThisMonth, 80); await assert.rejects(look(), /limit of 100 credits a month/)
  // Given back for a photo of THIS month does make room again.
  await shop(() => regenerateSlot(prisma, now, 2, { reason: 'error', words: 'The colour is wrong' })); broken = true; await run(now, 1); broken = false
  assert.equal((await readBalance(prisma)).usedThisMonth, 80); await shop(() => rejectDraft(prisma, now))
  assert.equal((await readBalance(prisma)).usedThisMonth, 55)
})
