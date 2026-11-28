// VYRA Quick post (ZP-1131): the simple marketing tab's rules. Pure; safe on the client and the server.
// One piece, one tag, price on or off, one line, a few channels. Everything here is worked out from what the
// product already records, so a tag is only offered when it is true and the price always comes from the product.
// The words under the line (shop link, "link in bio", WhatsApp) are added by code per channel, never by the AI.
import { isNewArrival, publicPriceUsd, type PriceDisplayValue } from '@/lib/storefront-model/rules'
import { MONEY, NUMBER, URGENCY } from './ai/patterns'

export const QUICK_TAGS = ['NEW_IN', 'SPECIAL', 'COMING_SOON', 'PRE_ORDER', 'STILL_AVAILABLE', 'NONE'] as const
export type QuickTag = (typeof QUICK_TAGS)[number]
export const isQuickTag = (v: unknown): v is QuickTag => typeof v === 'string' && (QUICK_TAGS as readonly string[]).includes(v)

/** How a tag treats the price: may be on or off, must be on, or must be off. */
export type PriceRule = 'optional' | 'always' | 'never'

export interface TagDef {
  tag: QuickTag
  label: string
  /** The words on the photo's corner ribbon; null for no ribbon. */
  ribbon: string | null
  price: PriceRule
  /** What the line may say, for the writer. */
  steer: string
  /** Words the line must never use with this tag (checked by code). */
  banned: readonly string[]
}

export const TAG_DEFS: Readonly<Record<QuickTag, TagDef>> = {
  NEW_IN: { tag: 'NEW_IN', label: 'New in', ribbon: 'NEW IN', price: 'optional', steer: 'The piece is new in the shop. The line may say "new" or "just in".', banned: [] },
  SPECIAL: { tag: 'SPECIAL', label: 'Special', ribbon: 'SPECIAL', price: 'always', steer: 'The piece is on a special price until the end date given. Say the special and its end date; never an old price.', banned: ['was $', 'save $', 'off'] },
  COMING_SOON: { tag: 'COMING_SOON', label: 'Coming soon', ribbon: 'COMING SOON', price: 'never', steer: 'The piece is not on sale yet. The line says it is coming soon. Never ask the reader to order or buy now.', banned: ['order now', 'buy now', 'shop now', 'in stock', 'available now'] },
  PRE_ORDER: { tag: 'PRE_ORDER', label: 'Pre-order', ribbon: 'PRE-ORDER', price: 'optional', steer: 'The piece is on pre-order. The line may invite the reader to pre-order and may give the ship dates exactly as given. Never say it is in stock or ready to ship.', banned: ['in stock', 'ready to ship', 'ships today', 'available now'] },
  STILL_AVAILABLE: { tag: 'STILL_AVAILABLE', label: 'Still available', ribbon: null, price: 'optional', steer: 'The piece has been in the shop a while and is still available. The line may say "still here" or "still available".', banned: ['forgotten', 'forgot', 'leftover', 'left over', 'old stock', 'clearance'] },
  NONE: { tag: 'NONE', label: 'No tag', ribbon: null, price: 'optional', steer: 'No tag: just a short line about the piece.', banned: [] },
}

/** A piece counts as "Still available" once it has been live this long and has not been posted for this long. */
export const STILL_AVAILABLE_LIVE_DAYS = 30
export const STILL_AVAILABLE_QUIET_DAYS = 30
/** "Last few" style words are only allowed at or under this stock level. */
export const LAST_FEW_MAX = 3
/** The AI is asked for lines of about this length; a line the owner types may be a little longer. */
export const LINE_TARGET = 70
export const LINE_MAX = 90
const DAY = 86_400_000

export interface QuickPiece {
  published: boolean
  publishedAt: Date | null
  listingType: string
  currentQuantity: number
  preorderShipFrom: Date | null
  preorderShipTo: Date | null
  priceDisplay: PriceDisplayValue | string
  sellingPriceUsd: number
  /** The last time a marketing idea was made for this piece, or null. */
  lastMarketedAt: Date | null
  /** A special price and end date set on the piece (not stored yet: always null for now). */
  special?: { priceUsd: number; endsOn: Date } | null
  /** Set when the piece is announced but not on sale yet (not stored yet: always false for now). */
  comingSoon?: boolean
}

