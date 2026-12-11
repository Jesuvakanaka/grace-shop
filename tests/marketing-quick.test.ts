// ZP-1131 Quick post: tag rules, price on and off, the line check, captions per channel, the one-liner writer,
// and (database) that sending makes ordinary posts waiting for approval and nothing goes out.
// The database tests only touch rows they create (products "ZPQP-*").
import { describe, test, after } from 'node:test'
import assert from 'node:assert'
import { createHash } from 'node:crypto'
import Anthropic from '@anthropic-ai/sdk'

process.env.JWT_SECRET = process.env.JWT_SECRET || 'zpqp-test-secret-0123456789abcdef0123'

import prisma from '../src/lib/db'
import { checkLine, composeCaption, priceOn, quickPrice, suggestedTag, tagOptions, type QuickPiece } from '../src/lib/marketing/quick'
import { QUICK_LINE_PROMPT_VERSION, quickLineSystem, writeQuickLines, type QuickLineInput } from '../src/lib/marketing/ai/quick-line'
import { shopIdentity } from '../src/lib/marketing/ai/shop'
import { advertCapCheck, listQuickPieces, quickAdvert, quickLines, quickMedia, quickSend } from '../src/lib/marketing/quick-db'
import { PRESET_DEFS, advertSchedule, advertTotalUsd, presetAudienceName } from '../src/lib/marketing/quick-advert'

const NOW = new Date('2026-11-28T10:00:00Z')
const days = (n: number) => new Date(NOW.getTime() - n * 86_400_000)
const piece = (o: Partial<QuickPiece> = {}): QuickPiece => ({
  published: true, publishedAt: days(6), listingType: 'IN_STOCK', currentQuantity: 5, preorderShipFrom: null, preorderShipTo: null,
  priceDisplay: 'SHOW_PRICE', sellingPriceUsd: 45, lastMarketedAt: null, ...o,
})
const allowed = (p: QuickPiece) => new Map(tagOptions(p, NOW).map((t) => [t.tag, t.allowed]))

describe('tags are only offered when true', () => {
  test('a piece published 6 days ago is New in, and New in is suggested', () => {
    const t = tagOptions(piece(), NOW)
    assert.strictEqual(t.find((x) => x.tag === 'NEW_IN')?.allowed, true)
    assert.match(t.find((x) => x.tag === 'NEW_IN')!.reason, /6 days ago/)
    assert.strictEqual(suggestedTag(t), 'NEW_IN')
  })
  test('pre-order only for a pre-order piece, with its ship dates', () => {
    const p = piece({ listingType: 'PRE_ORDER', currentQuantity: 0, preorderShipFrom: new Date('2026-12-12T00:00:00Z'), preorderShipTo: new Date('2026-12-19T00:00:00Z') })
    const t = tagOptions(p, NOW)
    assert.strictEqual(t.find((x) => x.tag === 'PRE_ORDER')?.allowed, true)
    assert.match(t.find((x) => x.tag === 'PRE_ORDER')!.reason, /12 December to 19 December/)
    assert.strictEqual(suggestedTag(t), 'PRE_ORDER')
    assert.strictEqual(allowed(piece()).get('PRE_ORDER'), false)
  })
  test('still available: live over a month and not posted for a month; never for a new piece', () => {
    assert.strictEqual(allowed(piece({ publishedAt: days(60) })).get('STILL_AVAILABLE'), true)
    assert.strictEqual(allowed(piece({ publishedAt: days(60), lastMarketedAt: days(10) })).get('STILL_AVAILABLE'), false)
    assert.strictEqual(allowed(piece({ publishedAt: days(60), lastMarketedAt: days(40) })).get('STILL_AVAILABLE'), true)
    assert.strictEqual(allowed(piece()).get('STILL_AVAILABLE'), false)
    assert.strictEqual(allowed(piece({ publishedAt: days(60) })).get('NEW_IN'), false)
  })
  test('special and coming soon need data the piece does not have yet; no tag is always allowed', () => {
    const a = allowed(piece())
    assert.strictEqual(a.get('SPECIAL'), false)
    assert.strictEqual(a.get('COMING_SOON'), false)
    assert.strictEqual(a.get('NONE'), true)
    assert.strictEqual(allowed(piece({ special: { priceUsd: 32, endsOn: new Date('2026-12-07T00:00:00Z') } })).get('SPECIAL'), true)
  })
})

