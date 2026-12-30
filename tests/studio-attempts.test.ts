// ZP-1622: the record of every AI request, against DATABASE_URL, with made-up providers. No request leaves this machine.
import assert from 'node:assert/strict'
import { AsyncLocalStorage } from 'node:async_hooks'
import { spawnSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { after, before, beforeEach, test } from 'node:test'
import Anthropic from '@anthropic-ai/sdk'
import OpenAI from 'openai'
import sharp from 'sharp'

process.env.OPENAI_API_KEY = process.env.OPENAI_API_KEY || 'test-openai-key'
process.env.ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY || 'test-anthropic-key'

import prisma from '../src/lib/db'
import { writeListing } from '../src/lib/ai/listing-text'
import { generateFashionPhoto } from '../src/lib/ai/openai-images'
import { createDraft, getDraft } from '../src/lib/capture/drafts'
import { regenerateSlot, runNextStep } from '../src/lib/capture/run'
import { LocalImageStorage } from '../src/lib/storage/local'
import { MAX_WASTED, readCosts, type ProviderClients } from '../src/lib/studio/attempts'
import { post, readBalance } from '../src/lib/studio/credits'

const business = new AsyncLocalStorage<unknown>()
const shop = <T>(work: () => Promise<T>): Promise<T> => business.run({ id: 'zp1622', brand: { name: 'Zp1622', tagline: '' } }, work)
let storage: LocalImageStorage, dir = '', made = 0
const drafts: number[] = []
const clear = async () => {
  await prisma.$executeRawUnsafe('TRUNCATE "StudioEntry", "StudioAttempt" RESTART IDENTITY')
  await prisma.studioAccount.update({ where: { id: 1 }, data: { available: 0, held: 0, monthlyLimit: null, pausedAt: null } })
}
const pic = async (n = ++made) => Buffer.from(await sharp(Buffer.from(Array.from({ length: 64 }, (_, i) => Math.imul(n * 64 + i + 1, 2654435761) >>> 24)), { raw: { width: 8, height: 8, channels: 1 } }).resize(80, 120, { kernel: 'nearest', fit: 'fill' }).png().toBuffer())

// The providers: each asks the next thing in its list, and the last one again and again.
type Say = (() => unknown) | Error
const LISTING = { publicName: 'Zp1622 dress', description: 'Soft.', categoryId: null, colours: null, sizes: null, fabric: null, care: null, altText: 'Dress', details: [] }
const text = (): unknown => ({ _request_id: 'req_text', stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(LISTING) }], usage: { input_tokens: 1000, output_tokens: 500 } }) // 0.4 + 1.0 cents
const photo = (n?: number) => async () => ({ id: 'resp_photo', output: [{ type: 'image_generation_call', result: (await pic(n)).toString('base64') }], usage: { input_tokens: 1000, output_tokens: 100 }, tool_usage: { image_gen: { output_tokens: 1000 } } }) // 0.8 + 0.4 + 3.0 cents
const empty = () => ({ id: 'resp_empty', output: [], usage: { input_tokens: 1000, output_tokens: 0 } }) // 0.8 cents
const http = (status: number, code?: string) => OpenAI.APIError.generate(status, { error: { message: 'secret words of the provider', code } }, undefined, new Headers({ 'x-request-id': `req_${status}` }))
const lost = () => new OpenAI.APIConnectionError({ message: 'gone' })
let claude: Say[] = [], openai: Say[] = [], asked = 0
const next = (list: Say[]) => async () => { asked++; const s = list.length > 1 ? list.shift()! : list[0]; if (s instanceof Error) throw s; return s() }
const clients = (): ProviderClients => ({ claude: { messages: { create: next(claude) } } as never, openai: { responses: { create: next(openai) } } as never, waits: [1, 1] })
const run = async (id: number, times = 1) => { let d; for (let i = 0; i < times; i++) d = await shop(() => runNextStep(prisma, id, { storage, writeListing, generateFashionPhoto, clients: clients() }, 'tendai')); return d! }
const draft = async () => { const d = await shop(async () => createDraft(prisma, { imageMode: 'AI', sellingPriceUsd: 20 }, { reference: [await pic()], own: [] }, storage)); drafts.push(d.id); return d.id }
const tries = async (draftId: number) => (await prisma.studioAttempt.findMany({ where: { draftId }, orderBy: { id: 'asc' } })).map((t) => [t.unit, t.provider, t.outcome, t.costMicroUsd, t.estimated, t.reason])
const costs = () => readCosts(prisma, new Date(Date.now() - 3600_000), new Date(Date.now() + 3600_000))

