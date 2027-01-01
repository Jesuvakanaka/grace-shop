// ZP-975: the owner's screens for a business's websites. Server only. A single-shop server has none.
import { connection } from 'next/server'
import type { Prisma, PrismaClient } from '@prisma/client'
import { currentBusiness, multiBusiness, type SiteOffer, type Website, type WebsitePatch } from '@/lib/business-context'
import { needDesign } from '@/lib/plans/usage'
import { readSettingsAs, readSiteSettings, updateSiteSettings } from '@/lib/site-settings/db'
import { getImageStorage } from '@/lib/storage/images'
import { compareGalleryImages, imageKeyFromImageUrl, publicPriceUsd } from '@/lib/storefront-model'
import { ensurePrimaryImage, publishProduct } from '@/lib/storefront-model/db'
import { WebsiteError } from '@/lib/website/http'
import { describeMissing } from '@/lib/website/labels'
import { revalidateStorefront } from '@/lib/website/revalidate'
import { approvedBefore, offerEvents, waitingReasons, type OfferEvent, heldRevision, revisions, STALE } from './approval'
import { readOwnDetails, type OwnDetailsPatch } from './own-details'
import { needPlaceOn } from '@/lib/plans/usage'
import { recordOffer } from './approval'
import { brandOf, readOffers, readWebsites, writeWebsite } from './store'
import { costsNothing, readCounts, variantLabel } from './variants'

export const PAGE_SIZE = 50

/** For pages: whether this back office has the websites screens. On a single-shop server the page stays prebuilt. */
export async function hasWebsites(): Promise<boolean> {
  if (!multiBusiness()) return false
  await connection()
  return !!currentBusiness()?.websites
}

/** This business's websites. */
export async function myWebsites(db: PrismaClient): Promise<Website[]> {
  const hosts = currentBusiness()?.websites
  if (!hosts) throw new WebsiteError(404, 'Not found')
  return readWebsites(db, hosts)
}

export async function websiteById(db: PrismaClient, siteId: string): Promise<Website> {
  const site = (await myWebsites(db)).find((w) => w.id === siteId)
  if (!site) throw new WebsiteError(404, 'Website not found')
  return site
}

/** A photo must be in this business's own storage. */
export async function needPictures(keys: string[], field: string): Promise<void> {
  const storage = getImageStorage()
  const there = await Promise.all(keys.map((k) => storage.exists(k)))
  if (there.includes(false)) throw new WebsiteError(400, 'Upload the picture again.', { fieldErrors: { [field]: 'Upload the picture again.' } })
}

const PUBLISHED = { published: true, slug: { not: null }, category: { is: { published: true } } } satisfies Prisma.ProductWhereInput

const withNumber = async (db: PrismaClient, w: Website): Promise<Website> =>
  w.whatsappNumber ? w : { ...w, whatsappNumber: (await readSiteSettings(db)).whatsappNumber }

export async function listWebsites(db: PrismaClient): Promise<(Website & { showing: number })[]> {
  return Promise.all(
    (await myWebsites(db)).map(async (w) => {
      // ZP-981: counted in the database; the offers themselves are not read for a number.
      return { ...(await withNumber(db, w)), showing: await db.product.count({ where: { ...PUBLISHED, ...(w.wholeCatalogue ? {} : { websiteOffers: { some: { websiteId: w.id, live: true } } }) } }) }
    }),
  )
}

export async function saveWebsite(db: PrismaClient, siteId: string, patch: WebsitePatch, username: string): Promise<Website> {
  const site = await websiteById(db, siteId)
  if (patch.design) await needDesign(db, siteId, patch.design)
  if (patch.logoKey) await needPictures([patch.logoKey], 'logoKey')
  const { whatsappNumber, ...own } = patch
  if (site.wholeCatalogue) {
    // Its number is the business's own, the one in Site settings.
    if (whatsappNumber) await updateSiteSettings(db, { whatsappNumber }, username)
    await writeWebsite(db, siteId, own, username)
  } else await writeWebsite(db, siteId, patch, username)
  revalidateStorefront()
  return withNumber(db, await websiteById(db, siteId))
}

/** The website's own details, and what the business's Site settings would show there instead. */
export async function ownDetailsOf(db: PrismaClient, siteId: string) {
  const site = await websiteById(db, siteId), shop = await readSettingsAs(db, brandOf(site))
  return { site: await withNumber(db, site), shop: { ...shop, ...(site.whatsappNumber ? { phone: site.whatsappNumber } : {}) } }
}