describe('price on and off', () => {
  test('the price comes from the product, and not when the website hides it', () => {
    assert.deepStrictEqual(quickPrice(piece(), 'NEW_IN'), { usd: 45, reason: null })
    assert.strictEqual(quickPrice(piece({ priceDisplay: 'ASK_FOR_PRICE' }), 'NEW_IN').usd, null)
    assert.strictEqual(quickPrice(piece(), 'COMING_SOON').usd, null)
  })
  test('special always shows it, coming soon never does, the rest follow the owner', () => {
    assert.strictEqual(priceOn('SPECIAL', false), true)
    assert.strictEqual(priceOn('COMING_SOON', true), false)
    assert.strictEqual(priceOn('NEW_IN', true), true)
    assert.strictEqual(priceOn('NEW_IN', false), false)
  })
})

describe('the line check', () => {
  const ctx = { tag: 'NEW_IN' as const, quantity: 5, allowed: '' }
  test('price off: no amount may appear', () => {
    const c = checkLine('Walk in like you mean it. $45.', { ...ctx, priceUsd: null })
    assert.match(c.problems[0], /price is off/)
    assert.deepStrictEqual(checkLine('Walk in like you mean it.', { ...ctx, priceUsd: null }).problems, [])
  })
  test('price on: the right price passes, a wrong one is refused, a missing one is added by code', () => {
    assert.deepStrictEqual(checkLine('Now in, $45.', { ...ctx, priceUsd: 45 }).problems, [])
    assert.match(checkLine('Now in, $40.', { ...ctx, priceUsd: 45 }).problems[0], /price of this piece is \$45/)
    assert.strictEqual(checkLine('Walk in like you mean it', { ...ctx, priceUsd: 45 }).line, 'Walk in like you mean it. $45.')

    assert.match(checkLine('Was $39, now yours.', { ...ctx, priceUsd: 45 }).problems[0], /Remove \$39\.$/)
    assert.deepStrictEqual(checkLine('Now $1,200.', { ...ctx, priceUsd: 1200 }).problems, [])
  })
  test('no made-up hurry; "last few" only with 3 or fewer left', () => {
    assert.ok(checkLine('Hurry, they are going!', { ...ctx, priceUsd: null }).problems.length > 0)
    assert.ok(checkLine('Last few in the shop.', { ...ctx, priceUsd: null }).problems.length > 0)
    assert.deepStrictEqual(checkLine('Last few in the shop.', { ...ctx, quantity: 2, priceUsd: null }).problems, [])
  })
  test('tag words: never "forgotten", never "order now" for coming soon', () => {
    assert.ok(checkLine('Our forgotten favourite.', { ...ctx, tag: 'STILL_AVAILABLE', priceUsd: null }).problems.some((p) => /forgotten/.test(p)))
    assert.ok(checkLine('Coming soon. Order now!', { ...ctx, tag: 'COMING_SOON', priceUsd: null }).problems.some((p) => /order now/.test(p)))
  })
  test('figures must come from the facts; too long is refused', () => {
    assert.ok(checkLine('Loved by 500 women.', { ...ctx, priceUsd: null }).problems.some((p) => /500/.test(p)))
    assert.deepStrictEqual(checkLine('Ships 12 December.', { ...ctx, priceUsd: null, allowed: 'Ships 12 December to 19 December.' }).problems, [])
    assert.ok(checkLine('x'.repeat(95), { ...ctx, priceUsd: null }).problems.some((p) => /under 90/.test(p)))
  })
})

describe('captions per channel are made by code', () => {
  const parts = { line: 'Navy, always.', link: 'https://vyra.co.zw/p/navy?src=mkabc123', whatsapp: 'https://wa.me/263771234567?text=Hi' }
  test('Facebook: shop link, WhatsApp link, one hashtag', () => {
    assert.strictEqual(composeCaption('FACEBOOK_PAGE', parts), 'Navy, always.\n\nShop it: https://vyra.co.zw/p/navy?src=mkabc123\nChat to order: https://wa.me/263771234567?text=Hi\n\n#VYRA')
  })
  test('Instagram: no link in the caption, "link in our bio" instead', () => {
    const c = composeCaption('INSTAGRAM', parts)
    assert.doesNotMatch(c, /https?:/)
    assert.match(c, /link in our bio/)
  })
  test('WhatsApp Status: the line and the link only', () => {
    assert.strictEqual(composeCaption('WHATSAPP_STATUS', parts), 'Navy, always.\nhttps://vyra.co.zw/p/navy?src=mkabc123')
  })
})

