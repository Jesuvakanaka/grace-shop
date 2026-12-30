// ZP-1674: Studio work for phones and children's clothes on Vyra Start, against DATABASE_URL with made-up AI.
import assert from 'node:assert/strict'
import { AsyncLocalStorage } from 'node:async_hooks'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { after, before, test } from 'node:test'

process.env.OPENAI_API_KEY = process.env.OPENAI_API_KEY || 'test-openai-key'
process.env.ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY || 'test-anthropic-key'

import sharp from 'sharp'
import prisma from '../src/lib/db'
import { buildPhotoPrompt } from '../src/lib/ai/master-prompt'
import { studioListingSystem, studioPhotoPrompt } from '../src/lib/ai/studio-prompts'
import { createDraft, type CaptureDraftDto } from '../src/lib/capture/drafts'
import { runNextStep, type RunDeps } from '../src/lib/capture/run'
import { sameView } from '../src/lib/capture/same-view'
import { LocalImageStorage } from '../src/lib/storage/local'
import { post, readBalance } from '../src/lib/studio/credits'
import { photoStyle } from '../src/lib/studio/photo-style'
import { sampleDeps } from '../src/lib/studio/sample'

const base = { seed: 7, details: ['Three cameras in a triangle, top left'], notes: 'VYRA case included, 128 GB', hasFirstPhoto: false, hasHouseModel: false }

test('how a draft is photographed: a child is never shown', () => {
  const style = (subject: 'CLOTHING' | 'PRODUCT', audience?: string, notes?: string) => photoStyle({ subject, audience, notes })
  assert.equal(style('CLOTHING', 'women', 'soft pink'), 'MODEL')
  assert.equal(style('CLOTHING', 'women', 'baby pink, size 12'), 'MODEL')
  for (const [a, n] of [['girls', ''], ['boys', ''], ['women', 'girls 4-8 years'], ['unisex', "children's party dress"], ['women', 'for a baby'], ['women', 'Kids']]) assert.equal(style('CLOTHING', a, n), 'GARMENT', `${a} ${n}`)
  assert.equal(style('PRODUCT', 'girls', 'kids tablet'), 'PRODUCT')
})

