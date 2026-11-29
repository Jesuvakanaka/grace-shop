// ZP-1128 (MM-12) step 4: start a message draft from a suggestion: a care tip, "back in stock", or "buy again".
// A suggestion only writes a DRAFT. It is never sent by itself: it goes through the normal approval (audience, count,
// cost) and the one send point (continueSending), so consent by purpose, the per-person limit, quiet hours and the
// daily cap all apply. The words come from the fixed templates below (no AI), filled only from the product's own fields
// (name, care, retail price when the website shows it, web address). Those fields hold the confirmed product facts.
//
// A price written into the words is checked against the product again at approval and before every message
// (suggestionBlockReason). A changed price, a sold-out or withdrawn piece, or a stock number in the words blocks the
// message with a plain reason, and the owner updates the words.
import { WebsiteError } from '@/lib/website/http'
import { hostRoutingConfigFromEnv } from '@/lib/host-routing'
import { productAbsoluteUrl } from '@/lib/storefront/product-route'
import { writeAudit, type Db } from './audit'
import { BROADCAST_TEXT_MAX } from './broadcasts'
import { getChannel } from './channels'
import { getSettings } from './settings'
import { availabilityOf, productBlockReason, truthFacts, truthProblems } from './product-truth'
import { generateTrackingTag } from './tracking'
import { asObject, onlyKeys, oneOf } from './validate'
import type { Segment } from './segments'

export const SUGGESTION_KINDS = ['CARE_TIP', 'BACK_IN_STOCK', 'BUY_AGAIN'] as const
export type SuggestionKind = (typeof SUGGESTION_KINDS)[number]
export const SUGGESTION_CHANNELS = ['SMS', 'EMAIL', 'WHATSAPP_CLOUD'] as const

/** The owner's words for each kind, for the screen. */
export const SUGGESTION_LABEL: Record<SuggestionKind, string> = {
  CARE_TIP: 'Care tip for people who bought it',
  BACK_IN_STOCK: 'Back in stock, for people who asked about it',
  BUY_AGAIN: 'Buy again, for people who bought it',
}
const NAME_PREFIX: Record<SuggestionKind, string> = { CARE_TIP: 'Care tip', BACK_IN_STOCK: 'Back in stock', BUY_AGAIN: 'Buy again' }
/** Who each kind goes to. Being in the group is never consent: computeAudience still needs a yes to offers. */
export const SUGGESTION_GROUP: Record<SuggestionKind, Segment> = { CARE_TIP: 'BOUGHT_PRODUCT', BACK_IN_STOCK: 'ASKED_PRODUCT', BUY_AGAIN: 'BOUGHT_PRODUCT' }

export const SUGGESTION_PRODUCT_SELECT = {
  id: true, productName: true, publicName: true, published: true, listingType: true, currentQuantity: true,
  preorderShipFrom: true, preorderShipTo: true, wholesalePriceUsd: true, wholesaleMinQuantity: true,
  care: true, sellingPriceUsd: true, priceDisplay: true, slug: true,
} as const

export interface SuggestionProduct {
  id: number; productName: string; publicName: string | null; published: boolean; listingType: string; currentQuantity: number
  preorderShipFrom: Date | null; preorderShipTo: Date | null; wholesalePriceUsd: number | null; wholesaleMinQuantity: number | null
  care: string | null; sellingPriceUsd: number; priceDisplay: string; slug: string | null
}

const nameOf = (p: Pick<SuggestionProduct, 'productName' | 'publicName'>) => p.publicName?.trim() || p.productName
export const money = (n: number) => (Number.isInteger(n) ? `$${n}` : `$${n.toFixed(2)}`)
/** The retail price the website shows, or null when it shows none (ask for price, or no price set). */
export const shownPrice = (p: Pick<SuggestionProduct, 'priceDisplay' | 'sellingPriceUsd'>): number | null =>
  p.priceDisplay === 'SHOW_PRICE' && p.sellingPriceUsd > 0 ? p.sellingPriceUsd : null