export interface TagOption {
  tag: QuickTag
  label: string
  ribbon: string | null
  price: PriceRule
  allowed: boolean
  /** Why it is offered ("published 6 days ago") or why not. */
  reason: string
}

const daysAgo = (d: Date, now: Date) => Math.max(0, Math.floor((now.getTime() - d.getTime()) / DAY))
const ago = (n: number) => (n === 0 ? 'today' : n === 1 ? 'yesterday' : `${n} days ago`)

/** Every tag with whether it is true for this piece right now, and why. */
export function tagOptions(p: QuickPiece, now: Date = new Date()): TagOption[] {
  const pre = p.listingType === 'PRE_ORDER'
  const age = p.publishedAt ? daysAgo(p.publishedAt, now) : null
  const quiet = p.lastMarketedAt ? daysAgo(p.lastMarketedAt, now) : null
  const special = p.special && p.special.endsOn.getTime() >= now.getTime() - DAY ? p.special : null
  const out: Record<QuickTag, [boolean, string]> = {
    NEW_IN: isNewArrival(p, now)
      ? [true, `Published ${ago(age ?? 0)}.`]
      : [false, age === null ? 'Not published yet.' : `Published ${ago(age)}, so it is no longer new.`],
    SPECIAL: special
      ? [true, `Special price until ${calendar(special.endsOn)}.`]
      : [false, 'Only when a special price and end date are set on the piece.'],
    COMING_SOON: p.comingSoon
      ? [true, 'Not on sale yet.']
      : [false, 'Only for a piece that is not on sale yet. This one is on sale.'],
    PRE_ORDER: pre ? [true, shipLine(p) ?? 'On pre-order.'] : [false, 'Only for a piece set up as a pre-order.'],
    STILL_AVAILABLE: !pre && p.currentQuantity > 0 && age !== null && age > STILL_AVAILABLE_LIVE_DAYS && (quiet === null || quiet > STILL_AVAILABLE_QUIET_DAYS)
      ? [true, quiet === null ? `Live for ${age} days and never posted.` : `Live for ${age} days, last posted ${ago(quiet)}.`]
      : [false, age === null || age <= STILL_AVAILABLE_LIVE_DAYS ? 'Only once a piece has been live for a month.' : `Posted ${ago(quiet ?? 0)}: only after a month without a post.`],
    NONE: [true, 'Just the line.'],
  }
  return QUICK_TAGS.map((tag) => {
    const d = TAG_DEFS[tag]
    return { tag, label: d.label, ribbon: d.ribbon, price: d.price, allowed: out[tag][0], reason: out[tag][1] }
  })
}

/** The tag to start on: the first true one in a sensible order, else no tag. */
export function suggestedTag(options: readonly TagOption[]): QuickTag {
  for (const t of ['SPECIAL', 'PRE_ORDER', 'COMING_SOON', 'NEW_IN', 'STILL_AVAILABLE'] as const) {
    if (options.find((o) => o.tag === t)?.allowed) return t
  }
  return 'NONE'
}

/** The price a post may show for this piece and tag, in dollars, or null with the reason. */
export function quickPrice(p: QuickPiece, tag: QuickTag): { usd: number; reason: null } | { usd: null; reason: string } {
  if (TAG_DEFS[tag].price === 'never') return { usd: null, reason: `${TAG_DEFS[tag].label} never shows a price.` }
  if (tag === 'SPECIAL' && p.special) return { usd: p.special.priceUsd, reason: null }
  const usd = publicPriceUsd({ priceDisplay: p.priceDisplay as PriceDisplayValue, sellingPriceUsd: p.sellingPriceUsd })
  return usd === null ? { usd: null, reason: 'The website hides the price of this piece ("Ask for price"), so posts cannot show it.' } : { usd, reason: null }
}

