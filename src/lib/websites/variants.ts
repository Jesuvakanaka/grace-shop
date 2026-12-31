// ZP-981: stock for each size and colour of a product. Optional. When the owner counts this way, the product's own
// quantity is the sum, so everything that reads stock (websites, reports, the till) goes on working with one number.
// Customers never get a count: only which sizes and colours are finished. Pure, but for the two database helpers.
import type { Prisma, PrismaClient } from '@prisma/client'
import { splitOptions } from '@/lib/storefront/product-enquiry'

/** More rows than this is no longer something to count on a phone. */
export const VARIANTS_MAX = 60
export const VARIANT_QUANTITY_MAX = 99_999
/** `quantity` null: not counted. `priceDiffUsd`: more (or less, below 0) than the product's price; absent or 0: the same price. */
export interface VariantCount { size: string; colour: string; quantity: number | null; priceDiffUsd?: number }
export const VARIANT_PRICE_DIFF_MAX = 99_999
export type VariantKey = Pick<VariantCount, 'size' | 'colour'>

const low = (s: string) => s.trim().toLowerCase()
export const variantId = (v: VariantKey): string => `${low(v.size)}|${low(v.colour)}`
/** "M · Red", "M" or "Red". */
export const variantLabel = (v: VariantKey): string => [v.size, v.colour].filter(Boolean).join(' · ')

/** What there is to count: every size in every colour; only the sizes, or only the colours, when the other is not given. */
export function variantKeys(sizes: string | null | undefined, colours: string | null | undefined): VariantKey[] {
  const s = splitOptions(sizes), c = splitOptions(colours)
  if (!s.length) return c.map((colour) => ({ size: '', colour }))
  if (!c.length) return s.map((size) => ({ size, colour: '' }))
  return s.flatMap((size) => c.map((colour) => ({ size, colour })))
}

export type CheckedCounts = { ok: true; value: VariantCount[] } | { ok: false; error: string }
/** The shape only: a list of size, colour and a whole number. Whether it fits the product is asked when it is saved. */
export function checkCountsShape(given: unknown): CheckedCounts {
  if (given === null) return { ok: true, value: [] }
  if (!Array.isArray(given)) return { ok: false, error: 'Say how many you have of each one.' }
  if (given.length > VARIANTS_MAX) return { ok: false, error: `That is too many sizes and colours to count one by one (${VARIANTS_MAX} at most). Count the product as one number.` }
  const value: VariantCount[] = []
  for (const row of given) {
    const r = row as Partial<VariantCount> | null
    if (!r || typeof r !== 'object' || typeof r.size !== 'string' || typeof r.colour !== 'string' || r.size.length > 60 || r.colour.length > 60) return { ok: false, error: 'Say how many you have of each one.' }
    const name = variantLabel({ size: r.size, colour: r.colour }) || 'each one'
    const counted = r.quantity !== null && r.quantity !== undefined
    if (counted && (typeof r.quantity !== 'number' || !Number.isInteger(r.quantity) || r.quantity < 0 || r.quantity > VARIANT_QUANTITY_MAX)) return { ok: false, error: `Say how many you have of ${name}: a whole number, 0 or more.` }
    const diff = r.priceDiffUsd ?? 0
    if (typeof diff !== 'number' || !Number.isFinite(diff) || Math.abs(diff) > VARIANT_PRICE_DIFF_MAX || Math.round(diff * 100) !== Number((diff * 100).toFixed(6))) return { ok: false, error: `Say how much more or less ${name} costs, for example 5 or -2.50.` }
    value.push({ size: r.size.trim(), colour: r.colour.trim(), quantity: counted ? (r.quantity as number) : null, ...(diff ? { priceDiffUsd: diff } : {}) })
  }
  return { ok: true, value }
}

