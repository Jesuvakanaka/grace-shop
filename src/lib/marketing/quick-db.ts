// VYRA Quick post (ZP-1131): the simple tab's server side. A thin layer on the full hub:
// - the pieces are the published products (same photos as the content picker), with their true tags;
// - the lines come from the one-liner writer, fed the same confirmed facts and truth as the post writer;
// - sending makes an ordinary content idea with one post per ticked channel and submits each for approval,
//   so it shows up in Approvals, Campaigns and Results like any other post. Nothing goes out from here:
//   publishing still needs the owner's approval and the go-live gate (assertCanGoLive).
import type { Prisma, PrismaClient } from '@prisma/client'
import { hostRoutingConfigFromEnv } from '@/lib/host-routing'
import { productAbsoluteUrl } from '@/lib/storefront/product-route'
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
import { createPostsForContent, toPostDto, transitionPost, updatePost, type PostDto } from './posts'
import { softProblems } from './ai/writer'
import { loadProfileInput } from './selling-profile'
import { getSettings } from './settings'
import { asObject, bool, int, oneOf, onlyKeys, text } from './validate'
import { MAX_CLIP_PHOTOS, slideshowClip, taggedPhoto } from './quick-media'
import { shopIdentity } from './ai/shop'
import { writeQuickLines, type QuickLineInput, type QuickLineResult } from './ai/quick-line'
import {
  LINE_MAX, QUICK_CHANNELS, TAG_DEFS, checkLine, composeCaption, isQuickChannel, isQuickTag, photoMarks, priceOn, quickPrice,
  shipLine, suggestedTag, tagOptions, type QuickPiece, type QuickTag, type TagOption,
} from './quick'

const PHOTO_KEY = /^products\/[a-f0-9]{32}\.webp$/

export interface QuickPieceDto {
  id: number
  name: string
  slug: string | null
  /** The piece's page on the website (for the preview), or null when the site address is not set. */
  link: string | null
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
    link: p.slug ? productAbsoluteUrl({ slug: p.slug, storefrontHosts: hostRoutingConfigFromEnv().storefrontHosts, host: null }) : null,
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
  /** True when the same choice was sent a moment ago: nothing new was made (a second tap of Send). */
  already: boolean
}

/** Minutes within which the same piece, line and channels count as one send (a double tap or a retry). */
export const SEND_REPEAT_MINUTES = 10
const QUICK_LOCK = 1_131

