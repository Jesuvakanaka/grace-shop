// ZP-982: a customer's own list of products on one website, asked about in one WhatsApp message. It is kept only on the
// customer's device; prices, names and stock are always read again from the website. Pure; safe on the client and server.
import { isFinished, priceSpan, type FinishedPair, type PriceDiff } from '@/lib/websites/variants'
import { isValidSlug } from '@/lib/storefront-model/slug'
import type { Availability } from '@/lib/storefront-model/rules'
import type { WhatsAppContactSettings } from '@/lib/site-settings/whatsapp'
import { formatPriceUsd } from '@/components/storefront/product'

export interface ListLine {
  slug: string; colour: string | null; size: string | null; quantity: number
  /** What it was called when it was added. Only to say which product left the website; everything shown or sent is read from the website. */
  name?: string
}
/** More would make a message nobody reads, and an address some phones cut short. */
export const LIST_MAX = 15
export const QUANTITY_MAX = 99

const nameOf = (v: unknown): { name?: string } => (typeof v === 'string' && v.trim() && v.length <= 120 ? { name: v.trim() } : {})
const option = (v: unknown): string | null => (typeof v === 'string' && v.trim() && v.length <= 60 ? v.trim() : null)
const clamp = (n: unknown): number => (typeof n === 'number' && Number.isFinite(n) ? Math.min(QUANTITY_MAX, Math.max(1, Math.floor(n))) : 1)
export const sameLine = (a: Omit<ListLine, 'quantity'>, b: Omit<ListLine, 'quantity'>): boolean => a.slug === b.slug && a.colour === b.colour && a.size === b.size
export const lineId = (l: Omit<ListLine, 'quantity'>): string => JSON.stringify([l.slug, l.colour, l.size])

/** What was kept on the device, read leniently. The same choice twice becomes one line. */
export function readList(json: string | null): ListLine[] {
  let raw: unknown
  try { raw = JSON.parse(json ?? '[]') } catch { return [] }
  if (!Array.isArray(raw)) return []
  return tidy(raw.flatMap((l): ListLine[] => (l && typeof l === 'object' && isValidSlug(l.slug) ? [{ slug: l.slug, colour: option(l.colour), size: option(l.size), quantity: clamp(l.quantity), ...nameOf(l.name) }] : [])))
}
function tidy(lines: ListLine[]): ListLine[] {
  const out: ListLine[] = []
  for (const l of lines) {
    const at = out.findIndex((o) => sameLine(o, l))
    if (at < 0) out.push(l)
    else out[at] = { ...out[at], quantity: clamp(out[at].quantity + l.quantity) }
  }
  return out.slice(0, LIST_MAX)
}
export const addLine = (list: ListLine[], l: Omit<ListLine, 'quantity'>): ListLine[] => (list.some((x) => sameLine(x, l)) ? list : tidy([...list, { ...l, quantity: 1 }]))
/** Told once, when products on the list are no longer on the website. By name where the list knows it. */
export function goneWords(names: readonly (string | undefined)[]): string {
  const known = names.filter((n): n is string => !!n), others = names.length - known.length
  if (!known.length) return others === 1 ? 'One product is not on this website any more, so we took it off your list.' : `${others} products are not on this website any more, so we took them off your list.`
  const all = [...known, ...(others ? [others === 1 ? 'one other product' : `${others} other products`] : [])]
  return `${new Intl.ListFormat('en').format(all)} ${all.length === 1 ? 'is' : 'are'} not on this website any more, so we took ${all.length === 1 ? 'it' : 'them'} off your list.`
}
export const removeLine = (list: ListLine[], l: ListLine): ListLine[] => list.filter((x) => !sameLine(x, l))
/** Another size, colour or number, in the same place; two lines that become the same are joined. */
export const changeLine = (list: ListLine[], l: ListLine, patch: Partial<Omit<ListLine, 'slug'>>): ListLine[] => tidy(list.map((x) => (sameLine(x, l) ? { ...x, ...patch, quantity: clamp(patch.quantity ?? x.quantity) } : x)))

/** What the list page needs of one product, read from the website now. */
export interface ListProduct {
  slug: string
  name: string
  href: string
  /** Absolute public address, for the message. */
  url: string | null
  priceUsd: number | null
  image: { src: string; srcSet: string } | null
  colours: string[]
  sizes: string[]
  /** ZP-981: finished for now; they cannot be chosen. */
  sizesOut?: string[]
  coloursOut?: string[]
  pairsOut?: FinishedPair[]
  /** ZP-981: what a size or colour adds to `priceUsd`. */
  priceDiffs?: PriceDiff[]
  availability: Availability
  /** "Pre-order · ships Feb-Mar 2027", or null. */
  preOrder: string | null
  ref: string | null
}

/**
 * ZP-982: what one line means today. A size or colour that was chosen and can no longer be had is never dropped quietly:
 * it is named in `gone`, the line has no price, and while something else can still be chosen the customer chooses again
 * (`mustChoose`) before the list can be sent.
 */