/** The counts for exactly what the product has, in its own spelling and order. A missing one is an error; one for a size that is gone is dropped. */
export function fitCounts(given: readonly VariantCount[], sizes: string | null | undefined, colours: string | null | undefined): CheckedCounts {
  if (!given.length) return { ok: true, value: [] }
  const keys = variantKeys(sizes, colours)
  if (!keys.length) return { ok: false, error: 'Write the sizes or the colours first, then say how many you have of each.' }
  if (keys.length > VARIANTS_MAX) return { ok: false, error: `That is too many sizes and colours to count one by one (${VARIANTS_MAX} at most). Count the product as one number.` }
  const by = new Map(given.map((v) => [variantId(v), v]))
  // Counted: every one has a number. Not counted: none has. A mix would leave the sum meaning nothing.
  const counting = given.some((v) => v.quantity !== null)
  const missing = counting ? keys.filter((k) => (by.get(variantId(k))?.quantity ?? null) === null) : []
  if (missing.length) return { ok: false, error: `Say how many you have of ${variantLabel(missing[0])}${missing.length > 1 ? ` and ${missing.length - 1} more` : ''}.` }
  const value = keys.map((k): VariantCount => { const v = by.get(variantId(k)); return { ...k, quantity: counting ? v!.quantity : null, ...(v?.priceDiffUsd ? { priceDiffUsd: v.priceDiffUsd } : {}) } })
  // Nothing counted and nothing priced differently: there is nothing to keep.
  return { ok: true, value: counting || value.some((v) => v.priceDiffUsd) ? value : [] }
}

/** The same sizes and colours with the same numbers and the same price differences, in any order. */
export function sameCounts(a: readonly VariantCount[], b: readonly VariantCount[]): boolean {
  const line = (rows: readonly VariantCount[]) => rows.map((r) => `${variantId(r)}=${r.quantity ?? '-'}/${Math.round((r.priceDiffUsd ?? 0) * 100)}`).sort().join(';')
  return line(a) === line(b)
}
export const isCounted = (rows: readonly VariantCount[]): boolean => rows.some((r) => r.quantity !== null)
export const countedTotal = (rows: readonly VariantCount[]): number => rows.reduce((n, r) => n + (r.quantity ?? 0), 0)

/** Whether kept counts still cover what the product has now (its sizes may have been changed without new counts). */
export const stillFits = (rows: readonly VariantKey[], sizes: string | null | undefined, colours: string | null | undefined): boolean => {
  const keys = variantKeys(sizes, colours).map(variantId), have = new Set(rows.map(variantId))
  return keys.length === have.size && keys.every((k) => have.has(k))
}

// ------------------------------------------------------------- for customers

/** Size and colour pairs that are finished ('' where the product has no sizes, or no colours). Never a count. */
export type FinishedPair = [size: string, colour: string]
export interface FinishedByCount { sizes: string[]; colours: string[]; pairs: FinishedPair[] }
/** From the counts: a pair is finished at 0; a size (or a colour) is finished when every one of its pairs is. */
export function finishedByCount(rows: readonly VariantCount[]): FinishedByCount {
  rows = rows.filter((r) => r.quantity !== null) // a row kept for its price alone says nothing about stock
  const whole = (pick: (v: VariantCount) => string) => [...new Set(rows.map(pick).filter(Boolean))].filter((o) => rows.filter((r) => pick(r) === o).every((r) => r.quantity === 0))
  const sizes = whole((r) => r.size), colours = whole((r) => r.colour)
  // Only the pairs that say something more than "this whole size is finished".
  const pairs = rows.filter((r) => r.quantity === 0 && r.size && r.colour && !sizes.includes(r.size) && !colours.includes(r.colour)).map((r): FinishedPair => [r.size, r.colour])
  return { sizes, colours, pairs }
}
/** Is this choice finished, given what else is chosen? */
export function isFinished(kind: 'size' | 'colour', value: string, other: string | null, out: { sizesOut?: readonly string[]; coloursOut?: readonly string[]; pairsOut?: readonly FinishedPair[] }): boolean {
  if ((kind === 'size' ? out.sizesOut : out.coloursOut)?.includes(value)) return true
  if (!other) return false
  return !!out.pairsOut?.some(([s, c]) => (kind === 'size' ? s === value && c === other : c === value && s === other))
}
/**
 * What a customer is shown as finished: what the owner marked, and what the counts say is at 0. `nothingLeft` when no
 * size, or no colour, or no pair of them can still be chosen. The website and the owner's preview both use this.
 */