/** Whether the price ends up on: the tag's rule wins over the owner's choice. */
export function priceOn(tag: QuickTag, wanted: boolean): boolean {
  const rule = TAG_DEFS[tag].price
  return rule === 'always' ? true : rule === 'never' ? false : wanted
}

export const money = (usd: number): string => (Number.isInteger(usd) ? `$${usd}` : `$${usd.toFixed(2)}`)

/** Calendar dates are stored at UTC midnight: print them without shifting the day. */
export const calendar = (d: Date) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(d)

export function shipLine(p: Pick<QuickPiece, 'preorderShipFrom' | 'preorderShipTo'>): string | null {
  if (p.preorderShipFrom && p.preorderShipTo) return `Ships ${calendar(p.preorderShipFrom)} to ${calendar(p.preorderShipTo)}.`
  if (p.preorderShipFrom) return `Ships from ${calendar(p.preorderShipFrom)}.`
  return null
}

// ─── The line ─────────────────────────────────────────────────────────────────

/** The one hurry the line may use, and only when 3 or fewer are left (the rest of URGENCY never). */
const LAST_FEW = /\b(last few|only (?:a few|\w+) left|(?:almost|nearly) gone|selling fast|going fast|limited stock)\b/i

export interface LineContext {
  tag: QuickTag
  /** The price the line must use when the price is on, or null when it is off. */
  priceUsd: number | null
  /** Stock on hand (pre-orders count as 0). */
  quantity: number
  /** Text the line may take figures from: ship dates, special end date, confirmed facts. */
  allowed: string
}

export interface LineCheck {
  /** The line as it will be posted: trimmed, with the price added when it is on and missing. */
  line: string
  /** Things that stop the line going out. */
  problems: string[]
  /** Small ticks for the screen ("Price matches the product"). */
  ticks: { ok: boolean; text: string }[]
}

/**
 * Check a line (the AI's or the owner's own) against the truth rules, and put the price in when it is on.
 * - Price off: no money amount may appear at all.
 * - Price on: any amount must be the product's own price; when none is written, code adds it at the end.
 * - No hurry words unless stock really is LAST_FEW_MAX or fewer; no figures the facts do not give.
 * - No words the tag bans ("forgotten", "order now" for Coming soon, and so on).
 */
export function checkLine(raw: string, ctx: LineContext): LineCheck {
  const problems: string[] = []
  const ticks: { ok: boolean; text: string }[] = []
  let line = raw.replace(/\s+/g, ' ').trim()
  if (!line) return { line, problems: ['Write a line first.'], ticks }
  if (line.includes('{') || line.includes('}')) problems.push('Remove the curly brackets.')
  const amounts = line.match(MONEY) ?? []
  const price = ctx.priceUsd === null ? null : money(ctx.priceUsd)
  if (price === null) {
    if (amounts.length > 0) problems.push(`The price is off, so the line cannot mention ${amounts.length === 1 ? 'an amount' : 'amounts'} (${amounts.join(', ')}).`)
    else ticks.push({ ok: true, text: 'No price, as chosen.' })
  } else {
    const norm = (x: string) => x.replace(/[\s,]/g, '').toLowerCase()
    const wrong = amounts.filter((a) => norm(a) !== norm(price) && norm(a) !== norm(`${price}.00`))
    if (wrong.length > 0) problems.push(`The price of this piece is ${price}. Remove ${wrong.join(', ')}.`)
    else {
      if (amounts.length === 0) line = `${line.replace(/[\s,;:]+$/, '')}${/[.!?]$/.test(line) ? '' : '.'} ${price}.`
      ticks.push({ ok: true, text: `Price matches the product (${price}).` })
    }
  }
  const lower = line.toLowerCase()
  const urgent = line.match(URGENCY) ?? line.match(LAST_FEW)
  if (urgent && !(LAST_FEW.test(urgent[0]) && ctx.quantity > 0 && ctx.quantity <= LAST_FEW_MAX)) {
    problems.push(LAST_FEW.test(urgent[0]) ? `"${urgent[0]}" is only allowed when ${LAST_FEW_MAX} or fewer are left.` : `Remove "${urgent[0]}": there is no true reason to hurry.`)
  }
  for (const b of TAG_DEFS[ctx.tag].banned) {
    if (new RegExp(`(^|[^a-z])${b.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z]|$)`).test(lower)) problems.push(`"${b}" does not fit the ${TAG_DEFS[ctx.tag].label} tag.`)
  }
  const known = new Set([...(ctx.allowed.match(NUMBER) ?? []), ...(price ? price.match(NUMBER) ?? [] : [])])
  const figures = [...new Set(line.replace(MONEY, ' ').match(NUMBER) ?? [])].filter((n) => !known.has(n))
  if (figures.length > 0) problems.push(`Remove ${figures.join(', ')}: ${figures.length === 1 ? 'it is' : 'they are'} not in the product's facts.`)
  ticks.push(line.length <= LINE_MAX ? { ok: true, text: `Short enough (${line.length} characters).` } : { ok: false, text: `Too long: ${line.length} of ${LINE_MAX} characters.` })
  if (line.length > LINE_MAX) problems.push(`Keep the line under ${LINE_MAX} characters.`)
  return { line, problems, ticks }
}