test('a product: nothing about clothes or models, the camera layout is kept, facts are not made up', () => {
  const all = ([0, 1, 2] as const).map((slot) => studioPhotoPrompt({ ...base, slot, style: 'PRODUCT' }))
  assert.equal(new Set(all).size, 3)
  for (const p of all) {
    assert.doesNotMatch(p, /garment|dress|fashion|wearing|house model/i)
    assert.match(p, /Keep every camera, lens/)
    assert.match(p, /No people, no hands/)
    assert.match(p, /Three cameras in a triangle, top left/)
    assert.match(p, /Owner's note: VYRA case included, 128 GB/) // the owner's words are never changed
  }
  assert.ok(!all[0].includes('\nThe setting\n') && all[1].includes('\nThe setting\n'))
  const words = studioListingSystem('PRODUCT', 'phones and laptops in Harare.')
  assert.match(words, /^You are the copywriter for an online shop \(phones and laptops in Harare\)\./)
  assert.match(words, /Never state memory, storage/)
  assert.doesNotMatch(words, /garment|VYRA/)
})

test("children's clothes: the garment alone. Adults: the master prompt without the name of another shop", () => {
  const child = studioPhotoPrompt({ ...base, notes: null, slot: 1, style: 'GARMENT' })
  assert.match(child, /No child, no adult, no model/)
  assert.doesNotMatch(child, /cheerful|smile|pose/i)
  assert.match(studioListingSystem('GARMENT'), /shown on its own without a person/)
  const adult = studioPhotoPrompt({ ...base, slot: 0, style: 'MODEL', hasHouseModel: true })
  assert.deepEqual(adult.match(/VYRA.*/g), ['VYRA case included, 128 GB'])
  assert.match(adult, /made for a child, show the garment alone/)
  for (let seed = 0; seed < 60; seed++) assert.doesNotMatch(studioPhotoPrompt({ ...base, notes: null, seed, slot: 0, style: 'MODEL' }), /VYRA/)
  assert.match(buildPhotoPrompt({ ...base, slot: 0 }), /for VYRA, using/, 'Grace Shop keeps its own')
})

const phone = (x: number, lenses = 3, tone = '#26324a') => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="600" height="900"><rect width="600" height="900" fill="#f3f1ec"/><rect x="${x}" y="150" width="280" height="600" rx="40" fill="${tone}"/>${Array.from({ length: lenses }, (_, i) => `<circle cx="${x + 70 + (i % 2) * 80}" cy="${220 + Math.floor(i / 2) * 80}" r="30" fill="#0b0f18"/>`).join('')}</svg>`)).png().toBuffer()

test('the same picture is seen again after resizing and saving as JPEG; another view is not', async () => {
  const one = await phone(160)
  assert.equal(await sameView(one, await sharp(one).resize(300).jpeg({ quality: 60 }).toBuffer()), true)
  assert.equal(await sameView(one, await sharp(one).modulate({ brightness: 1.08 }).png().toBuffer()), true)
  assert.equal(await sameView(one, await phone(80)), false)
  assert.equal(await sameView(await phone(160, 0, '#fffefb'), await phone(20, 0, '#fffefb')), false, 'a white product on a pale wall')
  const [a, b, c] = await Promise.all([0, 1, 2].map(async (n) => (await sampleDeps.generateFashionPhoto({ references: [one], prompt: studioPhotoPrompt({ ...base, slot: n as 0 | 1 | 2, style: 'PRODUCT' }) })).png))
  assert.deepEqual([await sameView(a, b), await sameView(a, c), await sameView(b, c)], [false, false, false])
})

const business = new AsyncLocalStorage<unknown>()
const shop = <T>(work: () => Promise<T>): Promise<T> => business.run({ id: 'zp1674', brand: { name: 'Zp1674', tagline: '' } }, work)
const drafts: number[] = []
let storage: LocalImageStorage, dir = ''
const clear = async () => {
  await prisma.$executeRawUnsafe('TRUNCATE "StudioEntry" RESTART IDENTITY')
  await prisma.studioAccount.update({ where: { id: 1 }, data: { available: 0, held: 0, monthlyLimit: null } })
}
before(async () => {
  process.env.GRACE_MULTI_BUSINESS = 'true'
  ;(globalThis as Record<symbol, unknown>)[Symbol.for('vyra.business')] = business
  dir = await mkdtemp(path.join(os.tmpdir(), 'zp1674-')); storage = new LocalImageStorage(dir)
  await clear()
})
after(async () => {
  await prisma.captureDraft.deleteMany({ where: { id: { in: drafts } } })
  await clear(); await rm(dir, { recursive: true, force: true }); await prisma.$disconnect()
  delete process.env.GRACE_MULTI_BUSINESS; delete (globalThis as Record<symbol, unknown>)[Symbol.for('vyra.business')]
})

test('a phone from photo to finished: its own words, no guessed facts, and one picture made twice is refused and not charged', async () => {
  await post(prisma, 'FUND', 100, 'zp1674-pay', 'vyra')
  const shots = [await phone(160), await phone(160), await phone(60), await phone(290, 1)]
  const asked: { system?: string; prompts: string[] } = { prompts: [] }
  const deps: RunDeps = {
    storage,
    writeListing: async (o) => { asked.system = o.system; assert.equal(o.audience, null); return { listing: { publicName: 'Blue phone', description: 'A blue phone.', categoryId: null, colours: 'Blue', sizes: '6.5 inch', fabric: 'glass', care: 'wipe', altText: 'Phone', details: ['Three cameras'] }, costCents: 1, writer: 'claude' } },
    generateFashionPhoto: async (o) => { asked.prompts.push(o.prompt); return { png: shots.shift()!, costCents: 16 } },
  }
  const made = await shop(async () => createDraft(prisma, { subject: 'PRODUCT', audience: 'women', sellingPriceUsd: 200 }, { reference: [await phone(150)], own: [] }, storage))
  drafts.push(made.id)
  assert.equal(made.style, 'PRODUCT')
  const step = (): Promise<CaptureDraftDto> => shop(() => runNextStep(prisma, made.id, deps, 'tendai'))
  const listing = (await step()).listing!
  assert.deepEqual([listing.colours, listing.sizes, listing.fabric, listing.care], ['Blue', null, null, null])
  assert.match(asked.system!, /honest product listings/)
  assert.equal((await step()).status, 'GENERATING')
  const refused = await step()
  assert.deepEqual([refused.status, refused.error, refused.photos.generated[1]], ['GENERATING', null, null], 'the Studio tries again by itself (ZP-1623)')
  assert.equal((await prisma.captureDraft.findUniqueOrThrow({ where: { id: made.id } })).aiCostCents, 33, 'what it cost Vyra is still written down')
  assert.equal(refused.aiCostCents, 0, 'and not shown to the shop (ZP-1622)')
  assert.deepEqual([(await readBalance(prisma)).available, (await readBalance(prisma)).held], [20, 50])
  await step()
  assert.equal((await step()).status, 'READY')
  assert.deepEqual([(await readBalance(prisma)).available, (await readBalance(prisma)).held], [20, 0])
  assert.ok(asked.prompts.every((p) => /a product for an online shop/.test(p)))
})

test('a single shop: nothing changes, whatever is sent', async () => {
  delete process.env.GRACE_MULTI_BUSINESS
  try {
    const d = await createDraft(prisma, { subject: 'PRODUCT', audience: 'girls' }, { reference: [await phone(150)], own: [] }, storage)
    drafts.push(d.id)
    assert.deepEqual([d.style, d.audience], ['MODEL', 'girls'])
    let prompt = '', system: string | undefined = 'x'
    const same = await phone(160)
    const deps: RunDeps = {
      storage,
      writeListing: async (o) => { system = o.system; return { listing: { publicName: 'Dress', description: '', categoryId: null, colours: null, sizes: '4', fabric: 'soft', care: null, altText: '', details: [] }, costCents: 1, writer: 'claude' } },
      generateFashionPhoto: async (o) => { prompt = o.prompt; return { png: same, costCents: 16 } },
    }
    let last!: CaptureDraftDto
    for (let i = 0; i < 4; i++) last = await runNextStep(prisma, d.id, deps)
    assert.equal(last.status, 'READY')
    assert.equal(system, undefined)
    assert.equal(last.listing!.sizes, '4')
    assert.equal(prompt, buildPhotoPrompt({ slot: 2, seed: d.id, audience: 'girls', notes: null, details: [], hasFirstPhoto: true, hasHouseModel: false }))
  } finally { process.env.GRACE_MULTI_BUSINESS = 'true' }
})