export function finishedView(allSizes: readonly string[], allColours: readonly string[], markedSizes: readonly string[], markedColours: readonly string[], rows: readonly VariantCount[]): { sizesOut: string[]; coloursOut: string[]; pairsOut: FinishedPair[]; nothingLeft: boolean } {
  const counted = finishedByCount(rows)
  const sizesOut = allSizes.filter((o) => markedSizes.includes(o) || counted.sizes.includes(o)), coloursOut = allColours.filter((o) => markedColours.includes(o) || counted.colours.includes(o))
  const pairsOut = counted.pairs.filter(([s, c]) => !sizesOut.includes(s) && !coloursOut.includes(c))
  const nothingLeft = (allSizes.length > 0 && allSizes.every((o) => sizesOut.includes(o))) || (allColours.length > 0 && allColours.every((o) => coloursOut.includes(o)))
    || (allSizes.length > 0 && allColours.length > 0 && allSizes.every((sz) => sizesOut.includes(sz) || allColours.every((c) => coloursOut.includes(c) || pairsOut.some(([ps, pc]) => ps === sz && pc === c))))
  return { sizesOut, coloursOut, pairsOut, nothingLeft }
}

// ------------------------------------------------------------- prices

/** A size and colour that costs more or less, with the difference ('' where the product has no sizes, or no colours). */
export type PriceDiff = [size: string, colour: string, diffUsd: number]
export const priceDiffs = (rows: readonly VariantCount[]): PriceDiff[] => rows.filter((r) => r.priceDiffUsd).map((r): PriceDiff => [r.size, r.colour, r.priceDiffUsd!])
/** What the chosen size and colour add to the price: only once the choice names one row (both, when the product has both). */
export function chosenDiff(diffs: readonly PriceDiff[] | undefined, size: string | null, colour: string | null): number {
  if (!diffs?.length) return 0
  const sized = diffs.some(([s]) => s), coloured = diffs.some(([, c]) => c)
  if ((sized && !size) || (coloured && !colour)) return 0
  return diffs.find(([s, c]) => (!sized || s === size) && (!coloured || c === colour))?.[2] ?? 0
}
const cents = (n: number) => Math.round(n * 100)
export const withDiff = (priceUsd: number, diffUsd: number): number => (cents(priceUsd) + cents(diffUsd)) / 100
/**
 * ZP-981/982: everything needed to say what a product costs. One set of rules for cards, search, the product page, the
 * owner's preview and the list a customer sends. `priceUsd` is the price on the website being looked at.
 */
export interface Priced {
  priceUsd: number | null
  sizes?: string | readonly string[] | null
  colours?: string | readonly string[] | null
  priceDiffs?: readonly PriceDiff[]
  sizesOut?: readonly string[]
  coloursOut?: readonly string[]
  pairsOut?: readonly FinishedPair[]
}
/** One thing a customer can end at. `priceUsd` null: it has no price that can be said (hidden, or it would be nothing or less). */
export interface Choice { size: string; colour: string; priceUsd: number | null; available: boolean }
const listOf = (v: string | readonly string[] | null | undefined): string[] => (typeof v === 'string' || v == null ? splitOptions(v) : [...v])
export function choices(p: Priced): Choice[] {
  const sizes = listOf(p.sizes), colours = listOf(p.colours), diffs = p.priceDiffs ?? []
  let keys: VariantKey[] = !sizes.length ? colours.map((colour) => ({ size: '', colour })) : !colours.length ? sizes.map((size) => ({ size, colour: '' })) : sizes.flatMap((size) => colours.map((colour) => ({ size, colour })))
  // A product told only by its differences (no list of sizes at hand): those, and the plain product.
  if (!keys.length) keys = [{ size: '', colour: '' }, ...diffs.map(([size, colour]) => ({ size, colour })).filter((k) => k.size || k.colour)]
  const diffOf = (k: VariantKey) => (diffs.find(([sz, c]) => sz === k.size && c === k.colour) ?? diffs.find(([sz, c]) => (sz || c) && (!sz || sz === k.size) && (!c || c === k.colour)))?.[2] ?? 0
  return keys.map((k) => {
    const price = p.priceUsd === null ? null : withDiff(p.priceUsd, diffOf(k))
    return { ...k, priceUsd: price !== null && price > 0 ? price : null, available: !(k.size && p.sizesOut?.includes(k.size)) && !(k.colour && p.coloursOut?.includes(k.colour)) && !p.pairsOut?.some(([sz, c]) => sz === k.size && c === k.colour) }
  })
}
/**
 * The lowest and highest price among what can still be chosen, given what is chosen already. When nothing can be chosen
 * any more (sold out), among everything. Null: there is no price to say.
 */