export interface LineState {
  colour: string | null
  size: string | null
  /** "Size S", "Colour Red": chosen before, not to be had now. */
  gone: string[]
  mustChoose: boolean
  /** exact: this is what one costs. from: it depends on a size or colour not chosen yet. null: no price is said. */
  price: { kind: 'exact' | 'from'; usd: number } | null
}
export function lineState(l: ListLine, p: ListProduct): LineState {
  const colourGone = !!l.colour && (!p.colours.includes(l.colour) || !!p.coloursOut?.includes(l.colour))
  const colour = l.colour ? (colourGone ? null : l.colour) : p.colours.length === 1 && !p.coloursOut?.length ? p.colours[0] : null
  const sizeGone = !!l.size && (!p.sizes.includes(l.size) || isFinished('size', l.size, colour, p))
  const size = l.size && !sizeGone ? l.size : null
  const gone = [...(sizeGone ? [`Size ${l.size}`] : []), ...(colourGone ? [`Colour ${l.colour}`] : [])]
  const soldOut = p.availability === 'SOLD_OUT'
  const span = gone.length || soldOut || p.priceUsd === null ? null : priceSpan(p, { size, colour })
  return { colour, size, gone, mustChoose: gone.length > 0 && !soldOut, price: span && { kind: span.from === span.to ? 'exact' : 'from', usd: span.from } }
}
/** The size and colour of a line that can still be had. */
export function chosenOptions(l: ListLine, p: ListProduct): { colour: string | null; size: string | null } {
  const { colour, size } = lineState(l, p)
  return { colour, size }
}

export interface FullLine { line: ListLine; product: ListProduct }

/** What one piece of this line costs, when that is certain. Null: it is not said (ask, choose again, or choose a size first). */
export function linePriceUsd(l: ListLine, p: ListProduct): number | null {
  const { price } = lineState(l, p)
  return price?.kind === 'exact' ? price.usd : null
}
/** Something on the list must be chosen again before it can be sent. */
export const mustChooseAgain = (lines: FullLine[]): boolean => lines.some(({ line, product }) => lineState(line, product).mustChoose)

/** The total, only when it is the whole truth: every line has one certain price and everything can be bought. */
export function listTotal(lines: FullLine[]): number | null {
  if (!lines.length) return null
  let cents = 0
  for (const { line, product } of lines) {
    const each = product.availability === 'SOLD_OUT' ? null : linePriceUsd(line, product)
    if (each === null) return null
    cents += Math.round(each * 100) * line.quantity
  }
  return cents > 0 ? cents / 100 : null
}

export function listMessage(shopName: string, lines: FullLine[]): string {
  const items = lines.map(({ line, product: p }, i) => {
    const { colour, size, price } = lineState(line, p)
    const said = price && formatPriceUsd(price.usd), cost = said && `${price!.kind === 'from' ? 'from ' : ''}${said}${line.quantity > 1 ? ' each' : ''}`
    // Asked without choosing: the seller is told so, and asks. Never a guess. Nothing to choose when it is sold out.
    const open = p.availability !== 'SOLD_OUT', NOT_YET = 'not chosen yet'
    const sizeSaid = size ?? (open && p.sizes.length ? NOT_YET : null), colourSaid = colour ?? (open && p.colours.length > 1 ? NOT_YET : null)
    const facts = [sizeSaid && `Size: ${sizeSaid}`, colourSaid && `Colour: ${colourSaid}`, line.quantity > 1 && `Quantity: ${line.quantity}`, cost].filter(Boolean).join(', ')
    const note = p.availability === 'SOLD_OUT' ? 'Sold out now. Please tell me when it is back.' : p.preOrder
    return [`${i + 1}. ${p.name}${p.ref ? ` (ref ${p.ref})` : ''}`, facts, note, p.url].filter(Boolean).join('\n')
  })
  const total = lines.length > 1 || lines[0]?.line.quantity > 1 ? formatPriceUsd(listTotal(lines)) : null
  return [`Hi ${shopName}, I'm interested in ${lines.length === 1 ? 'this' : `these ${lines.length}`}:`, ...items, ...(total ? [`Total: ${total}`] : []), `Can you help me with ${lines.length === 1 ? 'it' : 'them'}?`].join('\n\n')
}

/** The one WhatsApp link, or null when there is nothing to ask, no usable number, or something must be chosen again first. */
export function listHref(contacts: WhatsAppContactSettings, lines: FullLine[]): string | null {
  const digits = (contacts.whatsappNumber ?? '').replace(/\D/g, '')
  if (!lines.length || digits.length < 8 || digits.length > 15 || mustChooseAgain(lines)) return null
  return `https://wa.me/${digits}?text=${encodeURIComponent(listMessage(contacts.shopName ?? 'VYRA', lines))}`
}