/** Only the groups that are sent change. */
export async function saveOwnDetails(db: PrismaClient, siteId: string, patch: OwnDetailsPatch, username: string) {
  const site = await websiteById(db, siteId)
  if (site.wholeCatalogue) throw new WebsiteError(400, 'This is your only website. Change these details in Site settings.')
  const picture = patch.story?.aboutImageKey
  if (picture && picture !== site.own.story?.aboutImageKey) await needPictures([picture], 'aboutImageKey')
  await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1 FROM "Website" WHERE id = ${siteId} FOR UPDATE`
    const { ownDetails } = await tx.website.findUniqueOrThrow({ where: { id: siteId }, select: { ownDetails: true } })
    const next = Object.fromEntries(Object.entries({ ...readOwnDetails(ownDetails), ...patch }).filter(([, v]) => v))
    await tx.website.update({ where: { id: siteId }, data: { ownDetails: next as Prisma.InputJsonObject, updatedBy: username } })
  })
  revalidateStorefront()
  return ownDetailsOf(db, siteId)
}

/** A product as the owner sees it for one website. Never carries cost. */
export interface WebsiteProduct {
  id: number
  itemNumber: string
  name: string
  stock: number
  /** Published with a published category. A website shows it only then. */
  ready: boolean
  /** Why no website can show it yet, in the owner's words; null when one can. */
  needs: string | null
  /** The product's own photos, and any this website already uses. */
  photoKeys: string[]
  /** What this website shows, or null when it was never set: then `start` holds the product's own details. */
  offer: SiteOffer | null
  start: Pick<SiteOffer, 'title' | 'priceUsd' | 'imageKeys'>
  /** ZP-1331: taken off this website until the owner or a manager looks: what changed, who changed it and when. */
  waiting?: { words: string; by: string; at: string; now?: string[] }
  /** ZP-1331: what exactly is looked at now (approval.ts, revisionOf). A yes sends it back and counts only while it is still so. */
  seen?: string
}

const SELECT = {
  id: true, itemNumber: true, productName: true, publicName: true, currentQuantity: true, published: true, publishedAt: true, slug: true, priceDisplay: true, sellingPriceUsd: true, imageUrl: true,
  category: { select: { name: true, published: true } },
  images: { select: { id: true, imageKey: true, sortOrder: true, isPrimary: true } },
} satisfies Prisma.ProductSelect

/** A product that was never published is published when a website first shows it. One the owner hid stays hidden. */
function whatItNeeds(p: { published: boolean; publishedAt: Date | null; category: { name: string; published: boolean } | null }, photos: number): string | null {
  if (!p.category) return 'Choose a category for this product first.'
  if (!p.category.published) return `Its category, ${p.category.name}, is hidden. Show the category first.`
  if (!photos) return 'Add a photo to this product first.'
  return p.published || !p.publishedAt ? null : 'You hid this product from every website. Publish it again first.'
}

function toWebsiteProduct(p: Prisma.ProductGetPayload<{ select: typeof SELECT }>, offer: SiteOffer | null): WebsiteProduct {
  const gallery = [...p.images].sort(compareGalleryImages).map((i) => i.imageKey)
  const main = imageKeyFromImageUrl(p.imageUrl)
  const own = gallery.length ? gallery : main ? [main] : []
  const price = publicPriceUsd(p)
  return {
    id: p.id, itemNumber: p.itemNumber, name: p.publicName ?? p.productName, stock: p.currentQuantity,
    ready: p.published && !!p.slug && !!p.category?.published, needs: whatItNeeds(p, own.length),
    photoKeys: [...new Set([...own, ...(offer?.imageKeys ?? [])])],
    offer, start: { title: p.publicName ?? p.productName, priceUsd: price, imageKeys: own },
  }
}

export async function listWebsiteProducts(root: PrismaClient, siteId: string, o: { q: string; page: number; showing: boolean; waiting?: boolean }) {
  const site = await withNumber(root, await websiteById(root, siteId))
  if (site.wholeCatalogue) return { site, products: [], total: 0, pageSize: PAGE_SIZE, waiting: 0 }
  // ZP-1331: everything a row shows, and the value a yes to it carries, is read at one moment. A change made while this
  // list loads is either in all of it or in none of it, so nobody can say yes to a price they did not see.
  return root.$transaction((db) => listProductsAt(db, site, siteId, o), { isolationLevel: 'RepeatableRead' })
}
export async function listProductsAt(db: Prisma.TransactionClient, site: Website, siteId: string, o: { q: string; page: number; showing: boolean; waiting?: boolean }) {
  // ZP-981: the database does the searching, filtering and counting, and only the offers of the products on this page are
  // read (with their photos). Before, every offer of the website was read for every page.
  const text = { contains: o.q, mode: 'insensitive' as const }
  const onSite = (offer: Prisma.WebsiteOfferWhereInput): Prisma.ProductWhereInput => ({ websiteOffers: { some: { websiteId: siteId, ...offer } } })
  const where: Prisma.ProductWhereInput = {
    AND: [
      o.q ? { OR: [{ productName: text }, { publicName: text }, { itemNumber: text }, onSite({ title: text })] } : {},
      o.showing ? { ...PUBLISHED, ...onSite({ live: true }) } : {},
      o.waiting ? onSite({ needsApproval: true }) : {},
    ],
  }
  const [total, rows, waitingCount] = await Promise.all([
    db.product.count({ where }),
    db.product.findMany({ where, select: SELECT, orderBy: { id: 'desc' }, skip: (o.page - 1) * PAGE_SIZE, take: PAGE_SIZE }),
    db.websiteOffer.count({ where: { websiteId: siteId, needsApproval: true } }),
  ])
  const offers = new Map((await readOffers(db, siteId, { productId: { in: rows.map((p) => p.id) } })).map((x) => [x.productId, x]))
  const [why, seen] = await Promise.all([waitingReasons(db, siteId, rows.map((p) => p.id).filter((id) => offers.get(id)?.needsApproval)), revisions(db, siteId, rows.map((p) => p.id), offers)])
  return { site, products: rows.map((p) => ({ ...toWebsiteProduct(p, offers.get(p.id) ?? null), seen: seen.get(p.id), ...(why.has(p.id) ? { waiting: why.get(p.id) } : {}) })), total, pageSize: PAGE_SIZE, waiting: waitingCount }
}

/** Set what one website shows for one product. The product itself, its stock and the other websites do not change. */
/** `approver`: the owner or a manager, whose saving is the approval. Anybody else's change to a product on show waits for one (approval.ts). */
/** `o.seen`: what the approver looked at (WebsiteProduct.seen). The yes counts only while the offer and the product are still exactly that; a product that waits cannot be shown without it. `o.stored`: show what is stored, as in a yes to many at once. */
export async function saveOffer(db: PrismaClient, siteId: string, given: SiteOffer, username: string, approver = true, kind: 'APPROVED' | 'ROLLED_BACK' = 'APPROVED', o: { seen?: string; stored?: boolean } = {}): Promise<WebsiteProduct> {
  let offer = given
  const site = await websiteById(db, siteId)
  if (site.wholeCatalogue) throw new WebsiteError(400, 'This website shows your products as they are. Change them in Products.')
  const read = () => db.product.findUnique({ where: { id: offer.productId }, select: SELECT })
  const product = await read()
  if (!product) throw new WebsiteError(404, 'Product not found')
  const before = toWebsiteProduct(product, null)
  if (offer.live && before.needs) throw new WebsiteError(409, before.needs)
  // ZP-981/982: with this website's own price, no size or colour may end at nothing or less.
  if (offer.priceUsd !== null) {
    const free = costsNothing(offer.priceUsd, await readCounts(db, offer.productId))
    if (free) { const m = `With this price ${variantLabel(free)} would cost nothing or less, because it costs $${Math.abs(free.priceDiffUsd!)} less than the product. Give this website a higher price.`; throw new WebsiteError(400, m, { fieldErrors: { priceUsd: m } }) }
  }
  // Photos already in use are not checked again, so a product can always be taken off.
  const used = (await readOffers(db, siteId, { productId: offer.productId }))[0]?.imageKeys ?? []
  await needPictures(offer.imageKeys.filter((k) => !used.includes(k)), 'imageKeys')
  const now = await db.$transaction(async (tx) => {
    // Every save holds the product and then this website's offer, in that order, before it writes: taking off as well.
    // A save that wrote the offer first and needed the product afterwards could wait in a ring with somebody's yes, and
    // the database then ended one of the two with an error nobody could read (found with separate sign-ins, 1 Jan 2027).
    const held = await heldRevision(tx, siteId, offer.productId)
    if (offer.live && approver) {
      if (o.seen === undefined ? held.needsApproval : held.rev !== o.seen) throw new WebsiteError(409, STALE)
      if (o.stored && held.stored) offer = { ...offer, ...held.stored }
      await needPlaceOn(tx, siteId, offer.productId)
    }
    const now = await recordOffer(tx, siteId, offer, username, approver, kind)
    if (now.live && !before.ready) {
      await ensurePrimaryImage(tx, offer.productId) // a picture from before galleries counts as its photo
      const r = await publishProduct(tx, offer.productId, { publish: true })
      if (!r.ok) throw new WebsiteError(409, `${describeMissing(r.missing)} first.`)
    }
    return now
  })
  revalidateStorefront()
  // ZP-1331: what goes back to the screen is read at one moment too: the offer as it is stored now, the product, and the value a later yes carries.
  return db.$transaction(async (tx) => {
    const id = offer.productId, stored = (await readOffers(tx, siteId, { productId: id }))[0] ?? { ...offer, ...now }
    const why = stored.needsApproval ? (await waitingReasons(tx, siteId, [id])).get(id) : undefined
    return { ...toWebsiteProduct((await tx.product.findUnique({ where: { id }, select: SELECT })) ?? product, stored), seen: (await revisions(tx, siteId, [id], new Map([[id, stored]]))).get(id), ...(why ? { waiting: why } : {}) }
  }, { isolationLevel: 'RepeatableRead' })
}

export type ApprovalResult = { id: number; name: string; ok: true } | { id: number; name: string; ok: false; reason: string; stale?: true }

/** Puts back on show each waiting product that can be shown, and says for each of the others why it cannot. One at a time, so one that is blocked stops no other. */
export async function approveWaiting(db: PrismaClient, siteId: string, items: { id: number; seen: string }[], username: string): Promise<ApprovalResult[]> {
  await websiteById(db, siteId)
  const offers = new Map((await readOffers(db, siteId, { productId: { in: items.map((i) => i.id) } })).map((o) => [o.productId, o])), out: ApprovalResult[] = []
  for (const { id, seen } of [...new Map(items.map((i) => [i.id, i])).values()]) {
    const offer = offers.get(id), product = await db.product.findUnique({ where: { id }, select: SELECT })
    const name = offer?.title ?? product?.publicName ?? product?.productName ?? `Product ${id}`
    if (!product || !offer) { out.push({ id, name, ok: false, reason: 'It is not on this website.' }); continue }
    if (!offer.needsApproval) { out.push({ id, name, ok: false, reason: offer.live ? 'It is on show already.' : 'It was taken off, not waiting. Open it to show it.' }); continue }
    try {
      await saveOffer(db, siteId, { productId: id, title: offer.title, priceUsd: offer.priceUsd, imageKeys: offer.imageKeys, live: true }, username, true, 'APPROVED', { seen, stored: true })
      out.push({ id, name, ok: true })
    } catch (e) {
      if (!(e instanceof WebsiteError)) throw e
      out.push({ id, name, ok: false, reason: e.message, ...(e.message === STALE ? { stale: true as const } : {}) })
    }
  }
  return out
}

/** What happened to one product on this website, newest first. */
export async function offerHistory(db: PrismaClient, siteId: string, productId: number): Promise<OfferEvent[]> {
  await websiteById(db, siteId)
  return offerEvents(db, siteId, productId)
}

/** Shows the product again exactly as an earlier approval had it: that name, price and photos. The product's own details are as they are today. */
export async function goBackTo(db: PrismaClient, siteId: string, productId: number, eventId: number, username: string, seen?: string): Promise<WebsiteProduct> {
  await websiteById(db, siteId)
  const shown = await approvedBefore(db, siteId, productId, eventId)
  if (!shown || !shown.imageKeys.length) throw new WebsiteError(404, 'That earlier state is not there any more.')
  const storage = getImageStorage(), there = await Promise.all(shown.imageKeys.map((k) => storage.exists(k)))
  if (there.includes(false)) throw new WebsiteError(409, 'A photo from then is not in your photos any more, so it cannot be put back as it was.')
  return saveOffer(db, siteId, { productId, title: shown.title, priceUsd: shown.priceUsd, imageKeys: shown.imageKeys, live: true }, username, true, 'ROLLED_BACK', { seen })
}
