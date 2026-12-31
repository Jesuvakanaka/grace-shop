// ZP-1331: a website shows a product only as its owner or a manager approved it for that website: this title, price and photos,
// with the product's own details as they were then. When any of it changes without an approver, the website takes the product
// off until one of them says yes again. Everything that happened is kept, and an earlier approved state can be brought back.
// Server only. The database itself watches the product's details (the trigger in migration 20261231160000_offer_approvals).
import { createHash } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import type { SiteOffer } from '@/lib/business-context'
import { needCategoryChecks } from './category-checks'

type Db = PrismaClient | Prisma.TransactionClient
export type OfferEventKind = 'APPROVED' | 'WITHDRAWN' | 'NEEDS_APPROVAL' | 'ROLLED_BACK'

/** The product's own details an approval covers. Stock and cost are not among them. */
const FACTS = { publicDescription: true, sizes: true, colours: true, fitNote: true, fabric: true, care: true, specs: true, sizeChart: true, categoryId: true, listingType: true, preorderShipFrom: true, preorderShipTo: true } satisfies Prisma.ProductSelect
/** ZP-981: a price for one size is part of what is approved. Left out when there is none, so older records read the same. */
const FACTS_WITH_PRICES = { ...FACTS, variants: { where: { NOT: { priceDiffUsd: 0 } }, orderBy: [{ size: 'asc' }, { colour: 'asc' }], select: { size: true, colour: true, priceDiffUsd: true } } } satisfies Prisma.ProductSelect
type FactsRow = Prisma.ProductGetPayload<{ select: typeof FACTS_WITH_PRICES }>
const factsOf = <T extends FactsRow>({ variants, ...facts }: T) => ({ ...facts, ...(variants.length ? { pricesBySize: variants.map((v) => [v.size, v.colour, Number(v.priceDiffUsd)]) } : {}) })
export type Shown = Pick<SiteOffer, 'title' | 'priceUsd' | 'imageKeys'> & { facts?: Record<string, unknown> }

/** Says, for the rest of this transaction, that an approver is making the changes: the product's websites then keep showing it. */
export async function asApprover(tx: Prisma.TransactionClient, username: string): Promise<void> {
  await tx.$executeRaw`SELECT set_config('vyra.approver', ${username}, true)`
}

const content = (o: Pick<SiteOffer, 'title' | 'priceUsd' | 'imageKeys'>) => ({ title: o.title, priceUsd: o.priceUsd, imageKeys: [...o.imageKeys] })
/** The same content, whatever order its fields come in: the database gives a stored record back in its own order. */
const ordered = (v: unknown): unknown => Array.isArray(v) ? v.map(ordered) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).sort(([x], [y]) => (x < y ? -1 : 1)).map(([k, x]) => [k, ordered(x)])) : v
const same = (a: unknown, b: unknown) => JSON.stringify(ordered(a)) === JSON.stringify(ordered(b))

/** A yes counts only for what was looked at. Told when the offer or the product's details changed in between. */
export const STALE = 'This changed after you looked at it. Look at it again, then say yes.'
type Stored = { title: string; priceUsd: Prisma.Decimal | number | null; imageKeys: string[] }
/**
 * What exactly a yes is for: this website's name, price and photos for the product, and the product's own details. Any change
 * to either gives another value. The screens carry it from the list to the yes; the server compares it under a lock.
 */
export function revisionOf(offer: Stored | null, facts: unknown): string {
  const o = offer && { title: offer.title, priceUsd: offer.priceUsd === null ? null : Number(offer.priceUsd), imageKeys: [...offer.imageKeys] }
  return createHash('sha256').update(JSON.stringify(ordered({ offer: o, facts: JSON.parse(JSON.stringify(facts ?? null)) }))).digest('hex').slice(0, 20)
}
/**
 * `shown`: the offers the caller is about to put on the screen. The value is then made from those very offers, so what a
 * person looks at and what their yes is for can never be two different readings (ZP-1331).
 */
export async function revisions(db: Db, websiteId: string, productIds: number[], shown?: ReadonlyMap<number, Stored>): Promise<Map<number, string>> {
  if (!productIds.length) return new Map()
  const [offers, facts] = await Promise.all([
    shown ? [] : db.websiteOffer.findMany({ where: { websiteId, productId: { in: productIds } }, select: { productId: true, title: true, priceUsd: true, imageKeys: true } }),
    db.product.findMany({ where: { id: { in: productIds } }, select: { id: true, ...FACTS_WITH_PRICES } }),
  ])
  const by: ReadonlyMap<number, Stored> = shown ?? new Map(offers.map((o) => [o.productId, o]))
  return new Map(facts.map(({ id, ...f }) => [id, revisionOf(by.get(id) ?? null, factsOf(f))]))
}
/**
 * Inside a transaction: holds the product and this website's offer still until the transaction ends, and says what they are
 * now. A change to either waits for the yes to finish, or the yes sees it. Product first, as every other writer does.
 */
