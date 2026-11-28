// VYRA Quick post (ZP-1131): the simple tab's server side. A thin layer on the full hub:
// - the pieces are the published products (same photos as the content picker), with their true tags;
// - the lines come from the one-liner writer, fed the same confirmed facts and truth as the post writer;
// - sending makes an ordinary content idea with one post per ticked channel and submits each for approval,
//   so it shows up in Approvals, Campaigns and Results like any other post. Nothing goes out from here:
//   publishing still needs the owner's approval and the go-live gate (assertCanGoLive).
import type { Prisma } from '@prisma/client'
import { WebsiteError } from '@/lib/website/http'
import { aiStatus } from '@/lib/ai/config'
import { readSiteSettings } from '@/lib/site-settings/db'
import { buildWhatsAppLink } from '@/lib/site-settings/whatsapp'
import { publicProductRef } from '@/lib/storefront/product-ref'
import { displayName } from '@/lib/storefront-model/rules'
import { imageUrlForKey } from '@/lib/storage/keys'
import { writeAudit, type Db } from './audit'
import { productTruth } from './catalogue'
import { createContent } from './content'
import { createPostsForContent, toPostDto, transitionPost, type PostDto } from './posts'
import { loadProfileInput } from './selling-profile'
import { getSettings } from './settings'
import { asObject, bool, int, onlyKeys, text } from './validate'
import { shopIdentity } from './ai/shop'
import { writeQuickLines, type QuickLineInput, type QuickLineResult } from './ai/quick-line'
import {
  LINE_MAX, QUICK_CHANNELS, TAG_DEFS, checkLine, composeCaption, isQuickChannel, isQuickTag, priceOn, quickPrice,
  shipLine, suggestedTag, tagOptions, type QuickPiece, type QuickTag, type TagOption,
} from './quick'

const PHOTO_KEY = /^products\/[a-f0-9]{32}\.webp$/

export interface QuickPieceDto {
  id: number
  name: string
  slug: string | null
  photos: { imageKey: string; url: string }[]
  tags: TagOption[]
  suggested: QuickTag
  /** The website price when it is public, else null with the reason. */
  price: { usd: number | null; reason: string | null }
  quantity: number
  preOrder: boolean
}

const PIECE_SELECT = {
  id: true, productName: true, publicName: true, slug: true, published: true, publishedAt: true, listingType: true,
  currentQuantity: true, preorderShipFrom: true, preorderShipTo: true, priceDisplay: true, sellingPriceUsd: true,
  images: { orderBy: [{ isPrimary: 'desc' }, { sortOrder: 'asc' }, { id: 'asc' }], select: { imageKey: true } },
} satisfies Prisma.ProductSelect

type PieceRow = { id: number; productName: string; publicName: string | null; slug: string | null; published: boolean; publishedAt: Date | null; listingType: string; currentQuantity: number; preorderShipFrom: Date | null; preorderShipTo: Date | null; priceDisplay: string; sellingPriceUsd: number; images: { imageKey: string }[] }

const pieceOf = (p: PieceRow, lastMarketedAt: Date | null): QuickPiece => ({ ...p, lastMarketedAt, special: null, comingSoon: false })

function toDto(p: PieceRow, lastMarketedAt: Date | null, now: Date): QuickPieceDto {
  const piece = pieceOf(p, lastMarketedAt)
  const tags = tagOptions(piece, now)
  const price = quickPrice(piece, 'NONE')
  return {
    id: p.id,
    name: displayName(p),
    slug: p.slug,
    photos: p.images.filter((i) => PHOTO_KEY.test(i.imageKey)).map((i) => ({ imageKey: i.imageKey, url: imageUrlForKey(i.imageKey) })),
    tags,
    suggested: suggestedTag(tags),
    price: { usd: price.usd, reason: price.reason },
    quantity: p.currentQuantity,
    preOrder: p.listingType === 'PRE_ORDER',
  }
}

async function lastMarketed(db: Db, ids: number[]): Promise<Map<number, Date>> {
  if (ids.length === 0) return new Map()
  const rows = await db.marketingContent.groupBy({ by: ['productId'], where: { productId: { in: ids } }, _max: { createdAt: true } })
  return new Map(rows.flatMap((r) => (r.productId && r._max.createdAt ? [[r.productId, r._max.createdAt] as const] : [])))
}

/**
 * The pieces Quick post can use: published, with at least one photo, and marketable now (in stock or on pre-order).
 * Newest first. Sold-out pieces are left out, as everywhere in the hub.
 */
