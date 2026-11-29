// ZP-1128 (MM-12) step 2: groups to send to, "people who bought from you" and "people who asked about something".
// A group only narrows who is considered. It never creates a contact and never counts as consent: computeAudience still
// needs a recorded opt-in for the exact channel and purpose, and continueSending checks it again before each person.
//
// The sales-to-contact gap: Sale has no contact link and no shop key, only an optional customer name and phone typed by
// hand. A sale is linked to a contact only by (a) a Won enquiry that names the sale, (b) the sale's attribution contact,
// or (c) the sale's phone, normalised, equal to an existing contact's phone. Never by name, never fuzzy. Sales that match
// nobody are counted and shown, so the owner can see who the group leaves out. Sale rows are only read.
import type { Db } from './audit'
import { normalizePhone } from './consent'
import { currentShopKey } from '@/lib/shop-key'

export const SEGMENTS = ['PAST_BUYERS', 'ENQUIRERS', 'BOUGHT_PRODUCT', 'ASKED_PRODUCT'] as const
export type Segment = (typeof SEGMENTS)[number]
/** ZP-1128 step 4: groups about one product. They need a productId and follow every rule of the two groups above. */
export const PRODUCT_SEGMENTS: readonly Segment[] = ['BOUGHT_PRODUCT', 'ASKED_PRODUCT']
export const SEGMENT_MONTHS = { min: 1, max: 24, suggested: 12 } as const

export interface SegmentResult {
  /** Contacts of this shop, not erased, in the group. */
  contactIds: number[]
  /** PAST_BUYERS only: sales in the period that count, and how many of them match no contact. */
  gap: { sales: number; unmatched: number } | null
  /** ASKED_PRODUCT only: people who asked and have bought the product since, so they are left out. */
  boughtSince?: number
}

/** The first moment of the period: `months` calendar months before `now`. */
export function segmentSince(now: Date, months: number): Date {
  const d = new Date(now.getTime())
  d.setUTCMonth(d.getUTCMonth() - months)
  return d
}

export async function segmentMembers(db: Db, a: { segment: Segment; months: number; productId?: number; now?: Date }): Promise<SegmentResult> {
  const since = segmentSince(a.now ?? new Date(), a.months)
  const shopKey = currentShopKey()
  const alive = async (ids: Iterable<number>) => {
    const list = [...new Set(ids)]
    if (list.length === 0) return []
    // ZP-1120: an erased person never matches, also not through an old enquiry or attribution link.
    const rows = await db.marketingContact.findMany({ where: { id: { in: list }, shopKey, erasedAt: null }, select: { id: true } })
    return rows.map((r) => r.id).sort((x, y) => x - y)
  }

  if (a.segment === 'ENQUIRERS') {
    const rows = await db.marketingEnquiry.findMany({ where: { shopKey, createdAt: { gte: since }, contactId: { not: null } }, select: { contactId: true } })
    return { contactIds: await alive(rows.map((r) => r.contactId as number)), gap: null }
  }

  if (a.segment === 'BOUGHT_PRODUCT' || a.segment === 'ASKED_PRODUCT') {
    if (!a.productId) return { contactIds: [], gap: a.segment === 'BOUGHT_PRODUCT' ? { sales: 0, unmatched: 0 } : null }
    if (a.segment === 'BOUGHT_PRODUCT') {
      const counted = await productSales(db, a.productId, { gte: since })
      const bySale = await linkSales(db, counted)
      const members = [...new Set([...bySale.values()].flat())].sort((x, y) => x - y)
      return { contactIds: members, gap: { sales: counted.length, unmatched: counted.filter((s) => !bySale.has(s.id)).length } }
    }
    // People who asked about this product in the period, minus anyone who bought it at or after their first such enquiry.
    const asked = await db.marketingEnquiry.findMany({
      where: { shopKey, createdAt: { gte: since }, contactId: { not: null }, productIds: { array_contains: [a.productId] } },
      select: { contactId: true, createdAt: true },
    })
    const firstAsked = new Map<number, Date>()
    for (const e of asked) {
      const id = e.contactId as number
      const was = firstAsked.get(id)
      if (!was || e.createdAt < was) firstAsked.set(id, e.createdAt)
    }
    const live = await alive(firstAsked.keys())
    if (live.length === 0) return { contactIds: [], gap: null, boughtSince: 0 }
    const earliest = new Date(Math.min(...live.map((id) => (firstAsked.get(id) as Date).getTime())))
    const sales = await productSales(db, a.productId, { gte: earliest })
    const bySale = await linkSales(db, sales)
    const bought = new Set<number>()
    for (const s of sales) for (const id of bySale.get(s.id) ?? []) if (firstAsked.has(id) && s.saleDate >= (firstAsked.get(id) as Date)) bought.add(id)
    return { contactIds: live.filter((id) => !bought.has(id)), gap: null, boughtSince: live.filter((id) => bought.has(id)).length }
  }

  // Past buyers. Cancelled sales never count; a sale refunded in full does not make someone a buyer.
  const counted = await countedSales(db, { gte: since })
  const bySale = await linkSales(db, counted)
  const members = [...new Set([...bySale.values()].flat())].sort((x, y) => x - y)
  const unmatched = counted.filter((s) => !bySale.has(s.id)).length
  return { contactIds: members, gap: { sales: counted.length, unmatched } }
}