export function priceSpan(p: Priced, chosen: { size?: string | null; colour?: string | null } = {}): { from: number; to: number } | null {
  const fit = choices(p).filter((c) => (!chosen.size || !c.size || c.size === chosen.size) && (!chosen.colour || !c.colour || c.colour === chosen.colour))
  const can = fit.filter((c) => c.available), prices = (can.length ? can : fit).flatMap((c) => (c.priceUsd === null ? [] : [c.priceUsd]))
  return prices.length ? { from: Math.min(...prices), to: Math.max(...prices) } : null
}
/** The first size or colour that would cost nothing or less at this price. */
export const costsNothing = (priceUsd: number, rows: readonly VariantCount[]): VariantCount | undefined => rows.find((v) => v.priceDiffUsd && withDiff(priceUsd, v.priceDiffUsd) <= 0)

// ------------------------------------------------------------- database

type Db = PrismaClient | Prisma.TransactionClient
/** A row as the database gives it (the difference is a decimal there), or as a test writes it. */
export type VariantRow = { size: string; colour: string; quantity: number | null; priceDiffUsd?: unknown }
const toCount = (r: VariantRow): VariantCount => { const d = Number(r.priceDiffUsd ?? 0); return { size: r.size, colour: r.colour, quantity: r.quantity, ...(Number.isFinite(d) && d !== 0 ? { priceDiffUsd: d } : {}) } }
export const readCounts = async (db: Db, productId: number): Promise<VariantCount[]> =>
  (await db.productVariant.findMany({ where: { productId }, orderBy: { id: 'asc' }, select: { size: true, colour: true, quantity: true, priceDiffUsd: true } })).map(toCount)
export const countsOf = (rows: readonly VariantRow[]): VariantCount[] => rows.map(toCount)
/**
 * Replaces the counts and prices. An empty list means: one number and one price again. Rows are changed in place and
 * only when they differ, so that the database's own watch on prices (vyra_variant_price_needs_approval) sees real changes only.
 */
export async function writeCounts(db: Db, productId: number, rows: readonly VariantCount[]): Promise<void> {
  const kept = await db.productVariant.findMany({ where: { productId }, select: { id: true, size: true, colour: true, quantity: true, priceDiffUsd: true } })
  const want = new Map(rows.map((r) => [variantId(r), r]))
  const gone = kept.filter((k) => !want.has(variantId(k)) || (want.get(variantId(k))!.size !== k.size || want.get(variantId(k))!.colour !== k.colour))
  if (gone.length) await db.productVariant.deleteMany({ where: { id: { in: gone.map((k) => k.id) } } })
  const still = new Map(kept.filter((k) => !gone.includes(k)).map((k) => [variantId(k), k]))
  for (const r of rows) {
    const k = still.get(variantId(r)), priceDiffUsd = r.priceDiffUsd ?? 0
    if (!k) await db.productVariant.create({ data: { productId, size: r.size, colour: r.colour, quantity: r.quantity, priceDiffUsd } })
    else if (k.quantity !== r.quantity || Number(k.priceDiffUsd) !== priceDiffUsd) await db.productVariant.update({ where: { id: k.id }, data: { quantity: r.quantity, priceDiffUsd } })
  }
}