const sentence = (s: string) => { const t = s.trim().replace(/\s+/g, ' '); return /[.!?]$/.test(t) ? t : `${t}.` }

/**
 * The fixed words (Words for Michael to approve). Plain and short, no urgency, nothing beyond the product's own fields.
 * {name} becomes the person's first name. "Reply STOP" (texts) and the unsubscribe link (email) are added at send time.
 */
export function suggestionWords(kind: SuggestionKind, p: SuggestionProduct, link: string | null): { name: string; subject: string; text: string } {
  const product = nameOf(p)
  const price = shownPrice(p)
  const at = price === null ? '' : ` at ${money(price)}`
  if (kind === 'CARE_TIP') {
    return { name: `${NAME_PREFIX[kind]}: ${product}`, subject: `Caring for your ${product}`, text: `Hi {name}, a care tip for your ${product}: ${sentence(p.care ?? '')} Thank you for shopping with us.` }
  }
  if (kind === 'BACK_IN_STOCK') {
    return { name: `${NAME_PREFIX[kind]}: ${product}`, subject: `${product} is back in stock`, text: `Hi {name}, you asked us about ${product}. It is back in stock${at}. You can see it here: ${link}` }
  }
  return { name: `${NAME_PREFIX[kind]}: ${product}`, subject: product, text: `Hi {name}, thank you for buying ${product} from us. If you would like another, it is here${at}: ${link}` }
}

/** Why this kind cannot be made for this product right now, in one plain line, or null. Pure. */
export function suggestionRefusal(kind: SuggestionKind, p: SuggestionProduct, link: string | null): string | null {
  const blocked = productBlockReason(p)
  if (blocked) return blocked
  if (kind === 'CARE_TIP' && !p.care?.trim()) return `${nameOf(p)} has no care instructions yet. Add them to the product first.`
  if (kind === 'BACK_IN_STOCK' && availabilityOf(p).kind !== 'IN_STOCK') return `${nameOf(p)} is on pre-order, not in stock, so a back-in-stock message cannot be made.`
  if (kind !== 'CARE_TIP' && !link) return 'The public site address is not set (GRACE_STOREFRONT_HOSTS), so the message cannot link to the product.'
  return null
}

const MONEY = /(?:US\s?\$|USD\s?|\$)\s?(\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)/gi
const STOCK_COUNT = /\b(?:only|just|last)\s+\d+\b|\b\d+\s+(?:left|remaining|in stock|available|pieces? left)\b/i

/** Problems with the price and stock in words about this product (pure). */
export function productWordProblems(words: string, p: SuggestionProduct): string[] {
  const out: string[] = []
  const price = shownPrice(p)
  for (const m of words.matchAll(MONEY)) {
    const n = Number(m[1].replace(/,/g, ''))
    if (price === null) { out.push(`This message gives a price (${m[0].trim()}), but ${nameOf(p)} does not show a price on the website now. Remove the price, then save.`); break }
    if (Math.abs(n - price) > 0.005) { out.push(`The price in this message (${m[0].trim()}) is not the price of ${nameOf(p)} now (${money(price)}). Update the words, then save.`); break }
  }
  const count = words.match(STOCK_COUNT)
  if (count) out.push(`Leave out how many are left ("${count[0]}"): that number is not checked again before sending.`)
  return out
}

/**
 * Why a message about a product may not be approved or sent now, or null. Only messages with a productId are checked.
 * Runs at submit and approval, when a send starts, and before every message inside continueSending.
 */
export async function suggestionBlockReason(db: Db, b: { productId: number | null; suggestion: string | null; subject: string | null; text: string; templateVars: unknown }): Promise<string | null> {
  if (!b.productId) return null
  const p = await db.product.findUnique({ where: { id: b.productId }, select: SUGGESTION_PRODUCT_SELECT })
  if (!p) return 'The product of this message no longer exists, so it cannot go out.'
  const blocked = productBlockReason(p)
  if (blocked) return blocked
  if (b.suggestion === 'BACK_IN_STOCK' && availabilityOf(p).kind !== 'IN_STOCK') return `${nameOf(p)} is not in stock now, so this back-in-stock message cannot go out.`
  const vars = Array.isArray(b.templateVars) ? b.templateVars.filter((v): v is string => typeof v === 'string') : []
  const words = [b.subject ?? '', b.text, ...vars].join('\n')
  const own = productWordProblems(words, p)
  if (own.length) return own[0]
  const s = await getSettings(db)
  const truth = truthProblems(words, truthFacts(p, { delivery: s.policyDelivery, returns: s.policyReturns, ordering: s.policyOrdering, salesMode: s.salesMode }))
  return truth[0] ?? null
}