/** One send per piece at a time, so two taps of Send cannot both make posts. */
async function withPieceLock<T>(db: Db, productId: number, fn: (tx: Db) => Promise<T>): Promise<T> {
  if ('$transaction' in db) {
    return (db as PrismaClient).$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${QUICK_LOCK}::int, ${productId}::int)`
      return fn(tx)
    }, { timeout: 30_000 })
  }
  return fn(db)
}

/** The checked choice: a true tag, the product's price or none, and a line that passes every check. */
async function resolveChoice(db: Db, o: Record<string, unknown>, now: Date) {
  const productId = int(o.productId, 'productId', 1, 2_147_483_647)
  const { piece, row, dto, truth } = await loadPiece(db, productId, now)
  const tag = chosenTag(dto, o.tag)
  const priceUsd = chosenPrice(piece, tag, 'showPrice' in o ? bool(o.showPrice, 'showPrice') : false)
  const raw = text(o.line, 'line', LINE_MAX + 40, { required: true }) ?? ''
  const confirmed = await confirmedText(db, productId)
  const check = checkLine(raw, { tag, priceUsd, quantity: piece.listingType === 'PRE_ORDER' ? 0 : piece.currentQuantity, allowed: tagFacts(piece, tag).join('\n') + '\n' + confirmed })
  if (check.problems.length > 0) throw new WebsiteError(400, check.problems[0], { field: 'line' })
  // The post writer's truth rules apply to the owner's own words too: no unknown policy, pre-order stock or wholesale.
  // (Hurry words and figures were already checked above, with the "last few" exception.)
  if (truth) {
    const soft = softProblems({ text: check.line, headline: null, description: null, subject: null }, { urgency: 'checked above', allowed: `${check.line}\n${confirmed}`, names: [], truth: truth.facts, truthAllowed: confirmed })
    if (soft.truth.length > 0) throw new WebsiteError(400, soft.truth[0], { field: 'line' })
  }
  return { productId, piece, row, dto, tag, priceUsd, line: check.line }
}

export async function quickSend(db: Db, body: unknown, actor: string, opts: { host?: string | null; now?: Date } = {}): Promise<QuickSendOutcome> {
  const o = asObject(body)
  onlyKeys(o, ['productId', 'tag', 'showPrice', 'line', 'channels', 'imageKey'])
  const now = opts.now ?? new Date()
  const { productId, row, dto, tag, priceUsd, line } = await resolveChoice(db, o, now)
  if (!Array.isArray(o.channels) || o.channels.length === 0) throw new WebsiteError(400, 'Tick at least one channel.', { field: 'channels' })
  const channels = [...new Set(o.channels)]
  for (const c of channels) if (!isQuickChannel(c)) throw new WebsiteError(400, `Quick post cannot send to "${String(c)}". Use the full hub for that channel.`, { field: 'channels' })
  const imageKey = o.imageKey === undefined || o.imageKey === null ? dto.photos[0]?.imageKey : String(o.imageKey)
  if (!imageKey || !dto.photos.some((p) => p.imageKey === imageKey)) throw new WebsiteError(400, 'Choose one of this piece\'s photos.', { field: 'imageKey' })
  const kinds = QUICK_CHANNELS.filter((k) => channels.includes(k))
  const label = TAG_DEFS[tag].label
  const title = `${dto.name}${tag === 'NONE' ? '' : ` · ${label}`} (Quick post)`.slice(0, 160)

  return withPieceLock(db, productId, async (tx) => {
    // A second tap of Send (or a retry) with the same choice gives back what the first one made.
    const recent = await tx.marketingContent.findMany({
      where: { productId, title, brief: line, createdBy: actor, createdAt: { gte: new Date(Date.now() - SEND_REPEAT_MINUTES * 60_000) } },
      orderBy: { id: 'desc' }, take: 5, include: { posts: true },
    })
    const same = recent.find((c) => JSON.stringify(c.imageKeys) === JSON.stringify([imageKey]) && c.posts.map((p) => p.channelKind).sort().join() === [...kinds].sort().join())
    if (same) return { contentId: same.id, posts: same.posts.map(toPostDto), failed: [], already: true }

    const content = await createContent(tx, { title, brief: line, productId, imageKeys: [imageKey] }, actor, { host: opts.host })
    const site = await readSiteSettings(tx)
    const posts: PostDto[] = []
    const failed: { channel: string; reason: string }[] = []
    for (const kind of kinds) {
      const [post] = await createPostsForContent(tx, content.id, [kind], actor, { host: opts.host, text: line })
      const whatsapp = buildWhatsAppLink({ contacts: site }, { product: dto.name, url: post.link, ref: publicProductRef(row.id) })
      const caption = composeCaption(kind, { line, link: post.link, whatsapp })
      try {
        // The caption goes through the ordinary edit, with its checks and its activity row.
        await updatePost(tx, post.id, { text: caption }, actor)
        posts.push(await transitionPost(tx, post.id, 'submit', actor, { now }))
      } catch (error) {
        failed.push({ channel: kind, reason: error instanceof Error ? error.message : 'Could not send it for approval.' })
        posts.push(toPostDto((await tx.marketingPost.findUnique({ where: { id: post.id } }))!))
      }
    }
    await writeAudit(tx, { actor, action: 'quick.send', entity: 'content', entityId: content.id, detail: { productId, tag, priceOn: priceUsd !== null, channels: kinds, leftAsDrafts: failed.length } })
    return { contentId: content.id, posts, failed, already: false }
  })
}

async function confirmedText(db: Db, productId: number): Promise<string> {
  const parts = await loadProfileInput(db, productId)
  return parts.facts.map((f) => f.value).join('\n')
}

export type QuickMediaKind = 'photo' | 'clip'
export interface QuickMedia { bytes: Buffer; contentType: string; fileName: string }

/**
 * The tagged photo (JPEG) or the slideshow clip (MP4) for this choice, made now and handed back, not stored.
 * Body: { productId, tag, showPrice, line, kind: 'photo' | 'clip', imageKeys }. The photos must be the piece's own.
 */
export async function quickMedia(
  db: Db,
  body: unknown,
  actor: string,
  opts: { now?: Date; render?: { photo: typeof taggedPhoto; clip: typeof slideshowClip } } = {},
): Promise<QuickMedia> {
  const o = asObject(body)
  onlyKeys(o, ['productId', 'tag', 'showPrice', 'line', 'kind', 'imageKeys'])
  const kind = oneOf(o.kind, 'kind', ['photo', 'clip'] as const)
  const { productId, dto, tag, priceUsd, line } = await resolveChoice(db, o, opts.now ?? new Date())
  const keys = Array.isArray(o.imageKeys) ? [...new Set(o.imageKeys.filter((k): k is string => typeof k === 'string'))] : []
  if (keys.length === 0) keys.push(...dto.photos.slice(0, kind === 'clip' ? 3 : 1).map((p) => p.imageKey))
  if (keys.some((k) => !dto.photos.some((p) => p.imageKey === k))) throw new WebsiteError(400, 'Choose this piece\'s own photos.', { field: 'imageKeys' })
  if (kind === 'clip' && keys.length > MAX_CLIP_PHOTOS) throw new WebsiteError(400, `A clip takes 1 to ${MAX_CLIP_PHOTOS} photos.`, { field: 'imageKeys' })
  const render = opts.render ?? { photo: taggedPhoto, clip: slideshowClip }
  const slug = (dto.slug ?? `piece-${productId}`).replace(/[^a-z0-9-]/gi, '').slice(0, 60) || 'vyra'
  const started = Date.now()
  const out: QuickMedia = kind === 'photo'
    ? { bytes: await render.photo(keys[0], { tag, ...photoMarks(tag, priceUsd) }), contentType: 'image/jpeg', fileName: `vyra-${slug}.jpg` }
    : { bytes: await render.clip(keys, line), contentType: 'video/mp4', fileName: `vyra-${slug}-clip.mp4` }
  await writeAudit(db, { actor, action: kind === 'photo' ? 'quick.photo' : 'quick.clip', entity: 'product', entityId: productId, detail: { tag, priceOn: priceUsd !== null, photos: kind === 'clip' ? keys.length : 1, bytes: out.bytes.length, ms: Date.now() - started } })
  return out
}