describe('the one-liner writer', () => {
  test('its standing instruction is pinned (a wording change needs a new version)', () => {
    assert.strictEqual(QUICK_LINE_PROMPT_VERSION, 'mm-quick-line-v1')
    assert.strictEqual(createHash('sha256').update(quickLineSystem(shopIdentity(null)), 'utf8').digest('hex'), PINNED_SHA)
  })
  const fake = (lines: string[]) => ({ messages: { create: async () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ lines }) }], usage: { input_tokens: 10, output_tokens: 10 } }) } }) as unknown as Pick<Anthropic, 'messages'>
  const input = (priceUsd: number | null): QuickLineInput => ({
    draft: { product: { productName: 'Navy belted shirt dress', sellingPriceUsd: 45, priceDisplay: 'SHOW_PRICE' }, facts: { confirmed: [{ id: 'pf_colours', field: 'colours', value: 'Navy' }], unconfirmed: [] }, truth: null },
    tag: 'NEW_IN', priceUsd, shop: shopIdentity(null), quantity: 5, tagFacts: [], check: false,
  })
  test('price on: {price} is filled by code; an amount the model wrote is dropped', async () => {
    const r = await writeQuickLines(input(45), { client: fake(['Walk in like you mean it. Now in, {price}.', 'Navy, always. $40.', 'Belted and bold.']) })
    assert.deepStrictEqual(r.lines, ['Walk in like you mean it. Now in, $45.', 'Belted and bold. $45.'])
    assert.ok(r.dropped.some((d) => d.why === 'wrote its own price'))
  })
  test('price off: a line with {price} or any number of dollars is dropped', async () => {
    const r = await writeQuickLines(input(null), { client: fake(['Now in, {price}.', 'Only 45 dollars.', 'Navy, always.']) })
    assert.deepStrictEqual(r.lines, ['Navy, always.'])
  })
  // Two answers in turn: the writer's lines, then the hub checker's verdict.
  const fakeTwo = (lines: string[], verdict: unknown) => {
    let n = 0
    const replies = [{ lines }, verdict]
    return { messages: { create: async () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(replies[Math.min(n++, 1)]) }], usage: { input_tokens: 10, output_tokens: 10 } }) } } as unknown as Pick<Anthropic, 'messages'>
  }
  test("the hub's checker drops a line that is not TRUE or not SUPPORTED; other questions do not count", async () => {
    const verdict = { drafts: [
      { channel: 'line1', answers: [{ question: 'SUPPORTED', pass: false, fix: 'Comfort all day is not in the facts.' }] },
      { channel: 'line2', answers: [{ question: 'ACTION', pass: false, fix: 'Add a call to action.' }] },
    ] }
    const r = await writeQuickLines({ ...input(null), check: true }, { client: fakeTwo(['Comfort all day.', 'Navy, always.'], verdict) })
    assert.deepStrictEqual(r.lines, ['Navy, always.'])
    assert.ok(r.dropped.some((d) => /not in the facts/.test(d.why)))
  })
  // A model that answers the writer and the checker differently, and records every prompt it was sent.
  const scripted = (writer: string[][], check: (prompt: string) => unknown) => {
    const prompts: { kind: 'write' | 'check'; text: string }[] = []
    let w = 0
    const client = { messages: { create: async (params: unknown) => {
      const text = JSON.stringify(params)
      const isCheck = text.includes('You are checking draft posts')
      prompts.push({ kind: isCheck ? 'check' : 'write', text })
      const body = isCheck ? check(text) : { lines: writer[Math.min(w++, writer.length - 1)] }
      return { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(body) }], usage: { input_tokens: 10, output_tokens: 10 } }
    } } } as unknown as Pick<Anthropic, 'messages'>
    return { client, prompts }
  }
  const passAll = (text: string) => ({ drafts: [...text.matchAll(/--- (line\d)/g)].map((m) => ({ channel: m[1], answers: [] })) })
  test('price on: the checker sees {price}, not the filled amount, and is told code fills it; all three lines survive', async () => {
    const { client, prompts } = scripted([['Now in, {price}.', 'Belted and bold. {price}.', 'Navy, always. {price}.']], (text) => {
      // A checker that would object to any written amount.
      const drafts = [...text.matchAll(/--- (line\d)[^\n]*?---\\n([^\\]*)/g)]
      return { drafts: drafts.map((m) => ({ channel: m[1], answers: /\$\d/.test(m[2]) ? [{ question: 'TRUE', pass: false, fix: 'Replace $45 with {price}.' }] : [] })) }
    })
    const r = await writeQuickLines({ ...input(45), check: true }, { client })
    assert.deepStrictEqual(r.lines, ['Now in, $45.', 'Belted and bold. $45.', 'Navy, always. $45.'])
    const check = prompts.find((x) => x.kind === 'check')!.text
    assert.ok(check.includes('{price}') && !check.includes('$45'))
    assert.match(check, /filled in by code/)
  })
  test("the checker is given the tag's facts, so a true pre-order line is not dropped", async () => {
    const { client, prompts } = scripted([['Ships 12 December. Be first.', 'Navy, always.', 'Belted and bold.']], passAll)
    const r = await writeQuickLines({ ...input(null), tag: 'PRE_ORDER', tagFacts: ['Ships 12 December to 19 December.'], quantity: 0, check: true }, { client })
    assert.strictEqual(r.lines.length, 3)
    const check = prompts.find((x) => x.kind === 'check')!.text
    assert.match(check, /Ships 12 December to 19 December/)
    assert.match(check, /Pre-order/)
  })
  test('fewer than three good lines: it asks once more, avoiding everything already written', async () => {
    const { client, prompts } = scripted([['Navy, always.', 'Only 45 dollars.', 'Hurry, selling fast!'], ['Belted and bold.', 'Walk in like you mean it.', 'Navy, always.']], passAll)
    const r = await writeQuickLines({ ...input(null), check: true }, { client })
    assert.deepStrictEqual(r.lines, ['Navy, always.', 'Belted and bold.', 'Walk in like you mean it.'])
    const writes = prompts.filter((x) => x.kind === 'write')
    assert.strictEqual(writes.length, 2, 'one more ask, not more')
    assert.match(writes[1].text, /Already offered/)
    assert.match(writes[1].text, /Hurry, selling fast/)
  })
  test("the writer's own truth checks apply: no unknown returns policy, no made-up hurry", async () => {
    const truth = { facts: { availability: { kind: 'IN_STOCK', quantity: 5 }, wholesale: { ok: false, reason: 'The shop does not sell wholesale.' }, deliveryKnown: false, returnsKnown: false }, lines: [] } as unknown as QuickLineInput['draft']['truth']
    const r = await writeQuickLines({ ...input(null), draft: { ...input(null).draft, truth }, check: false }, { client: fake(['Free returns, always.', 'Ends soon. Navy.', 'Navy, always.']) })
    assert.deepStrictEqual(r.lines, ['Navy, always.'])
  })
})

