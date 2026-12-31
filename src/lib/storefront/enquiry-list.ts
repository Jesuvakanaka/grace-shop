// ZP-982: a customer's own list of products on one website, asked about in one WhatsApp message. It is kept only on the
// customer's device; prices, names and stock are always read again from the website. Pure; safe on the client and server.
import { chosenDiff, isFinished, withDiff, type FinishedPair, type PriceDiff } from '@/lib/websites/variants'
import { isValidSlug } from '@/lib/storefront-model/slug'
import type { Availability } from '@/lib/storefront-model/rules'
import type { WhatsAppContactSettings } from '@/lib/site-settings/whatsapp'
import { formatPriceUsd } from '@/components/storefront/product'

export interface ListLine { slug: string; colour: string | null; size: string | null; quantity: number }
/** More would make a message nobody reads, and an address some phones cut short. */
export const LIST_MAX = 15
export const QUANTITY_MAX = 99

const option = (v: unknown): string | null => (typeof v === 'string' && v.trim() && v.length <= 60 ? v.trim() : null)
const clamp = (n: unknown): number => (typeof n === 'number' && Number.isFinite(n) ? Math.min(QUANTITY_MAX, Math.max(1, Math.floor(n))) : 1)
export const sameLine = (a: Omit<ListLine, 'quantity'>, b: Omit<ListLine, 'quantity'>): boolean => a.slug === b.slug && a.colour === b.colour && a.size === b.size
export const lineId = (l: Omit<ListLine, 'quantity'>): string => JSON.stringify([l.slug, l.colour, l.size])

/** What was kept on the device, read leniently. The same choice twice becomes one line. */
export function readList(json: string | null): ListLine[] {
  let raw: unknown
  try { raw = JSON.parse(json ?? '[]') } catch { return [] }
  if (!Array.isArray(raw)) return []
  return tidy(raw.flatMap((l): ListLine[] => (l && typeof l === 'object' && isValidSlug(l.slug) ? [{ slug: l.slug, colour: option(l.colour), size: option(l.size), quantity: clamp(l.quantity) }] : [])))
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

/** A size or colour the shop no longer offers, or that is finished for now, is dropped; one that has only a single colour names it. */
export function chosenOptions(l: ListLine, p: ListProduct): { colour: string | null; size: string | null } {
  const colour = l.colour && p.colours.includes(l.colour) && !p.coloursOut?.includes(l.colour) ? l.colour : p.colours.length === 1 && !p.coloursOut?.length ? p.colours[0] : null
  return {
    colour,
    // A size that is finished in the chosen colour is dropped; the colour stays.
    size: l.size && p.sizes.includes(l.size) && !isFinished('size', l.size, colour, p) ? l.size : null,
  }
}

export interface FullLine { line: ListLine; product: ListProduct }

/** What one piece of this line costs: the product's price, and what the chosen size and colour add. Null: ask for the price. */
export function linePriceUsd(l: ListLine, p: ListProduct): number | null {
  if (p.priceUsd === null) return null
  const { colour, size } = chosenOptions(l, p)
  return withDiff(p.priceUsd, chosenDiff(p.priceDiffs, size, colour))
}

/** The total, only when it is the whole truth: every price is shown and everything can be bought. */
export function listTotal(lines: FullLine[]): number | null {
  if (!lines.length || lines.some(({ product: p }) => p.priceUsd === null || p.availability === 'SOLD_OUT')) return null
  return lines.reduce((cents, { line, product }) => cents + Math.round(linePriceUsd(line, product)! * 100) * line.quantity, 0) / 100
}

export function listMessage(shopName: string, lines: FullLine[]): string {
  const items = lines.map(({ line, product: p }, i) => {
    const { colour, size } = chosenOptions(line, p)
    const price = formatPriceUsd(linePriceUsd(line, p))
    const facts = [size && `Size: ${size}`, colour && `Colour: ${colour}`, line.quantity > 1 && `Quantity: ${line.quantity}`, price && (line.quantity > 1 ? `${price} each` : price)].filter(Boolean).join(', ')
    const note = p.availability === 'SOLD_OUT' ? 'Sold out now. Please tell me when it is back.' : p.preOrder
    return [`${i + 1}. ${p.name}${p.ref ? ` (ref ${p.ref})` : ''}`, facts, note, p.url].filter(Boolean).join('\n')
  })
  const total = lines.length > 1 || lines[0]?.line.quantity > 1 ? listTotal(lines) : null
  return [`Hi ${shopName}, I'm interested in ${lines.length === 1 ? 'this' : `these ${lines.length}`}:`, ...items, ...(total === null ? [] : [`Total: ${formatPriceUsd(total)}`]), `Can you help me with ${lines.length === 1 ? 'it' : 'them'}?`].join('\n\n')
}

/** The one WhatsApp link, or null when there is nothing to ask or no usable number. */
export function listHref(contacts: WhatsAppContactSettings, lines: FullLine[]): string | null {
  const digits = (contacts.whatsappNumber ?? '').replace(/\D/g, '')
  if (!lines.length || digits.length < 8 || digits.length > 15) return null
  return `https://wa.me/${digits}?text=${encodeURIComponent(listMessage(contacts.shopName ?? 'VYRA', lines))}`
}
