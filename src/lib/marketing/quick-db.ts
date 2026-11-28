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
import { createAd, getAd, transitionAdAction, type AdDeps, type AdDto } from './ads'
import { createAudience } from './audiences'
import { budgetSummary, checkAdCap, committedSpendCents, monthDateBounds, monthsToCheck } from './budget'
import {
  ADVERT_DAYS, DAILY_USD, GOAL_DEFS, MAX_ADVERT_PHOTOS, PLACE_DEFS, PRESET_DEFS, advertSchedule, advertTotalUsd, isAdvertGoal, isAdvertPlace,
  isAudiencePreset, presetAudienceName, presetTargeting, type AdvertPlace, type AudiencePreset,
} from './quick-advert'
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

// ───────────────────────── Advert ─────────────────────────

export interface AdvertCap { month: string; months: string[]; capCents: number; committedCents: number; remainingCents: number; wantedCents: number; ok: boolean; message: string | null }

/** Would this daily amount for these days fit under the monthly spend cap? Read only. */
export async function advertCapCheck(db: Db, body: { dailyUsd: unknown; days: unknown }, now: Date = new Date()): Promise<AdvertCap> {
  const dailyUsd = oneOfNumber(body.dailyUsd, 'dailyUsd', DAILY_USD)
  const days = oneOfNumber(body.days, 'days', ADVERT_DAYS)
  const settings = await getSettings(db)
  const summary = await budgetSummary(db, settings, now)
  const proposal = { dailyBudgetCents: dailyUsd * 100, ...advertSchedule(now, days) }
  let message: string | null = null
  try {
    await checkAdCap(db, settings, proposal, now)
  } catch (error) {
    if (!(error instanceof WebsiteError)) throw error
    message = error.message
  }
  // Every month the advert runs in, and the least left in any of them (an advert late in the month runs into the next).
  const months: string[] = []
  let remainingCents = summary.remainingCents
  for (const m of monthsToCheck(proposal, now)) {
    months.push(monthDateBounds(m).label)
    remainingCents = Math.min(remainingCents, Math.max(0, summary.capCents - await committedSpendCents(db, now, { month: m })))
  }
  return { month: summary.month, months, capCents: summary.capCents, committedCents: summary.committedCents, remainingCents, wantedCents: advertTotalUsd(dailyUsd, days) * 100, ok: message === null, message }
}

function oneOfNumber<T extends readonly number[]>(v: unknown, field: string, allowed: T): T[number] {
  const n = typeof v === 'string' ? Number(v) : v
  if (typeof n !== 'number' || !(allowed as readonly number[]).includes(n)) throw new WebsiteError(400, `${field} must be one of ${allowed.join(', ')}.`, { field })
  return n as T[number]
}

/** The saved audience for a preset: found by its name, or made the first time. The owner's edits to it are kept. */
async function presetAudience(db: Db, preset: AudiencePreset, where: AdvertPlace, actor: string): Promise<number> {
  const name = presetAudienceName(preset, where)
  const found = await db.marketingAudience.findFirst({ where: { name, kind: 'AD_TARGETING' }, orderBy: { id: 'asc' }, select: { id: true } })
  if (found) return found.id
  const row = await createAudience(db, { name, description: PRESET_DEFS[preset].explain, kind: 'AD_TARGETING', targeting: presetTargeting(preset, where) }, actor)
  return row.id
}

export interface QuickAdvertOutcome {
  contentId: number; ad: AdDto; submitted: boolean; problem: string | null
  /** True when the same advert was sent a moment ago: nothing new was made (a second tap of Send). */
  already: boolean
}

/** The submit step needs no network; this stands in for fetch so nothing can go out from here by mistake. */
const noFetch = (async () => { throw new Error('Quick post never calls the platform.') }) as unknown as AdDeps['fetch']

/**
 * Make an ordinary Meta ad draft from the quick choices and send it for approval.
 * Body: { productId, tag, showPrice, line, goal, where, audience, dailyUsd, days, imageKeys? }.
 * The line is checked like a post line; the headline is the piece's name. The cap is checked first, so an advert
 * the cap cannot hold is refused before anything is made. Approval, creating it paused on Meta and Start stay in
 * the Ads tab (ads.ts), behind the go-live gate.
 */
