// ZP-1623: the second look at everything the Studio makes, against DATABASE_URL, with made-up AI. No request leaves this machine.
import assert from 'node:assert/strict'
import { AsyncLocalStorage } from 'node:async_hooks'
import { spawnSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { after, before, beforeEach, test } from 'node:test'
import sharp from 'sharp'

process.env.OPENAI_API_KEY = process.env.OPENAI_API_KEY || 'test-openai-key'
process.env.ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY || 'test-anthropic-key'

import prisma from '../src/lib/db'
import type { ListingDraft } from '../src/lib/ai/listing'
import { writeListing } from '../src/lib/ai/listing-text'
import { generateFashionPhoto } from '../src/lib/ai/openai-images'
import { checkResult } from '../src/lib/ai/studio-check'
import { approveDraft } from '../src/lib/capture/approve'
import { createDraft, updateDraft } from '../src/lib/capture/drafts'
import { regenerateSlot, runNextStep } from '../src/lib/capture/run'
import { LocalImageStorage } from '../src/lib/storage/local'
import { readCosts, type ProviderClients } from '../src/lib/studio/attempts'
import { verdictOf, wordingFindings, type Finding } from '../src/lib/studio/check'
import { listingKey, readQuality } from '../src/lib/studio/checks'
import { post, readBalance } from '../src/lib/studio/credits'

const words = (o: Partial<ListingDraft>): ListingDraft => ({ publicName: 'Phone', description: 'A blue phone.', categoryId: null, colours: null, sizes: null, fabric: null, care: null, altText: 'Phone', details: [], ...o })

// A fixed set of wordings, so that a change of the rules shows what it changes. [description, the owner's note, the verdict]
const WORDINGS: [string, string | null, string][] = [
  ['A blue phone with three cameras.', null, 'PASSED'],
  ['A new season, a new look.', null, 'PASSED'],
  ['Comes with a 6 month warranty.', null, 'REJECTED'],
  ['Comes with a 6 month warranty.', 'used, 6-month warranty', 'PASSED'],
  ['Unlocked and ready to use.', 'Unlocked', 'PASSED'],
  ['Unlocked and ready to use.', 'Used phone', 'REJECTED'],
  ['A genuine leather bag.', 'leather', 'REJECTED'],
  ['Waterproof case.', null, 'REJECTED'],
  ['Water-resistant.', 'water resistant', 'PASSED'],
  ['Only $20 today.', null, 'REJECTED'],
  ['Free delivery.', 'free delivery in Harare', 'REJECTED'],
  ['128 GB of memory.', '128GB, black', 'PASSED'],
  ['128 GB of memory.', '64 GB', 'LOOK'],
  ['Soft cotton dress.', null, 'LOOK'],
  ['A linen-look shirt.', null, 'PASSED'],
  ['Two pockets and 5 buttons.', null, 'PASSED'],
  ['80% wool.', '80% wool', 'PASSED'],
]
test('wording rules: the same answer every time, without AI', () => {
  for (const [description, note, verdict] of WORDINGS) assert.equal(verdictOf(wordingFindings(words({ description }), note)), verdict, `${description} / ${note}`)
  assert.equal(verdictOf(wordingFindings(words({ sizes: 'S, M, L' }), 'sizes S M L')), 'PASSED')
  assert.equal(verdictOf(wordingFindings(words({ sizes: 'S, M, XL' }), 'sizes S M L')), 'LOOK')
})
test('ugly or unclear is for the owner; a wrong product is refused only when it is certain', () => {
  const v = (code: Finding['code'], sure: boolean) => verdictOf([{ code, sure, note: '' }])
  assert.deepEqual([v('flaw', true), v('unclear', true), v('unchecked', false), v('changed', false), v('number', true)], ['LOOK', 'LOOK', 'LOOK', 'LOOK', 'LOOK'])
  for (const c of ['changed', 'added', 'person', 'unseen', 'repeat', 'claim'] as const) assert.equal(v(c, true), 'REJECTED', c)
})

const business = new AsyncLocalStorage<unknown>()
const shop = <T>(work: () => Promise<T>): Promise<T> => business.run({ id: 'zp1623', brand: { name: 'Zp1623', tagline: '' } }, work)
let storage: LocalImageStorage, dir = '', made = 0
const drafts: number[] = [], products: number[] = []
const pic = async (n = ++made) => Buffer.from(await sharp(Buffer.from(Array.from({ length: 64 }, (_, i) => Math.imul(n * 64 + i + 7, 2654435761) >>> 24)), { raw: { width: 8, height: 8, channels: 1 } }).resize(80, 120, { kernel: 'nearest', fit: 'fill' }).png().toBuffer())
const clear = async () => {
  await prisma.$executeRawUnsafe('TRUNCATE "StudioEntry", "StudioAttempt", "StudioCheck" RESTART IDENTITY')
  await prisma.studioAccount.update({ where: { id: 1 }, data: { available: 0, held: 0, monthlyLimit: null, pausedAt: null } })
}

// One made-up Claude writes and looks; one made-up OpenAI makes pictures (and looks when it must). What each was asked is kept.
type Ask = { system?: string; text: string; images: number; instructions?: string }
let listing = words({}), found: (Finding[] | Error | 'junk')[] = [], asks: Ask[] = [], photoAsks: string[] = [], picture = async () => pic()
const nextFound = () => { const f = found.length ? found.shift()! : []; if (f instanceof Error) throw f; return f === 'junk' ? '{"findings":[{"code":"nonsense"}]}' : JSON.stringify({ findings: f }) }
const isCheck = (s: string) => /You did not make it/.test(s)
type Block = { type: string; text?: string }
const claude = { messages: { create: async (b: { system: string; messages: { content: Block[] }[] }) => {
  const c = b.messages[0].content
  if (isCheck(b.system)) asks.push({ system: b.system, text: c.at(-1)!.text!, images: c.filter((x) => x.type === 'image').length })
  else photoAsks.push(b.system)
  return { _request_id: 'r', stop_reason: 'end_turn', content: [{ type: 'text', text: isCheck(b.system) ? nextFound() : JSON.stringify(listing) }], usage: { input_tokens: 1000, output_tokens: 500 } }
} } }
const openai = { responses: { create: async (b: { instructions?: string; input: { content: Block[] }[] }) => {
  const c = b.input[0].content
  if (b.instructions) { asks.push({ instructions: b.instructions, text: c.at(-1)!.text!, images: c.filter((x) => x.type === 'input_image').length }); return { id: 'r', output: [], output_text: nextFound(), usage: { input_tokens: 1000, output_tokens: 500 } } }
  photoAsks.push(c.at(-1)!.text!)
  return { id: 'r', output: [{ type: 'image_generation_call', result: (await picture()).toString('base64') }], usage: { input_tokens: 1000, output_tokens: 100 }, tool_usage: { image_gen: { output_tokens: 1000 } } }
} } }
let clients: ProviderClients = {}
const run = async (id: number, times = 1) => { let d; for (let i = 0; i < times; i++) d = await shop(() => runNextStep(prisma, id, { storage, writeListing, generateFashionPhoto, check: checkResult, clients }, 'tendai')); return d! }
const draft = async (notes = 'blue phone') => { const d = await shop(async () => createDraft(prisma, { subject: 'PRODUCT', imageMode: 'AI', sellingPriceUsd: 20, notes }, { reference: [await pic(), await pic()], own: [] }, storage)); drafts.push(d.id); return d.id }
const approve = async (id: number, looked?: boolean) => { const r = await shop(() => approveDraft(prisma, id, { publish: false, username: 'tendai', looked })); products.push(r.productId); return r }
const rows = (draftId: number) => prisma.studioCheck.findMany({ where: { draftId }, orderBy: { id: 'asc' } })
const credits = async () => { const b = await readBalance(prisma); return [b.available, b.held] }
const wrong = (sure: boolean, note = 'Your phone has three cameras and this picture has two.'): Finding => ({ code: 'changed', sure, note })

before(async () => {
  process.env.GRACE_MULTI_BUSINESS = 'true'
  ;(globalThis as Record<symbol, unknown>)[Symbol.for('vyra.business')] = business
  dir = await mkdtemp(path.join(os.tmpdir(), 'zp1623-')); storage = new LocalImageStorage(dir)
})
beforeEach(async () => {
  await clear(); await post(prisma, 'FUND', 500, 'pay-1623', 'vyra')
  listing = words({}); found = []; asks = []; photoAsks = []; picture = async () => pic(); clients = { claude: claude as never, openai: openai as never, waits: [1] }
})
after(async () => {
  await prisma.captureDraft.deleteMany({ where: { id: { in: drafts } } })
  await prisma.stockMovement.deleteMany({ where: { productId: { in: products } } }); await prisma.product.deleteMany({ where: { id: { in: products } } })
  await clear(); await rm(dir, { recursive: true, force: true }); await prisma.$disconnect()
  delete process.env.GRACE_MULTI_BUSINESS; delete (globalThis as Record<symbol, unknown>)[Symbol.for('vyra.business')]
})

test('each part is looked at by the AI that did not make it, and what was looked at is written down', async () => {
  const id = await draft(), d = await run(id, 4)
  assert.equal(d.status, 'READY'); assert.deepEqual(Object.values(d.checks!).map((c) => c.verdict), Array(4).fill('PASSED'))
  assert.ok(asks[0].instructions && asks.slice(1).every((a) => a.system), 'Claude wrote, so OpenAI read it; OpenAI made the pictures, so Claude looked')
  assert.deepEqual(asks.map((a) => a.images), [2, 3, 3, 3], "the owner's own photos, and then the new picture")
  const all = await rows(id), kept = (await prisma.captureDraft.findUniqueOrThrow({ where: { id } }))
  assert.deepEqual(all.map((r) => [r.unit, r.verdict]), [['listing', 'PASSED'], ['photo-0', 'PASSED'], ['photo-1', 'PASSED'], ['photo-2', 'PASSED']])
  assert.deepEqual(all.slice(1).map((r) => r.savedAs), kept.generatedKeys)
  assert.equal(new Set(all.map((r) => r.output)).size, 4); assert.equal(new Set(all.map((r) => r.references)).size, 1)
  for (const r of all) { assert.notEqual(r.maker, r.evaluator); assert.match(r.evaluatorVersion, /^check-v\d\+rules-v\d$/); assert.match(r.makerVersion, /-v\d/) }
  assert.deepEqual(await credits(), [420, 0], 'the shop does not pay for the second look')
  const c = await readCosts(prisma, new Date(Date.now() - 3600_000), new Date(Date.now() + 3600_000))
  assert.deepEqual([c.delivered, c.charged, c.unmatched], [4, 4, []]); assert.equal(Math.round(c.checksUsd * 1000), 70); assert.ok(c.costUsd > c.checksUsd)
  await approve(id)
})
test('a changed product is not kept and not charged; the next try is told why; twice is told to the owner', async () => {
  const id = await draft(); await run(id)
  found = [[wrong(true)], [wrong(true, 'The colour is wrong.')], [wrong(true)]]
  let d = await run(id)
  assert.deepEqual([d.status, d.error, d.photos.generated[0]], ['GENERATING', null, null]); assert.deepEqual(await credits(), [420, 75])
  d = await run(id)
  assert.match(photoAsks.at(-1)!, /Not like the last try[\s\S]*Your phone has three cameras/)
  assert.equal(d.status, 'FAILED'); assert.match(d.error!, /not right, so we did not keep it and you were not charged for it\. The colour is wrong\. Tap Retry/)
  assert.deepEqual((await rows(id)).slice(1).map((r) => [r.verdict, r.savedAs]), [['REJECTED', null], ['REJECTED', null]])
  assert.equal((await run(id)).status, 'FAILED')
  d = await run(id); assert.equal(d.status, 'GENERATING'); assert.ok(d.photos.generated[0]); assert.deepEqual(await credits(), [420, 50])
  await run(id); assert.doesNotMatch(photoAsks.at(-1)!, /Not like the last try/, 'another part starts clean')
  assert.ok((await prisma.captureDraft.findUniqueOrThrow({ where: { id } })).aiCostCents > 0)
})
test('not certain: kept, marked, and the owner has to look before using it', async () => {
  const id = await draft(); await run(id); found = [[wrong(false)]]
  const d = await run(id, 3); assert.equal(d.status, 'READY')
  assert.deepEqual(d.checks!['photo-0'], { verdict: 'LOOK', notes: [wrong(false).note] })
  await assert.rejects(approve(id), (e: { status?: number; extra?: { field?: string }; message: string }) => e.status === 400 && e.extra?.field === 'looked' && /Look at the marked points/.test(e.message))
  assert.equal((await rows(id)).filter((r) => r.evaluator === 'owner').length, 0)
  await approve(id, true)
  assert.deepEqual((await rows(id)).filter((r) => r.evaluator === 'owner').map((r) => [r.unit, r.verdict]), [['listing', 'PASSED'], ['photo-0', 'PASSED'], ['photo-1', 'PASSED'], ['photo-2', 'PASSED']])
})
test('nobody could look, or the answer makes no sense: the picture is kept and the owner is asked', async () => {
  const id = await draft(); await run(id); found = [new Error('away'), 'junk']
  const d = await run(id, 3)
  assert.equal(d.status, 'READY'); assert.deepEqual([0, 1, 2].map((n) => d.checks![`photo-${n}`].verdict), ['LOOK', 'LOOK', 'PASSED'])
  assert.match(d.checks!['photo-1'].notes[0], /second check could not be done/)
  assert.equal((await rows(id))[1].evaluator, 'rules')
})
test('with one provider the same AI has to look, and the record says so', async () => {
  clients = { openai: openai as never, waits: [1] }
  const { findings, model } = await checkResult({ style: 'PRODUCT', references: [await pic()], notes: null, details: [], made: { photo: await pic(), slot: 2 }, maker: 'openai', clients: { openai: openai as never } })
  assert.deepEqual(findings, []); assert.match(model, /^gpt-/); assert.match(asks[0].instructions!, /close view: parts outside the picture are not missing/)
  await assert.rejects(checkResult({ style: 'PRODUCT', references: [], notes: null, details: [], made: { listing }, maker: 'openai', clients: {} }), /No AI is set up/)
})
test('children’s clothes: the one who looks refuses any person; for adults a model is right', async () => {
  const ask = async (style: 'GARMENT' | 'MODEL') => { await checkResult({ style, references: [await pic()], notes: null, details: [], made: { photo: await pic(), slot: 0 }, maker: 'openai', clients: { client: claude as never } }); return asks.at(-1)!.system! }
  assert.match(await ask('GARMENT'), /"person": any person, face, hand/); assert.match(await ask('MODEL'), /A grown-up model is right here/)
})
test('an invented promise is refused without paying for a second look, and the writer is told', async () => {
  listing = words({ description: 'Unlocked phone with a warranty.' })
  const id = await draft(); let d = await run(id)
  assert.deepEqual([d.status, d.listing, asks.length], ['GENERATING', null, 0])
  d = await run(id); assert.equal(d.status, 'FAILED'); assert.match(d.error!, /The words say “Unlocked”, and your note does not/)
  assert.match(photoAsks.at(-1)!, /do not repeat it:[\s\S]*Unlocked/)
  listing = words({ description: 'Blue phone, 128 GB.' }); d = await run(id)
  assert.deepEqual(d.checks!.listing, { verdict: 'LOOK', notes: ['Is “128 GB” right? It is not in your note.'] })
  // The owner corrects the words: they are the owner's own now, and nothing is marked.
  await run(id, 3); const same = await shop(() => updateDraft(prisma, id, { listing: d.listing, sellingPriceUsd: 30 })); assert.equal(same.checks!.listing.verdict, 'LOOK', 'another price does not take the mark away')
  const mine = await shop(() => updateDraft(prisma, id, { listing: { ...d.listing, description: 'Blue phone, 64 GB.' } })); assert.equal(mine.checks!.listing, undefined)
  await approve(id)
})
test('the same picture twice is seen without AI, also when it comes back after "make again"', async () => {
  const id = await draft(); await run(id); const one = await pic(); picture = async () => one
  await run(id, 2)
  const r = (await rows(id)).at(-1)!; assert.deepEqual([r.unit, r.verdict, r.evaluator, (r.findings as unknown as Finding[])[0].code], ['photo-1', 'REJECTED', 'rules', 'repeat'])
  picture = async () => pic(); await run(id, 2)
  await shop(() => regenerateSlot(prisma, id, 0, { reason: 'error', words: 'Wrong colour' })); picture = async () => one
  await run(id); assert.equal((await rows(id)).at(-1)!.verdict, 'REJECTED')
})
test('the owner’s word stands next to the check: missed mistakes and false alarms are counted for each version', async () => {
  const id = await draft(); await run(id); found = [[], [wrong(false)]]; await run(id, 3)
  await shop(() => regenerateSlot(prisma, id, 0, { reason: 'error', words: 'Wrong colour' }))
  assert.equal((await rows(id)).at(-1)!.evaluator, 'owner')
  await run(id); await approve(id, true)
  const q = Object.values(await readQuality(prisma, new Date(Date.now() - 3600_000), new Date(Date.now() + 3600_000)))
  const photos = q.find((x) => x.looked === 4)!; assert.deepEqual([photos.passed, photos.look, photos.judged, photos.missed, photos.alarms, photos.sameModel], [3, 1, 4, 1, 1, 0])
  const directory = JSON.stringify([{ id: 'shop-a', name: 'A', office: 'office.a.example', websites: { s: 'a.example' }, photos: 'p' }])
  const r = spawnSync(process.execPath, ['--import', 'tsx', 'server/studio-quality.ts'], { env: { ...process.env, VYRA_DIRECTORY: directory, VYRA_DB_SHOP_A: process.env.DATABASE_URL }, encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /the owner judged {3}4: 1 wrong that the check had passed, 1 right that it had marked/); assert.doesNotMatch(r.stdout, /cameras|Blue/i)
})
test('the record cannot be edited or removed, and a kept part always has its name', async () => {
  const id = await draft(); await run(id); const [r] = await rows(id)
  assert.equal(r.savedAs, listingKey(listing))
  await assert.rejects(prisma.studioCheck.update({ where: { id: r.id }, data: { verdict: 'PASSED' } }), /never edited/); await assert.rejects(prisma.studioCheck.delete({ where: { id: r.id } }), /never edited/)
  await assert.rejects(prisma.studioCheck.create({ data: { draftId: id, unit: 'photo-0', output: 'x', references: 'x', maker: 'x', makerVersion: 'x', evaluator: 'x', evaluatorVersion: 'x', verdict: 'PASSED' } }))
})
test('a single shop: no check, no mark, no record', async () => {
  delete process.env.GRACE_MULTI_BUSINESS
  try {
    const d = await createDraft(prisma, { imageMode: 'AI' }, { reference: [await pic()], own: [] }, storage); drafts.push(d.id)
    const one = await runNextStep(prisma, d.id, { storage, writeListing: async () => ({ listing: words({ description: 'Unlocked.' }), costCents: 1, writer: 'claude' }), generateFashionPhoto, check: async () => assert.fail('never asked') })
    assert.equal(one.listing!.description, 'Unlocked.'); assert.equal('checks' in one, false); assert.equal((await rows(d.id)).length, 0)
  } finally { process.env.GRACE_MULTI_BUSINESS = 'true' }
})