export async function listQuickPieces(db: Db, opts: { q?: string | null; now?: Date; limit?: number } = {}): Promise<QuickPieceDto[]> {
  const now = opts.now ?? new Date()
  const term = (opts.q ?? '').trim().slice(0, 80)
  const rows = await db.product.findMany({
    where: {
      published: true,
      OR: [{ listingType: 'PRE_ORDER' }, { currentQuantity: { gt: 0 } }],
      ...(term ? { AND: [{ OR: [{ productName: { contains: term, mode: 'insensitive' as const } }, { publicName: { contains: term, mode: 'insensitive' as const } }] }] } : {}),
    },
    select: PIECE_SELECT,
    orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
    take: Math.min(Math.max(opts.limit ?? 60, 1), 120),
  })
  const last = await lastMarketed(db, rows.map((r) => r.id))
  return rows.map((r) => toDto(r, last.get(r.id) ?? null, now)).filter((p) => p.photos.length > 0)
}

async function loadPiece(db: Db, productId: number, now: Date) {
  const p = await db.product.findUnique({ where: { id: productId }, select: PIECE_SELECT })
  if (!p) throw new WebsiteError(404, 'That piece no longer exists.')
  const truth = await productTruth(db, productId)
  if (truth?.blockReason) throw new WebsiteError(409, truth.blockReason, { blocked: 'product' })
  const last = (await lastMarketed(db, [productId])).get(productId) ?? null
  const piece = pieceOf(p, last)
  return { row: p, piece, truth, dto: toDto(p, last, now) }
}

function chosenTag(dto: QuickPieceDto, tag: unknown): QuickTag {
  if (!isQuickTag(tag)) throw new WebsiteError(400, 'Choose a tag.', { field: 'tag' })
  const opt = dto.tags.find((t) => t.tag === tag)
  if (!opt?.allowed) throw new WebsiteError(409, `${TAG_DEFS[tag].label} is not true for this piece: ${opt?.reason ?? ''}`.trim(), { field: 'tag' })
  return tag
}

/** The price the post uses for this choice, or null. Price on for a piece whose price is hidden is refused. */
function chosenPrice(piece: QuickPiece, tag: QuickTag, wanted: boolean): number | null {
  if (!priceOn(tag, wanted)) return null
  const p = quickPrice(piece, tag)
  if (p.usd === null) throw new WebsiteError(409, p.reason, { field: 'showPrice' })
  return p.usd
}

function tagFacts(piece: QuickPiece, tag: QuickTag): string[] {
  if (tag === 'PRE_ORDER') { const s = shipLine(piece); return s ? [s] : ['The ship date is not known yet: never give one.'] }
  if (tag === 'SPECIAL' && piece.special) return [`The special ends ${piece.special.endsOn.toISOString().slice(0, 10)}.`]
  return []
}

export interface QuickLinesOutcome extends Omit<QuickLineResult, 'dropped'> {
  dropped: number
}

/**
 * Three AI lines for a piece, tag and price choice. 400/409 for a tag or price that is not true, 503 without an AI key.
 * `write` is injectable for tests. Writes an audit row with the cost and the prompt version.
 */
export async function quickLines(
  db: Db,
  body: unknown,
  opts: { actor: string; now?: Date; write?: (i: QuickLineInput) => Promise<QuickLineResult> },
): Promise<QuickLinesOutcome> {
  const o = asObject(body)
  onlyKeys(o, ['productId', 'tag', 'showPrice', 'avoid'])
  const productId = int(o.productId, 'productId', 1, 2_147_483_647)
  const now = opts.now ?? new Date()
  const { piece, row, truth, dto } = await loadPiece(db, productId, now)
  const tag = chosenTag(dto, o.tag)
  const priceUsd = chosenPrice(piece, tag, 'showPrice' in o ? bool(o.showPrice, 'showPrice') : false)
  const avoid = Array.isArray(o.avoid) ? o.avoid.filter((a): a is string => typeof a === 'string').slice(0, 12).map((a) => a.slice(0, 200)) : []
  if (!opts.write && !aiStatus().text) throw new WebsiteError(503, 'AI writing is not set up yet: no AI key is configured. Type your own line instead.')
  const settings = await getSettings(db)
  const parts = await loadProfileInput(db, productId)
  const input: QuickLineInput = {
    draft: {
      product: { ...row, wholesaleText: null },
      facts: { confirmed: parts.facts.map((f) => ({ id: f.id, field: f.field, value: f.value })), unconfirmed: parts.observations.map((x) => ({ field: x.field, value: x.suggestedValue })) },
      truth: truth ? { facts: truth.facts, lines: truth.lines } : null,
    },
    tag, priceUsd, shop: shopIdentity(settings), brandVoice: settings.brandVoice,
    quantity: piece.listingType === 'PRE_ORDER' ? 0 : piece.currentQuantity, tagFacts: tagFacts(piece, tag), avoid,
  }
  const r = await (opts.write ?? ((i) => writeQuickLines(i)))(input)
  await writeAudit(db, { actor: opts.actor, action: 'quick.lines', entity: 'product', entityId: productId, detail: { tag, priceOn: priceUsd !== null, lines: r.lines.length, dropped: r.dropped.length, costCents: r.costCents, writer: r.writer, promptVersion: r.promptVersion } })
  return { ...r, dropped: r.dropped.length }
}