function productLink(p: SuggestionProduct, storefrontHosts: readonly string[]): string | null {
  return p.slug ? productAbsoluteUrl({ slug: p.slug, storefrontHosts, host: null }) : null
}

/** Published products for the picker: a search (2 or more letters), or the 8 newest. Names only. */
export async function suggestionProducts(db: Db, q: string | null | undefined): Promise<{ id: number; name: string }[]> {
  const term = (q ?? '').trim().slice(0, 80)
  const rows = await db.product.findMany({
    where: { published: true, ...(term.length >= 2 ? { OR: [{ productName: { contains: term, mode: 'insensitive' as const } }, { publicName: { contains: term, mode: 'insensitive' as const } }, { itemNumber: { contains: term, mode: 'insensitive' as const } }] } : {}) },
    select: { id: true, productName: true, publicName: true }, orderBy: { id: 'desc' }, take: 8,
  })
  return rows.map((p) => ({ id: p.id, name: nameOf(p) }))
}

/** Make the draft. 400 for a missing choice, 409 with the plain reason when the kind is refused for this product. */
export async function createSuggestedDraft(db: Db, body: unknown, actor: string, deps: { storefrontHosts?: readonly string[] } = {}): Promise<{ id: number }> {
  const o = asObject(body)
  onlyKeys(o, ['kind', 'productId', 'channelKind'])
  if (typeof o.kind !== 'string' || !(SUGGESTION_KINDS as readonly string[]).includes(o.kind)) throw new WebsiteError(400, 'Choose what kind of message to start.', { field: 'kind' })
  const kind = o.kind as SuggestionKind
  if (typeof o.productId !== 'number' || !Number.isInteger(o.productId) || o.productId < 1) throw new WebsiteError(400, 'Choose the product.', { field: 'productId' })
  const channelKind = oneOf(o.channelKind ?? 'SMS', 'channelKind', SUGGESTION_CHANNELS)
  const p = await db.product.findUnique({ where: { id: o.productId }, select: SUGGESTION_PRODUCT_SELECT })
  if (!p) throw new WebsiteError(404, 'That product was not found.', { field: 'productId' })
  const link = productLink(p, deps.storefrontHosts ?? hostRoutingConfigFromEnv().storefrontHosts)
  const refused = suggestionRefusal(kind, p, link)
  if (refused) throw new WebsiteError(409, refused, { field: 'kind' })
  const w = suggestionWords(kind, p, link)
  const max = BROADCAST_TEXT_MAX[channelKind]
  if (w.text.length > max) throw new WebsiteError(409, `The words are too long for ${getChannel(channelKind)?.label ?? 'this channel'} (at most ${max} characters). Choose email, or shorten the care instructions on the product.`, { field: 'channelKind' })
  const b = await db.marketingBroadcast.create({
    data: {
      channelKind, name: w.name.slice(0, 120), subject: channelKind === 'EMAIL' ? w.subject.slice(0, 200) : null, text: w.text,
      purpose: 'PROMOTION', // a care tip needs a yes to offers too (the stricter choice; on Michael's list)
      suggestion: kind, productId: p.id,
      audienceFilter: { segment: SUGGESTION_GROUP[kind], segmentMonths: 12, productId: p.id },
      trackingTag: generateTrackingTag(), createdBy: actor,
    },
  })
  await writeAudit(db, { actor, action: 'broadcast.create', entity: 'broadcast', entityId: b.id, detail: { channel: channelKind, suggestion: kind } })
  return { id: b.id }
}