// ─── Channels and the words under the line ────────────────────────────────────

/** The channels Quick post can send to. Email and WhatsApp messages go through Messages in the full hub. */
export const QUICK_CHANNELS = ['FACEBOOK_PAGE', 'INSTAGRAM', 'WHATSAPP_STATUS', 'TELEGRAM', 'X', 'THREADS'] as const
export type QuickChannel = (typeof QUICK_CHANNELS)[number]
export const isQuickChannel = (v: unknown): v is QuickChannel => typeof v === 'string' && (QUICK_CHANNELS as readonly string[]).includes(v)

export const HASHTAG = '#VYRA'

/**
 * The full caption for one channel: the line, then the shop line chosen by code for that channel.
 * Facebook and Telegram: tappable shop link and WhatsApp link. Instagram: caption links do not work, so
 * "link in our bio". WhatsApp Status: the link opens. X and Threads: short, link only.
 */
export function composeCaption(kind: QuickChannel, parts: { line: string; link: string | null; whatsapp: string | null }): string {
  const { line, link, whatsapp } = parts
  const rows: string[] = [line]
  switch (kind) {
    case 'FACEBOOK_PAGE':
    case 'TELEGRAM':
      rows.push('', ...(link ? [`Shop it: ${link}`] : []), ...(whatsapp ? [`Chat to order: ${whatsapp}`] : []), '', HASHTAG)
      break
    case 'INSTAGRAM':
      rows.push('', 'Tap the link in our bio to shop.', ...(whatsapp ? ['WhatsApp us from our profile.'] : []), '', HASHTAG)
      break
    case 'WHATSAPP_STATUS':
      if (link) rows.push(link)
      break
    case 'X':
    case 'THREADS':
      if (link) rows.push('', link)
      rows.push('', HASHTAG)
      break
  }
  return rows.join('\n').replace(/\n{3,}/g, '\n\n').trim()
}

/** The ribbon and price stamp the photo carries for this tag and price. */
export function photoMarks(tag: QuickTag, priceUsd: number | null): { ribbon: string | null; stamp: string | null } {
  return { ribbon: TAG_DEFS[tag].ribbon, stamp: priceUsd === null ? null : money(priceUsd) }
}

/** The slideshow clip's timing (see quick-media.ts): 4.2 s per photo, 0.6 s crossfades, a 1.8 s tail. */
export const CLIP_TIMING = { segment: 4.2, fade: 0.6, tail: 1.8 } as const
export const MAX_CLIP_PHOTOS = 5
/** Length of a clip of n photos, in seconds. */
export const clipSeconds = (n: number) => Math.round((n * CLIP_TIMING.segment - (n - 1) * CLIP_TIMING.fade + CLIP_TIMING.tail) * 100) / 100
