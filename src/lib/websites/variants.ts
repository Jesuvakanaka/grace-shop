// ZP-981: stock for each size and colour of a product. Optional. When the owner counts this way, the product's own
// quantity is the sum, so everything that reads stock (websites, reports, the till) goes on working with one number.
// Customers never get a count: only which sizes and colours are finished. Pure, but for the two database helpers.
import type { Prisma, PrismaClient } from '@prisma/client'
import { splitOptions } from '@/lib/storefront/product-enquiry'

/** More rows than this is no longer something to count on a phone. */
export const VARIANTS_MAX = 60
export const VARIANT_QUANTITY_MAX = 99_999
export interface VariantCount { size: string; colour: string; quantity: number }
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
    if (typeof r.quantity !== 'number' || !Number.isInteger(r.quantity) || r.quantity < 0 || r.quantity > VARIANT_QUANTITY_MAX) return { ok: false, error: `Say how many you have of ${variantLabel({ size: r.size, colour: r.colour }) || 'each one'}: a whole number, 0 or more.` }
    value.push({ size: r.size.trim(), colour: r.colour.trim(), quantity: r.quantity })
  }
  return { ok: true, value }
}

/** The counts for exactly what the product has, in its own spelling and order. A missing one is an error; one for a size that is gone is dropped. */
export function fitCounts(given: readonly VariantCount[], sizes: string | null | undefined, colours: string | null | undefined): CheckedCounts {
  if (!given.length) return { ok: true, value: [] }
  const keys = variantKeys(sizes, colours)
  if (!keys.length) return { ok: false, error: 'Write the sizes or the colours first, then say how many you have of each.' }
  if (keys.length > VARIANTS_MAX) return { ok: false, error: `That is too many sizes and colours to count one by one (${VARIANTS_MAX} at most). Count the product as one number.` }
  const by = new Map(given.map((v) => [variantId(v), v.quantity]))
  const missing = keys.filter((k) => !by.has(variantId(k)))
  if (missing.length) return { ok: false, error: `Say how many you have of ${variantLabel(missing[0])}${missing.length > 1 ? ` and ${missing.length - 1} more` : ''}.` }
  return { ok: true, value: keys.map((k) => ({ ...k, quantity: by.get(variantId(k))! })) }
}

export const countedTotal = (rows: readonly VariantCount[]): number => rows.reduce((n, r) => n + r.quantity, 0)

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

// ------------------------------------------------------------- database

type Db = PrismaClient | Prisma.TransactionClient
export const readCounts = async (db: Db, productId: number): Promise<VariantCount[]> =>
  db.productVariant.findMany({ where: { productId }, orderBy: { id: 'asc' }, select: { size: true, colour: true, quantity: true } })
/** Replaces the counts. An empty list means: counted as one number again. */
export async function writeCounts(db: Db, productId: number, rows: readonly VariantCount[]): Promise<void> {
  await db.productVariant.deleteMany({ where: { productId } })
  if (rows.length) await db.productVariant.createMany({ data: rows.map((r) => ({ productId, size: r.size, colour: r.colour, quantity: r.quantity })) })
}