export interface QuickSendOutcome {
  contentId: number
  posts: PostDto[]
  /** Channels that could not be submitted, with the plain reason (the post stays as a draft). */
  failed: { channel: string; reason: string }[]
}

/**
 * Send a quick post for approval: one content idea, one post per ticked channel with the caption composed by code,
 * each submitted for approval. Body: { productId, tag, showPrice, line, channels, imageKey? }.
 */
export async function quickSend(db: Db, body: unknown, actor: string, opts: { host?: string | null; now?: Date } = {}): Promise<QuickSendOutcome> {
  const o = asObject(body)
  onlyKeys(o, ['productId', 'tag', 'showPrice', 'line', 'channels', 'imageKey'])
  const productId = int(o.productId, 'productId', 1, 2_147_483_647)
  const now = opts.now ?? new Date()
  const { piece, row, dto } = await loadPiece(db, productId, now)
  const tag = chosenTag(dto, o.tag)
  const priceUsd = chosenPrice(piece, tag, 'showPrice' in o ? bool(o.showPrice, 'showPrice') : false)
  const raw = text(o.line, 'line', LINE_MAX + 40, { required: true }) ?? ''
  const check = checkLine(raw, { tag, priceUsd, quantity: piece.listingType === 'PRE_ORDER' ? 0 : piece.currentQuantity, allowed: tagFacts(piece, tag).join('\n') + '\n' + (await confirmedText(db, productId)) })
  if (check.problems.length > 0) throw new WebsiteError(400, check.problems[0], { field: 'line' })
  if (!Array.isArray(o.channels) || o.channels.length === 0) throw new WebsiteError(400, 'Tick at least one channel.', { field: 'channels' })
  const channels = [...new Set(o.channels)]
  for (const c of channels) if (!isQuickChannel(c)) throw new WebsiteError(400, `Quick post cannot send to "${String(c)}". Use the full hub for that channel.`, { field: 'channels' })
  const imageKey = o.imageKey === undefined || o.imageKey === null ? dto.photos[0]?.imageKey : String(o.imageKey)
  if (!imageKey || !dto.photos.some((p) => p.imageKey === imageKey)) throw new WebsiteError(400, 'Choose one of this piece\'s photos.', { field: 'imageKey' })

  const label = TAG_DEFS[tag].label
  const content = await createContent(db, { title: `${dto.name}${tag === 'NONE' ? '' : ` · ${label}`} (Quick post)`.slice(0, 160), brief: check.line, productId, imageKeys: [imageKey] }, actor, { host: opts.host })
  const site = await readSiteSettings(db)
  const posts: PostDto[] = []
  const failed: { channel: string; reason: string }[] = []
  for (const kind of QUICK_CHANNELS.filter((k) => channels.includes(k))) {
    const [post] = await createPostsForContent(db, content.id, [kind], actor, { host: opts.host, text: check.line })
    const whatsapp = buildWhatsAppLink({ contacts: site }, { product: dto.name, url: post.link, ref: publicProductRef(row.id) })
    const caption = composeCaption(kind, { line: check.line, link: post.link, whatsapp })
    await db.marketingPost.update({ where: { id: post.id }, data: { text: caption } })
    try {
      posts.push(await transitionPost(db, post.id, 'submit', actor, { now }))
    } catch (error) {
      failed.push({ channel: kind, reason: error instanceof Error ? error.message : 'Could not send it for approval.' })
      posts.push(toPostDto((await db.marketingPost.findUnique({ where: { id: post.id } }))!))
    }
  }
  await writeAudit(db, { actor, action: 'quick.send', entity: 'content', entityId: content.id, detail: { productId, tag, priceOn: priceUsd !== null, channels, failed: failed.length } })
  return { contentId: content.id, posts, failed }
}

async function confirmedText(db: Db, productId: number): Promise<string> {
  const parts = await loadProfileInput(db, productId)
  return parts.facts.map((f) => f.value).join('\n')
}
