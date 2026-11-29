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

export const SEGMENTS = ['PAST_BUYERS', 'ENQUIRERS'] as const
export type Segment = (typeof SEGMENTS)[number]
export const SEGMENT_MONTHS = { min: 1, max: 24, suggested: 12 } as const

export interface SegmentResult {
  /** Contacts of this shop, not erased, in the group. */
  contactIds: number[]
  /** PAST_BUYERS only: sales in the period that count, and how many of them match no contact. */
  gap: { sales: number; unmatched: number } | null
}

/** The first moment of the period: `months` calendar months before `now`. */
export function segmentSince(now: Date, months: number): Date {
  const d = new Date(now.getTime())
  d.setUTCMonth(d.getUTCMonth() - months)
  return d
}

export async function segmentMembers(db: Db, a: { segment: Segment; months: number; now?: Date }): Promise<SegmentResult> {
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