before(async () => {
  process.env.GRACE_MULTI_BUSINESS = 'true'
  ;(globalThis as Record<symbol, unknown>)[Symbol.for('vyra.business')] = business
  dir = await mkdtemp(path.join(os.tmpdir(), 'zp1622-')); storage = new LocalImageStorage(dir)
})
beforeEach(async () => { claude = [text]; openai = [photo()]; asked = 0; await clear(); await post(prisma, 'FUND', 500, 'pay-1', 'vyra') })
after(async () => {
  await prisma.captureDraft.deleteMany({ where: { id: { in: drafts } } })
  await clear(); await rm(dir, { recursive: true, force: true }); await prisma.$disconnect()
  delete process.env.GRACE_MULTI_BUSINESS; delete (globalThis as Record<symbol, unknown>)[Symbol.for('vyra.business')]
})

test('a whole piece: four tries with their real cost, matching the four parts the shop paid for', async () => {
  const id = await draft(), d = await run(id, 4)
  assert.equal(d.status, 'READY')
  assert.deepEqual(await tries(id), [['listing', 'anthropic', 'DELIVERED', 14_000, false, null], ...[0, 1, 2].map((n) => [`photo-${n}`, 'openai', 'DELIVERED', 42_000, false, null])])
  const r = await costs()
  assert.equal(r.costUsd, 0.14); assert.equal(r.creditsCharged, 80); assert.deepEqual([r.delivered, r.charged, r.wastedUsd, r.unmatched], [4, 4, 0, []])
  assert.equal(d.aiCostCents, 0, 'the shop is never told what Vyra pays')
  await shop(() => regenerateSlot(prisma, id, 1, { reason: 'error', words: 'Wrong colour' })); await run(id)
  const again = await costs(); assert.deepEqual([again.delivered, again.charged, again.costUsd], [5, 4, 0.182]) // the free correction still costs Vyra
})
test('the provider is busy: it is asked again, and each time is written down at no cost', async () => {
  const id = await draft(); await run(id)
  openai = [http(429), http(503), photo()]
  await run(id)
  assert.deepEqual((await tries(id)).slice(1).map((t) => [t[2], t[3], t[5]]), [['REFUSED', 0, 'http-429'], ['REFUSED', 0, 'http-503'], ['DELIVERED', 42_000, null]])
  openai = [http(429)]; asked = 0
  assert.equal((await run(id)).status, 'FAILED'); assert.equal(asked, 3)
  openai = [http(429, 'insufficient_quota')]; asked = 0
  await run(id); assert.equal(asked, 1); assert.equal((await tries(id)).at(-1)![5], 'no-money')
  assert.doesNotMatch(JSON.stringify(await prisma.studioAttempt.findMany()), /secret words/)
})
test('no answer: never asked again by itself, booked at an estimate, and the shop is not charged', async () => {
  const id = await draft(); await run(id)
  for (const [error, reason] of [[lost(), 'connection'], [new OpenAI.APIConnectionTimeoutError(), 'timeout'], [http(500), 'http-500']] as const) {
    openai = [error]; asked = 0
    const d = await run(id)
    assert.equal(asked, 1); assert.equal(d.status, 'FAILED'); assert.deepEqual((await tries(id)).at(-1)!.slice(2), ['UNKNOWN', 160_000, true, reason])
  }
  const b = await readBalance(prisma); assert.deepEqual([b.available, b.held], [420, 75])
  openai = [photo()]; assert.equal((await run(id, 3)).status, 'READY')
  const r = await costs(); assert.deepEqual([r.estimatedUsd, r.wastedUsd, r.charged], [0.48, 0.48, 4])
})
test('an answer without a picture, and the same picture twice, are paid for and not used', async () => {
  const id = await draft(); await run(id)
  openai = [empty]; await run(id)
  openai = [photo(90_001)]; await run(id, 2)
  assert.deepEqual((await tries(id)).slice(1).map((t) => t.slice(0, 4)), [['photo-0', 'openai', 'UNUSED', 8_000], ['photo-0', 'openai', 'DELIVERED', 42_000], ['photo-1', 'openai', 'UNUSED', 42_000]])
  assert.equal((await prisma.captureDraft.findUniqueOrThrow({ where: { id } })).aiCostCents, 2 + 1 + 5 + 5)
})
test('Claude is away: OpenAI writes, and both are written down', async () => {
  const id = await draft()
  claude = [Anthropic.APIError.generate(400, { error: {} }, 'x', new Headers())]
  openai = [() => ({ id: 'resp_text', output: [], output_text: JSON.stringify(LISTING), usage: { input_tokens: 1000, output_tokens: 500 } })]
  await run(id)
  assert.deepEqual((await tries(id)).map((t) => t.slice(1, 4)), [['anthropic', 'REFUSED', 0], ['openai', 'DELIVERED', 28_000]])
})
test('the server stopped in the middle: the try is closed at an estimate before a new one starts', async () => {
  const id = await draft(); await run(id)
  await prisma.studioAttempt.create({ data: { draftId: id, unit: 'photo-0', provider: 'openai', model: 'm' } })
  await prisma.captureDraft.update({ where: { id }, data: { status: 'GENERATING', busySince: new Date() } })
  asked = 0; await run(id); assert.equal(asked, 0, 'still claimed: nothing is asked')
  await prisma.captureDraft.update({ where: { id }, data: { busySince: new Date(Date.now() - 7 * 60_000) } })
  await run(id)
  assert.deepEqual((await tries(id)).slice(1).map((t) => t.slice(2)), [['UNKNOWN', 160_000, true, 'stopped'], ['DELIVERED', 42_000, false, null]])
})
test('a part that keeps failing at Vyra\'s cost stops, in words the owner understands', async () => {
  const id = await draft(); await run(id); openai = [empty]
  await run(id, MAX_WASTED); asked = 0
  const d = await run(id); assert.equal(asked, 0); assert.match(d.error!, /tried this picture 5 times.*You were not charged for it/)
})
test('the stop: nothing is asked or set aside, and the work goes on afterwards', async () => {
  const directory = JSON.stringify([{ id: 'shop-a', name: 'A', office: 'office.a.example', websites: { s: 'a.example' }, photos: 'p' }])
  const tool = (...args: string[]) => { const r = spawnSync(process.execPath, ['--import', 'tsx', 'server/studio-costs.ts', ...args], { env: { ...process.env, VYRA_DIRECTORY: directory, VYRA_DB_SHOP_A: process.env.DATABASE_URL }, encoding: 'utf8' }); return { code: r.status, out: r.stdout + r.stderr } }
  const id = await draft()
  assert.deepEqual(tool('pause', 'all'), { code: 0, out: 'shop-a: AI work is stopped.\n' })
  const d = await run(id); assert.equal(asked, 0); assert.match(d.error!, /The Studio is paused for now\. Your photos are kept and you were not charged/)
  const b = await readBalance(prisma); assert.deepEqual([b.available, b.held], [500, 0])
  assert.match(tool('report').out, /AI work is stopped/); assert.equal(tool('resume', 'shop-a').code, 0)
  assert.equal((await run(id, 4)).status, 'READY')
  const r = tool('report').out; assert.match(r, /paid by the shop {3}\$0\.80 \(80 credits, 4 parts\)/); assert.match(r, /cost of the AI {5}\$0\.14\n/); assert.doesNotMatch(r, /LOOK AT THIS/)
  await prisma.$executeRawUnsafe('TRUNCATE "StudioAttempt"'); assert.match(tool('report').out, /LOOK AT THIS: .*draft \d+, listing/)
  for (const bad of [['pause'], ['pause', 'nobody'], ['report', '2026-13'], []]) assert.equal(tool(...bad).code, 1, bad.join(' '))
  assert.equal((await shop(() => getDraft(prisma, id)))!.status, 'READY')
})