const PINNED_SHA = 'f66ef0e5f22f7a40733c5bd55fdf2c35061a957ba5bca47f93c9fc642f404058'

describe('database: Quick post on top of the full hub', () => {
  const made: number[] = []
  const savedHosts = process.env.GRACE_STOREFRONT_HOSTS
  process.env.GRACE_STOREFRONT_HOSTS = 'vyra.example'
  let savedCap: number | null = null
  const setCap = async (cents: number) => {
    const s = await prisma.marketingSettings.upsert({ where: { shopKey: 'vyra' }, update: {}, create: { } })
    if (savedCap === null) savedCap = s.monthlySpendCapCents
    await prisma.marketingSettings.update({ where: { shopKey: 'vyra' }, data: { monthlySpendCapCents: cents } })
  }
  after(async () => {
    if (savedHosts === undefined) delete process.env.GRACE_STOREFRONT_HOSTS; else process.env.GRACE_STOREFRONT_HOSTS = savedHosts
    if (savedCap !== null) await prisma.marketingSettings.update({ where: { shopKey: 'vyra' }, data: { monthlySpendCapCents: savedCap } })
    await prisma.marketingAd.deleteMany({ where: { createdBy: 'zpqp-owner' } })
    await prisma.marketingAudience.deleteMany({ where: { createdBy: 'zpqp-owner' } })
    await prisma.marketingContent.deleteMany({ where: { productId: { in: made } } })
    await prisma.marketingAuditLog.deleteMany({ where: { actor: 'zpqp-owner' } })
    await prisma.product.deleteMany({ where: { id: { in: made } } })
    await prisma.$disconnect()
  })
  const mkProduct = async (o: Record<string, unknown> = {}) => {
    const stamp = `${Date.now()}-${Math.random().toString(16).slice(2, 8)}`
    const p = await prisma.product.create({ data: { itemNumber: `ZPQP-${stamp}`, productName: `ZPQP dress ${stamp}`, slug: `zpqp-${stamp}`, sellingPriceUsd: 45, priceDisplay: 'SHOW_PRICE', published: true, publishedAt: new Date(Date.now() - 3 * 86_400_000), currentQuantity: 4, ...o } })
    made.push(p.id)
    await prisma.productImage.create({ data: { productId: p.id, imageKey: `products/${'a'.repeat(31)}${made.length % 10}.webp`, isPrimary: true } })
    return p
  }

  test('the piece is listed with New in suggested; a sold-out one is left out', async () => {
    const p = await mkProduct()
    const gone = await mkProduct({ currentQuantity: 0 })
    const list = await listQuickPieces(prisma, { q: 'ZPQP' })
    const row = list.find((x) => x.id === p.id)
    assert.ok(row)
    assert.strictEqual(row.suggested, 'NEW_IN')
    assert.strictEqual(row.price.usd, 45)
    assert.ok(!list.some((x) => x.id === gone.id))
  })

  test('a tag that is not true is refused, and price on for a hidden price is refused', async () => {
    const p = await mkProduct()
    await assert.rejects(quickLines(prisma, { productId: p.id, tag: 'PRE_ORDER', showPrice: false }, { actor: 'zpqp-owner', write: async () => ({ lines: [], dropped: [], costCents: 0, writer: 'claude', promptVersion: 'x' }) }), /not true for this piece/)
    const hidden = await mkProduct({ priceDisplay: 'ASK_FOR_PRICE' })
    await assert.rejects(quickLines(prisma, { productId: hidden.id, tag: 'NEW_IN', showPrice: true }, { actor: 'zpqp-owner', write: async () => ({ lines: [], dropped: [], costCents: 0, writer: 'claude', promptVersion: 'x' }) }), /hides the price/)
  })

  test('the writer is told the price is off and gets the confirmed facts', async () => {
    const p = await mkProduct({ colours: 'Navy' })
    let seen: QuickLineInput | null = null
    const out = await quickLines(prisma, { productId: p.id, tag: 'NEW_IN', showPrice: false }, { actor: 'zpqp-owner', write: async (i) => { seen = i; return { lines: ['Navy, always.'], dropped: [], costCents: 1, writer: 'claude', promptVersion: QUICK_LINE_PROMPT_VERSION } } })
    assert.deepStrictEqual(out.lines, ['Navy, always.'])
    assert.strictEqual(seen!.priceUsd, null)
    assert.ok(seen!.draft.facts!.confirmed.some((f) => f.value === 'Navy'))
  })

  test('sending makes one post per channel, captions by code, all waiting for approval; nothing is published', async () => {
    const p = await mkProduct()
    const out = await quickSend(prisma, { productId: p.id, tag: 'NEW_IN', showPrice: true, line: 'Walk in like you mean it.', channels: ['FACEBOOK_PAGE', 'INSTAGRAM', 'WHATSAPP_STATUS'] }, 'zpqp-owner')
    assert.strictEqual(out.failed.length, 0)
    assert.deepStrictEqual(out.posts.map((x) => x.channelKind).sort(), ['FACEBOOK_PAGE', 'INSTAGRAM', 'WHATSAPP_STATUS'])
    for (const post of out.posts) {
      assert.strictEqual(post.status, 'PENDING_APPROVAL')
      assert.strictEqual(post.approvedAt, null)
      assert.ok(post.text.startsWith('Walk in like you mean it. $45.'))
    }
    const fb = out.posts.find((x) => x.channelKind === 'FACEBOOK_PAGE')!
    assert.ok(fb.link && fb.text.includes(`Shop it: ${fb.link}`))
    assert.doesNotMatch(out.posts.find((x) => x.channelKind === 'INSTAGRAM')!.text, /https?:/)
    const content = await prisma.marketingContent.findUnique({ where: { id: out.contentId } })
    assert.strictEqual(content?.productId, p.id)
  })

  test('a second tap of Send gives back the first posts and makes nothing new', async () => {
    const p = await mkProduct()
    const body = { productId: p.id, tag: 'NEW_IN', showPrice: false, line: 'Navy, always.', channels: ['FACEBOOK_PAGE', 'INSTAGRAM'] }
    const [a, b] = await Promise.all([quickSend(prisma, body, 'zpqp-owner'), quickSend(prisma, body, 'zpqp-owner')])
    assert.strictEqual(a.contentId, b.contentId)
    assert.deepStrictEqual([a.already, b.already].sort(), [false, true])
    assert.strictEqual(await prisma.marketingContent.count({ where: { productId: p.id } }), 1)
    assert.strictEqual(await prisma.marketingPost.count({ where: { content: { productId: p.id } } }), 2)
    const other = await quickSend(prisma, { ...body, channels: ['FACEBOOK_PAGE'] }, 'zpqp-owner')
    assert.strictEqual(other.already, false, 'a different choice is a new send')
  })

  test('the caption is saved through the ordinary edit, so it shows in the activity log', async () => {
    const p = await mkProduct()
    const out = await quickSend(prisma, { productId: p.id, tag: 'NEW_IN', showPrice: false, line: 'Navy, always.', channels: ['FACEBOOK_PAGE'] }, 'zpqp-owner')
    const edit = await prisma.marketingAuditLog.findFirst({ where: { entity: 'post', entityId: out.posts[0].id, action: 'post.edit' } })
    assert.ok(edit, 'post.edit row')
  })

  test("the owner's own line follows the truth rules: no returns policy the shop has not given", async () => {
    const p = await mkProduct()
    await assert.rejects(quickSend(prisma, { productId: p.id, tag: 'NEW_IN', showPrice: false, line: 'Free returns on every order.', channels: ['FACEBOOK_PAGE'] }, 'zpqp-owner'), /return/i)
  })

  test('sending refuses a wrong price, a number while the price is off, and a channel Quick post does not do', async () => {
    const p = await mkProduct()
    await assert.rejects(quickSend(prisma, { productId: p.id, tag: 'NEW_IN', showPrice: true, line: 'Now only $30.', channels: ['FACEBOOK_PAGE'] }, 'zpqp-owner'), /price of this piece is \$45/)
    await assert.rejects(quickSend(prisma, { productId: p.id, tag: 'NEW_IN', showPrice: false, line: 'Yours for $45.', channels: ['FACEBOOK_PAGE'] }, 'zpqp-owner'), /price is off/)
    await assert.rejects(quickSend(prisma, { productId: p.id, tag: 'NEW_IN', showPrice: false, line: 'Navy, always.', channels: ['META_ADS'] }, 'zpqp-owner'), /cannot send/)
  })

  test("the photo and clip use the same checks, only the piece's own photos, and the tag and price of the choice", async () => {
    const p = await mkProduct()
    const key = (await prisma.productImage.findFirst({ where: { productId: p.id } }))!.imageKey
    const seen: unknown[] = []
    const render = { photo: async (k: string, marks: unknown) => { seen.push([k, marks]); return Buffer.from('jpg') }, clip: async (keys: string[], line: string) => { seen.push([keys, line]); return Buffer.from('mp4') } }
    const photo = await quickMedia(prisma, { productId: p.id, tag: 'NEW_IN', showPrice: true, line: 'Navy, always.', kind: 'photo' }, 'zpqp-owner', { render })
    assert.strictEqual(photo.contentType, 'image/jpeg')
    assert.deepStrictEqual(seen[0], [key, { tag: 'NEW_IN', ribbon: 'NEW IN', stamp: '$45' }])
    const clip = await quickMedia(prisma, { productId: p.id, tag: 'NEW_IN', showPrice: true, line: 'Navy, always.', kind: 'clip', imageKeys: [key] }, 'zpqp-owner', { render })
    assert.strictEqual(clip.contentType, 'video/mp4')
    assert.deepStrictEqual(seen[1], [[key], 'Navy, always. $45.'])
    await assert.rejects(quickMedia(prisma, { productId: p.id, tag: 'NEW_IN', showPrice: false, line: 'Navy, always.', kind: 'clip', imageKeys: [`products/${'f'.repeat(32)}.webp`] }, 'zpqp-owner', { render }), /own photos/)
    await assert.rejects(quickMedia(prisma, { productId: p.id, tag: 'NEW_IN', showPrice: false, line: 'Yours for $45.', kind: 'photo' }, 'zpqp-owner', { render }), /price is off/)
  })

  test('an advert is an ordinary Meta ad draft sent for approval: paused, nothing on Meta, the name as headline', async () => {
    await setCap(100_000_000)
    const p = await mkProduct()
    const out = await quickAdvert(prisma, { productId: p.id, tag: 'NEW_IN', showPrice: true, line: 'Walk in like you mean it.', goal: 'WEBSITE', where: 'BOTH', audience: 'WOMEN_HARARE', dailyUsd: 3, days: 7 }, 'zpqp-owner', { now: NOW })
    assert.strictEqual(out.submitted, true, out.problem ?? '')
    assert.strictEqual(out.ad.status, 'PENDING_APPROVAL')
    assert.strictEqual(out.ad.objective, 'TRAFFIC')
    assert.strictEqual(out.ad.channelKind, 'META_ADS')
    assert.strictEqual(out.ad.primaryText, 'Walk in like you mean it. $45.')
    assert.strictEqual(out.ad.headline, p.productName)
    assert.strictEqual(out.ad.dailyBudgetCents, 300)
    assert.strictEqual(out.ad.endsAt!.getTime() - out.ad.startsAt.getTime(), 7 * 86_400_000)
    assert.ok(out.ad.link && out.ad.link.includes('vyra.example'))
    assert.strictEqual(out.ad.externalAdId, null)
    assert.strictEqual(out.ad.approvedAt, null)
    const audience = await prisma.marketingAudience.findUnique({ where: { id: out.ad.audienceId! } })
    assert.strictEqual(audience?.name, presetAudienceName('WOMEN_HARARE'))
    assert.deepStrictEqual(audience?.targeting, PRESET_DEFS.WOMEN_HARARE.targeting)
    const again = await quickAdvert(prisma, { productId: p.id, tag: 'NONE', showPrice: false, line: 'Navy, always.', goal: 'WHATSAPP', audience: 'WOMEN_HARARE', dailyUsd: 1, days: 3 }, 'zpqp-owner', { now: NOW })
    assert.strictEqual(again.ad.audienceId, out.ad.audienceId, 'the preset audience is reused')
    assert.strictEqual(again.ad.objective, 'CLICK_TO_WHATSAPP')
    assert.strictEqual(again.ad.link, null)
  })

  test('the advert is refused before anything is made when the cap cannot hold it, and for wrong choices', async () => {
    const p = await mkProduct()
    await setCap(1)
    const cap = await advertCapCheck(prisma, { dailyUsd: 10, days: 14 }, NOW)
    assert.strictEqual(cap.ok, false)
    assert.strictEqual(cap.wantedCents, advertTotalUsd(10, 14) * 100)
    const before = await prisma.marketingAd.count({ where: { createdBy: 'zpqp-owner' } })
    await assert.rejects(quickAdvert(prisma, { productId: p.id, tag: 'NEW_IN', showPrice: false, line: 'Navy, always.', goal: 'SEEN', audience: 'EVERYONE_HARARE', dailyUsd: 10, days: 14 }, 'zpqp-owner', { now: NOW }), /monthly cap/)
    assert.strictEqual(await prisma.marketingAd.count({ where: { createdBy: 'zpqp-owner' } }), before)
    await setCap(100_000_000)
    assert.strictEqual((await advertCapCheck(prisma, { dailyUsd: 10, days: 14 }, NOW)).ok, true)
    const base = { productId: p.id, tag: 'NEW_IN', showPrice: false, line: 'Navy, always.', goal: 'SEEN', audience: 'EVERYONE_HARARE', dailyUsd: 5, days: 7 }
    await assert.rejects(quickAdvert(prisma, { ...base, dailyUsd: 7 }, 'zpqp-owner', { now: NOW }), /dailyUsd must be one of/)
    await assert.rejects(quickAdvert(prisma, { ...base, where: 'TIKTOK' }, 'zpqp-owner', { now: NOW }), /where the advert shows/)
    await assert.rejects(quickAdvert(prisma, { ...base, line: 'Yours for $45.' }, 'zpqp-owner', { now: NOW }), /price is off/)
    await assert.rejects(quickAdvert(prisma, { ...base, imageKeys: [`products/${'f'.repeat(32)}.webp`] }, 'zpqp-owner', { now: NOW }), /own photos/)
  })

  test('Instagram only and several photos: the audience carries the placement, the ad keeps the photos in order', async () => {
    await setCap(100_000_000)
    const p = await mkProduct()
    const second = `products/${'c'.repeat(31)}${made.length % 10}.webp`
    await prisma.productImage.create({ data: { productId: p.id, imageKey: second, isPrimary: false, sortOrder: 1 } })
    const first = (await prisma.productImage.findFirst({ where: { productId: p.id, isPrimary: true } }))!.imageKey
    const out = await quickAdvert(prisma, { productId: p.id, tag: 'NEW_IN', showPrice: false, line: 'Navy, always.', goal: 'SEEN', where: 'INSTAGRAM', audience: 'HARARE_WIDE', dailyUsd: 1, days: 3, imageKeys: [second, first] }, 'zpqp-owner', { now: NOW })
    assert.strictEqual(out.submitted, true, out.problem ?? '')
    assert.deepStrictEqual(out.ad.imageKeys, [second, first])
    const audience = await prisma.marketingAudience.findUnique({ where: { id: out.ad.audienceId! } })
    assert.strictEqual(audience?.name, presetAudienceName('HARARE_WIDE', 'INSTAGRAM'))
    assert.deepStrictEqual((audience?.targeting as { platforms?: string[] }).platforms, ['INSTAGRAM'])
  })

  test('two taps of Send advert make one advert: the second gives back the first', async () => {
    await setCap(100_000_000)
    const p = await mkProduct()
    const body = { productId: p.id, tag: 'NEW_IN', showPrice: false, line: 'Navy, always.', goal: 'SEEN', where: 'BOTH', audience: 'EVERYONE_HARARE', dailyUsd: 1, days: 3 }
    const before = await prisma.marketingAd.count({ where: { createdBy: 'zpqp-owner' } })
    const [a, b] = await Promise.all([quickAdvert(prisma, body, 'zpqp-owner', { now: NOW }), quickAdvert(prisma, body, 'zpqp-owner', { now: NOW })])
    const c = await quickAdvert(prisma, body, 'zpqp-owner', { now: NOW })
    assert.strictEqual(await prisma.marketingAd.count({ where: { createdBy: 'zpqp-owner' } }), before + 1)
    assert.strictEqual(a.ad.id, b.ad.id)
    assert.strictEqual(c.ad.id, a.ad.id)
    assert.deepStrictEqual([a.already, b.already].sort(), [false, true])
    assert.strictEqual(c.already, true)
    assert.strictEqual(c.submitted, true)
    // A different choice is a new advert.
    const d = await quickAdvert(prisma, { ...body, days: 7 }, 'zpqp-owner', { now: NOW })
    assert.strictEqual(d.already, false)
    assert.notStrictEqual(d.ad.id, a.ad.id)
  })

  test('the cap check names every month the advert runs in', async () => {
    await setCap(100_000_000)
    const late = new Date('2026-11-28T10:00:00Z')
    const r = await advertCapCheck(prisma, { dailyUsd: 1, days: 14 }, late)
    assert.deepStrictEqual(r.months, ['2026-11', '2026-12'])
    assert.deepStrictEqual((await advertCapCheck(prisma, { dailyUsd: 1, days: 3 }, new Date('2026-11-10T10:00:00Z'))).months, ['2026-11'])
  })

  test('the schedule runs whole days from now', () => {
    const s = advertSchedule(NOW, 3)
    assert.strictEqual(s.startsAt.getTime(), NOW.getTime())
    assert.strictEqual(s.endsAt.getTime(), NOW.getTime() + 3 * 86_400_000)
  })
})