export interface CountedSale { id: number; saleDate: Date; customerPhone: string | null }

/** Completed sales in the date range, leaving out any refunded in full (voided refunds do not count). Read only. */
export async function countedSales(db: Db, saleDate: { gte?: Date; lte?: Date }): Promise<CountedSale[]> {
  const sales = await db.sale.findMany({
    where: { status: 'COMPLETED', saleDate },
    select: { id: true, saleDate: true, totalAmount: true, customerPhone: true, refunds: { where: { voidedAt: null }, select: { amount: true } } },
    orderBy: { id: 'asc' },
  })
  return sales
    .filter((s) => !(s.totalAmount > 0 && s.refunds.reduce((t, r) => t + r.amount, 0) >= s.totalAmount - 0.005))
    .map((s) => ({ id: s.id, saleDate: s.saleDate, customerPhone: s.customerPhone }))
}

/**
 * ZP-1128 step 4: counted sales (see countedSales) that hold this product, leaving out a sale whose line for this product
 * was refunded in full. Read only.
 */
export async function productSales(db: Db, productId: number, saleDate: { gte?: Date; lte?: Date }): Promise<CountedSale[]> {
  const items = await db.saleItem.findMany({
    where: { productId, sale: { status: 'COMPLETED', saleDate } },
    select: { saleId: true, totalAmount: true, refunds: { where: { voidedAt: null }, select: { amount: true } } },
  })
  const keep = new Set(items.filter((i) => !(i.totalAmount > 0 && i.refunds.reduce((t, r) => t + r.amount, 0) >= i.totalAmount - 0.005)).map((i) => i.saleId))
  if (keep.size === 0) return []
  return (await countedSales(db, saleDate)).filter((s) => keep.has(s.id))
}

/**
 * Which existing contacts of this shop each sale belongs to: a Won enquiry naming the sale, the sale's attribution
 * contact, or the sale's phone (normalised) equal to the contact's phone. Never by name. Erased contacts never match.
 * Sales that match nobody are absent from the map. Read only.
 */
export async function linkSales(db: Db, sales: { id: number; customerPhone: string | null }[]): Promise<Map<number, number[]>> {
  const shopKey = currentShopKey()
  const bySale = new Map<number, Set<number>>()
  const link = (saleId: number, contactId: number | null) => {
    if (contactId === null) return
    if (!bySale.has(saleId)) bySale.set(saleId, new Set())
    bySale.get(saleId)!.add(contactId)
  }
  const ids = sales.map((s) => s.id)
  if (ids.length > 0) {
    for (const e of await db.marketingEnquiry.findMany({ where: { shopKey, saleId: { in: ids }, contactId: { not: null } }, select: { saleId: true, contactId: true } })) link(e.saleId as number, e.contactId)
    for (const at of await db.marketingSaleAttribution.findMany({ where: { saleId: { in: ids }, contactId: { not: null } }, select: { saleId: true, contactId: true } })) link(at.saleId, at.contactId)
    const phones = new Map<string, number[]>()
    for (const s of sales) {
      const p = normalizePhone(s.customerPhone)
      if (p) phones.set(p, [...(phones.get(p) ?? []), s.id])
    }
    if (phones.size > 0) {
      const byPhone = await db.marketingContact.findMany({ where: { shopKey, erasedAt: null, phone: { in: [...phones.keys()] } }, select: { id: true, phone: true } })
      for (const c of byPhone) for (const saleId of phones.get(c.phone as string) ?? []) link(saleId, c.id)
    }
  }
  const all = [...new Set([...bySale.values()].flatMap((x) => [...x]))]
  // ZP-1120: an erased person never matches, also not through an old enquiry or attribution link.
  const alive = new Set(all.length ? (await db.marketingContact.findMany({ where: { id: { in: all }, shopKey, erasedAt: null }, select: { id: true } })).map((r) => r.id) : [])
  const out = new Map<number, number[]>()
  for (const [saleId, set] of bySale) {
    const live = [...set].filter((id) => alive.has(id)).sort((x, y) => x - y)
    if (live.length) out.set(saleId, live)
  }
  return out
}