export async function quickAdvert(db: Db, body: unknown, actor: string, opts: { host?: string | null; now?: Date } = {}): Promise<QuickAdvertOutcome> {
  const o = asObject(body)
  onlyKeys(o, ['productId', 'tag', 'showPrice', 'line', 'goal', 'where', 'audience', 'dailyUsd', 'days', 'imageKeys'])
  const now = opts.now ?? new Date()
  if (!isAdvertGoal(o.goal)) throw new WebsiteError(400, 'Choose what the advert is for.', { field: 'goal' })
  const where = o.where === undefined ? 'BOTH' : o.where
  if (!isAdvertPlace(where)) throw new WebsiteError(400, 'Choose where the advert shows.', { field: 'where' })
  if (!PLACE_DEFS[where].available) throw new WebsiteError(409, PLACE_DEFS[where].reason ?? 'Not available yet.', { field: 'where' })
  if (!isAudiencePreset(o.audience)) throw new WebsiteError(400, 'Choose who sees it.', { field: 'audience' })
  const dailyUsd = oneOfNumber(o.dailyUsd, 'dailyUsd', DAILY_USD)
  const days = oneOfNumber(o.days, 'days', ADVERT_DAYS)
  const { productId, dto, tag, priceUsd, line } = await resolveChoice(db, o, now)
  const keys = Array.isArray(o.imageKeys) ? [...new Set(o.imageKeys.filter((k): k is string => typeof k === 'string'))] : []
  if (keys.length === 0 && dto.photos[0]) keys.push(dto.photos[0].imageKey)
  if (keys.length === 0 || keys.some((k) => !dto.photos.some((p) => p.imageKey === k))) throw new WebsiteError(400, 'Choose this piece\'s own photos.', { field: 'imageKeys' })
  if (keys.length > MAX_ADVERT_PHOTOS) throw new WebsiteError(400, `An advert takes 1 to ${MAX_ADVERT_PHOTOS} photos.`, { field: 'imageKeys' })

  const schedule = advertSchedule(now, days)
  const dailyBudgetCents = dailyUsd * 100
  const label = TAG_DEFS[tag].label
  const title = `${dto.name}${tag === 'NONE' ? '' : ` · ${label}`} (Quick advert)`.slice(0, 160)
  const objective = GOAL_DEFS[o.goal].objective
  const audienceName = presetAudienceName(o.audience, where)
  const goal = o.goal
  const preset = o.audience

  return withPieceLock(db, productId, async (db) => {
  // A second tap of Send (or a retry) with the same choice gives back the advert the first one made.
  const recent = await db.marketingContent.findMany({
    where: { productId, title, brief: line, createdBy: actor, createdAt: { gte: new Date(Date.now() - SEND_REPEAT_MINUTES * 60_000) } },
    orderBy: { id: 'desc' }, take: 5, include: { ads: { include: { audience: { select: { name: true } } } } },
  })
  for (const c of recent) {
    if (JSON.stringify(c.imageKeys) !== JSON.stringify(keys)) continue
    const same = c.ads.find((a) => a.objective === objective && a.dailyBudgetCents === dailyBudgetCents && a.audience?.name === audienceName
      && a.endsAt !== null && Math.round((a.endsAt.getTime() - a.startsAt.getTime()) / 86_400_000) === days)
    if (same) {
      return { contentId: c.id, ad: (await getAd(db, same.id))!, submitted: same.status !== 'DRAFT', problem: null, already: true }
    }
  }

  await checkAdCap(db, await getSettings(db), { dailyBudgetCents, ...schedule }, now) // refused here, before anything is made

  const content = await createContent(db, { title, brief: line, productId, imageKeys: keys }, actor, { host: opts.host })
  const audienceId = await presetAudience(db, preset, where, actor)
  const ad = await createAd(db, {
    channelKind: 'META_ADS', contentId: content.id, audienceId, objective,
    headline: dto.name.slice(0, 80), primaryText: line, imageKeys: keys, dailyBudgetCents,
    startsAt: schedule.startsAt.toISOString(), endsAt: schedule.endsAt.toISOString(),
  }, actor, { host: opts.host, aiGenerated: false })
  let out = ad
  let problem: string | null = null
  try {
    out = await transitionAdAction(db, ad.id, 'submit', actor, { fetch: noFetch, now })
  } catch (error) {
    problem = error instanceof Error ? error.message : 'Could not send it for approval.'
  }
  await writeAudit(db, { actor, action: 'quick.advert', entity: 'ad', entityId: ad.id, detail: { productId, contentId: content.id, goal: GOAL_DEFS[goal].label, audience: PRESET_DEFS[preset].label, where: PLACE_DEFS[where].label, dailyUsd, days, tag, priceOn: priceUsd !== null, submitted: problem === null } })
  return { contentId: content.id, ad: out, submitted: problem === null, problem, already: false }
  })
}