export async function heldRevision(tx: Prisma.TransactionClient, websiteId: string, productId: number): Promise<{ rev: string; needsApproval: boolean; stored: (Stored & { priceUsd: number | null }) | null }> {
  await tx.$queryRaw`SELECT id FROM "Product" WHERE id = ${productId} FOR UPDATE`
  await tx.$queryRaw`SELECT "productId" FROM "WebsiteOffer" WHERE "websiteId" = ${websiteId} AND "productId" = ${productId} FOR UPDATE`
  const [offer, facts] = await Promise.all([
    tx.websiteOffer.findUnique({ where: { websiteId_productId: { websiteId, productId } }, select: { title: true, priceUsd: true, imageKeys: true, needsApproval: true } }),
    tx.product.findUnique({ where: { id: productId }, select: FACTS_WITH_PRICES }),
  ])
  return { rev: revisionOf(offer, facts && factsOf(facts)), needsApproval: !!offer?.needsApproval, stored: offer && { title: offer.title, priceUsd: offer.priceUsd === null ? null : Number(offer.priceUsd), imageKeys: offer.imageKeys } }
}

/** In the owner's words: why a website took a product off. */
const WORDS: Record<string, string> = { description: 'its description', sizes: 'its sizes', colours: 'its colours', details: 'its fit, fabric or care', specifications: 'its specifications', category: 'its category', availability: 'when it is available', prices: 'what a size or colour costs', offer: 'its name, price or photos on this website' }
export function whyWords(reason: string | null | undefined): string {
  const parts = (reason ?? '').split(',').map((r) => WORDS[r]).filter(Boolean)
  if (!parts.length) return 'something about it'
  return parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`
}

type Row = { title: string; priceUsd: Prisma.Decimal | null; imageKeys: string[]; live: boolean; needsApproval: boolean }
const event = (db: Db, websiteId: string, productId: number, kind: OfferEventKind, shown: Shown, by: string, reason?: string) =>
  db.websiteOfferEvent.create({ data: { websiteId, productId, kind, shown: shown as unknown as Prisma.InputJsonObject, by, reason: reason ?? null } })

/**
 * Writes what one website shows for one product, with the record of it. `approver`: the owner or a manager is saving, so
 * what they save is approved. Anybody else may take a product off, or leave it exactly as it is; a change of theirs to a
 * product on show is kept but waits, off the website, for an approver.
 */
export async function recordOffer(db: Db, websiteId: string, offer: SiteOffer, by: string, approver: boolean, kind: 'APPROVED' | 'ROLLED_BACK' = 'APPROVED'): Promise<{ live: boolean; needsApproval: boolean }> {
  const { productId } = offer, where = { websiteId_productId: { websiteId, productId } }
  const was: Row | null = await db.websiteOffer.findUnique({ where, select: { title: true, priceUsd: true, imageKeys: true, live: true, needsApproval: true } })
  const before = was && content({ ...was, priceUsd: was.priceUsd === null ? null : Number(was.priceUsd) }), now = content(offer)
  const put = (data: { live: boolean; needsApproval: boolean; approvedAt?: Date; approvedBy?: string }) =>
    db.websiteOffer.upsert({ where, create: { websiteId, productId, ...now, ...data, updatedBy: by }, update: { ...now, ...data, updatedBy: by } })
  if (!offer.live) {
    await put({ live: false, needsApproval: false })
    if (was?.live || was?.needsApproval) await event(db, websiteId, productId, 'WITHDRAWN', now, by)
    return { live: false, needsApproval: false }
  }
  if (!approver) {
    if (was?.live && same(before, now)) return { live: true, needsApproval: false } // nothing changed
    if (was?.needsApproval && same(before, now)) return { live: false, needsApproval: true } // waiting already, for this very content
    await put({ live: false, needsApproval: true })
    await event(db, websiteId, productId, 'NEEDS_APPROVAL', now, by, 'offer')
    return { live: false, needsApproval: true }
  }
  const facts = await db.product.findUnique({ where: { id: productId }, select: FACTS_WITH_PRICES })
  const shown: Shown = { ...now, facts: JSON.parse(JSON.stringify(facts ? factsOf(facts) : {})) }
  // Saving again with nothing changed is not a new approval. An offer on show from before approvals were kept has no
  // history to compare with: it counts as approved as it is, until its own content changes.
  const last = was?.live ? await db.websiteOfferEvent.findFirst({ where: { websiteId, productId }, orderBy: { id: 'desc' }, select: { kind: true, shown: true } }) : null
  const unchanged = kind === 'APPROVED' && !!was?.live && !was.needsApproval && same(before, now) && (!last || ((last.kind === 'APPROVED' || last.kind === 'ROLLED_BACK') && same(last.shown, JSON.parse(JSON.stringify(shown)))))
  if (unchanged) return { live: true, needsApproval: false }
  // ZP-1331: what the owner asks of this category, for what this website would show.
  await needCategoryChecks(db, productId, now)
  await put({ live: true, needsApproval: false, approvedAt: new Date(), approvedBy: by })
  await event(db, websiteId, productId, kind, shown, by)
  return { live: true, needsApproval: false }
}

export interface OfferEvent { id: number; kind: OfferEventKind; at: string; by: string; title: string; priceUsd: number | null; imageKeys: string[]; words: string; canGoBack: boolean }

const KIND_WORDS: Record<OfferEventKind, string> = { APPROVED: 'Put on show', ROLLED_BACK: 'Put back as it was before', WITHDRAWN: 'Taken off', NEEDS_APPROVAL: 'Taken off until you look' }
const readShown = (v: unknown): Shown => {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
  return { title: typeof o.title === 'string' ? o.title : '', priceUsd: o.priceUsd === null || o.priceUsd === undefined ? null : Number(o.priceUsd), imageKeys: Array.isArray(o.imageKeys) ? o.imageKeys.filter((k): k is string => typeof k === 'string') : [] }
}

/** What happened to one product on one website, newest first. */
export async function offerEvents(db: Db, websiteId: string, productId: number, take = 30): Promise<OfferEvent[]> {
  const rows = await db.websiteOfferEvent.findMany({ where: { websiteId, productId }, orderBy: { id: 'desc' }, take })
  return rows.map((r) => {
    const shown = readShown(r.shown), kind = r.kind as OfferEventKind
    return { id: r.id, kind, at: r.at.toISOString(), by: r.by, ...shown, words: kind === 'NEEDS_APPROVAL' ? `${KIND_WORDS[kind]}: ${r.by} changed ${whyWords(r.reason)}` : KIND_WORDS[kind], canGoBack: (kind === 'APPROVED' || kind === 'ROLLED_BACK') && shown.imageKeys.length > 0 }
  })
}

/** What an earlier approval showed, to put back. Null when that record is not one of this product on this website, or was not an approval. */
export async function approvedBefore(db: Db, websiteId: string, productId: number, eventId: number): Promise<Shown | null> {
  const r = await db.websiteOfferEvent.findFirst({ where: { id: eventId, websiteId, productId, kind: { in: ['APPROVED', 'ROLLED_BACK'] } }, select: { shown: true } })
  return r ? readShown(r.shown) : null
}

/** Why each waiting product was taken off, by product id. */
export async function waitingReasons(db: Db, websiteId: string, productIds: number[]): Promise<Map<number, { words: string; by: string; at: string; now: string[] }>> {
  if (!productIds.length) return new Map()
  const facts = new Map((await db.product.findMany({ where: { id: { in: productIds } }, select: { id: true, publicDescription: true, sizes: true, colours: true } })).map((p) => [p.id, p]))
  // What the changed details are now, where one line can say it.
  const now = (id: number, reason: string | null) => (reason ?? '').split(',').flatMap((r) => { const f = facts.get(id); const v = r === 'sizes' ? f?.sizes : r === 'colours' ? f?.colours : r === 'description' ? f?.publicDescription : undefined; return v === undefined ? [] : [`${r === 'sizes' ? 'Sizes' : r === 'colours' ? 'Colours' : 'Description'} now: ${v?.trim() ? (v.length > 120 ? `${v.slice(0, 120)}…` : v) : 'none'}`] })
  const rows = await db.websiteOfferEvent.findMany({ where: { websiteId, productId: { in: productIds }, kind: 'NEEDS_APPROVAL' }, orderBy: { id: 'asc' }, select: { productId: true, reason: true, by: true, at: true } })
  return new Map(rows.map((r) => [r.productId, { words: whyWords(r.reason), by: r.by, at: r.at.toISOString(), now: now(r.productId, r.reason) }]))
}
