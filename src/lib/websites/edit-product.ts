import { createHash } from 'node:crypto'
// ZP-975: change a product and where it is shown, in one step. Server only.
// A website follows the product's name, price and photos until the owner gives it its own.
import { costsNothing, countedTotal, countsOf, isCounted, sameCounts, stillFits, variantLabel, writeCounts, type VariantCount } from './variants'
import { finishedOptions, finishedText, splitOptions } from '@/lib/storefront/product-enquiry'
import { Prisma, type PrismaClient } from '@prisma/client'
import type { SiteOffer } from '@/lib/business-context'
import { lockLedger } from '@/lib/ledger-write'
import { moveStock } from '@/lib/stock'
import { readSpecs, type ProductSpecs } from '@/lib/storefront-model/specs'
import { imageUrlForKey } from '@/lib/storage/keys'
import { compareGalleryImages, publicPriceUsd } from '@/lib/storefront-model'
import { ensurePrimaryImage, publishProduct } from '@/lib/storefront-model/db'
import { WebsiteError } from '@/lib/website/http'
import { describeMissing } from '@/lib/website/labels'
import { revalidateStorefront } from '@/lib/website/revalidate'
import { addProductChoices, categoryFor, fieldError, shownOn, type AddedProduct, type AddProductChoices, fittedCounts } from './add-product'
import { asApprover } from './approval'
import { myWebsites, needPictures } from './service'
import { writeOffer } from './store'
import type { EditedWebsiteProduct } from './validate'

export interface ProductToEdit extends AddProductChoices {
  /** Never sold or reviewed, so it can go for good. */
  canDelete: boolean
  product: {
    id: number; itemNumber: string; name: string; imageKeys: string[]; priceUsd: number | null; hidePrice: boolean; quantity: number
    categoryId: number | null; websiteIds: string[]; description: string; sizes: string; colours: string; sizesOut: string[]; coloursOut: string[]; costUsd: number | null; specs: ProductSpecs | null
    /** ZP-981: how many of each size and colour; empty when the product is counted as one number. */
    variants: VariantCount[]
    /** ZP-1331: what each website has for it now, sent back with the save (see offerSeen). */
    offersWas: Record<string, string>
    /** Websites where somebody's change waits for a yes. Saving as the owner or a manager is that yes. */
    waiting: string[]
    /** What a website shows differently from the product. */
    own: { websiteId: string; title: string | null; price: { usd: number | null } | null; photos: boolean; imageKeys: string[] }[]
  }
}

/**
 * ZP-1331: what one website has for this product, as one value: name, price, photos, on show or not, waiting or not. The
 * form carries it from when it was opened to the save; the save compares it under the lock. So a save can never put on show,
 * take off or approve something on a website that its person did not have in front of them.
 */
const NO_OFFER = 'none'
const offerSeen = (o: { title: string; priceUsd: unknown; imageKeys: string[]; live: boolean; needsApproval: boolean } | undefined): string =>
  o ? createHash('sha256').update(JSON.stringify([o.title, o.priceUsd === null ? null : Number(o.priceUsd), o.imageKeys, o.live, o.needsApproval])).digest('hex').slice(0, 20) : NO_OFFER
const read = async (db: Pick<PrismaClient, 'product'>, id: number) => {
  const p = await db.product.findUnique({ where: { id }, include: { images: true, websiteOffers: true, variants: { orderBy: { id: 'asc' } } } })
  if (!p) throw new WebsiteError(404, 'Product not found')
  const offers: SiteOffer[] = p.websiteOffers.map((o) => ({ productId: id, title: o.title, priceUsd: o.priceUsd === null ? null : Number(o.priceUsd), imageKeys: o.imageKeys, live: o.live }))
  return { p, base: { title: p.publicName ?? p.productName, priceUsd: publicPriceUsd(p), imageKeys: [...p.images].sort(compareGalleryImages).map((i) => i.imageKey) }, offers: new Map(offers.map((o, i) => [p.websiteOffers[i].websiteId, o])), seen: new Map(p.websiteOffers.map((o) => [o.websiteId, offerSeen(o)])) }
}
/** The form shows cents; an older amount with more decimals stays as it is until it is changed. */
const unlessSame = (old: number, typed: number) => (Math.round(old * 100) === Math.round(typed * 100) ? old : typed)
const same = (a: string[], b: string[]) => a.length === b.length && a.every((k, i) => k === b[i])

export async function productToEdit(db: PrismaClient, id: number): Promise<ProductToEdit> {
  const websites = await myWebsites(db)
  const choices = await addProductChoices(db)
  await ensurePrimaryImage(db, id).catch(() => { throw new WebsiteError(404, 'Product not found') }) // a picture from before galleries
  const { p, base, offers, seen } = await read(db, id)
  // Taken off until somebody approves it: still ticked, so that saving as the owner puts it back.
  const waiting = new Set(p.websiteOffers.filter((o) => o.needsApproval).map((o) => o.websiteId))
  if (p.categoryId && !choices.categories.some((c) => c.id === p.categoryId)) {
    const c = await db.category.findUnique({ where: { id: p.categoryId }, select: { id: true, name: true } })
    if (c) choices.categories.push({ id: c.id, name: `${c.name} (hidden)` })
  }
  return {
    ...choices,
    canDelete: !(await hasHistory(db, id)),
    product: {
      id, itemNumber: p.itemNumber, name: base.title, imageKeys: base.imageKeys, priceUsd: p.sellingPriceUsd > 0 ? p.sellingPriceUsd : null,
      hidePrice: p.priceDisplay === 'ASK_FOR_PRICE', quantity: p.currentQuantity, categoryId: p.categoryId, description: p.publicDescription ?? '', sizes: p.sizes ?? '', colours: p.colours ?? '', sizesOut: finishedOptions(splitOptions(p.sizes), p.sizesOut), coloursOut: finishedOptions(splitOptions(p.colours), p.coloursOut),
      variants: countsOf(p.variants),
      offersWas: Object.fromEntries(websites.filter((w) => !w.wholeCatalogue).map((w) => [w.id, seen.get(w.id) ?? NO_OFFER])), waiting: [...waiting],
      costUsd: p.unitCostUsd > 0 ? p.unitCostUsd : null, specs: readSpecs(p.specs), websiteIds: p.published ? websites.filter((w) => w.wholeCatalogue || offers.get(w.id)?.live || waiting.has(w.id)).map((w) => w.id) : [],
      own: websites.flatMap((w) => {
        const o = offers.get(w.id)
        if (!o || w.wholeCatalogue) return []
        const own = { websiteId: w.id, title: o.title === base.title ? null : o.title, price: o.priceUsd === base.priceUsd ? null : { usd: o.priceUsd }, photos: !same(o.imageKeys, base.imageKeys), imageKeys: o.imageKeys }
        return own.title || own.price || own.photos ? [own] : []
      }),
    },
  }
}

/** Past sales, stock taken by them and customers' reviews must keep their product. Its opening stock and corrections may go with it. */
async function hasHistory(db: Pick<PrismaClient, 'saleItem' | 'stockMovement' | 'review'>, productId: number): Promise<boolean> {
  const found = await Promise.all([
    db.saleItem.findFirst({ where: { productId }, select: { id: true } }),
    db.stockMovement.findFirst({ where: { productId, movementType: { notIn: ['OPENING_BALANCE', 'ADJUSTMENT'] } }, select: { id: true } }),
    db.review.findFirst({ where: { productId }, select: { id: true } }),
  ])
  return found.some(Boolean)
}

/** For good: only a product added by mistake or never sold. The picture files stay, because another product may use them. */
export async function deleteProduct(db: PrismaClient, id: number): Promise<void> {
  await db.$transaction(async (tx) => {
    await lockLedger(tx) // no sale can slip in between the check and the delete
    if (!(await tx.product.findUnique({ where: { id }, select: { id: true } }))) throw new WebsiteError(404, 'Product not found')
    if (await hasHistory(tx, id)) throw new WebsiteError(409, 'This product has been sold or reviewed, so it stays in your records. You can take it off your websites instead.', { sold: true })
    await tx.stockMovement.deleteMany({ where: { productId: id } })
    await tx.product.delete({ where: { id } })
  })
  revalidateStorefront()
}

/** Off every website, with everything else kept. */
export async function hideProduct(db: PrismaClient, id: number, username: string): Promise<void> {
  const websites = await myWebsites(db)
  await db.$transaction(async (tx) => {
    const p = await tx.product.findUnique({ where: { id }, select: { published: true } })
    if (!p) throw new WebsiteError(404, 'Product not found')
    for (const o of await tx.websiteOffer.findMany({ where: { productId: id, OR: [{ live: true }, { needsApproval: true }] } })) await writeOffer(tx, o.websiteId, { productId: id, title: o.title, priceUsd: o.priceUsd === null ? null : Number(o.priceUsd), imageKeys: o.imageKeys, live: false }, username)
    if (p.published && websites.some((w) => w.wholeCatalogue)) await publishProduct(tx, id, { publish: false })
  })
  revalidateStorefront()
}

/** `approver`: the owner or a manager is saving, so the websites keep showing the product as it now is. From anybody else, a change
 *  to a product on show takes it off those websites until an approver has looked (src/lib/websites/approval.ts). */
export async function editProduct(db: PrismaClient, id: number, e: EditedWebsiteProduct, username: string, approver = true): Promise<AddedProduct> {
  const websites = await myWebsites(db)
  if (!e.websiteIds.every((x) => websites.some((w) => w.id === x))) throw fieldError(400, 'websiteIds', 'One of these websites is not there any more. Choose again.')
  const before = await read(db, id)
  // ZP-981: counted by size and colour: the quantity is the sum. Counts that no longer fit the sizes (changed by a form
  // that sent no counts) are dropped, and the product is one number again.
  const coloursNow = e.colours ?? before.p.colours
  const counts = e.variants === undefined ? (stillFits(before.p.variants, e.sizes, coloursNow) ? null : []) : fittedCounts(e.variants, e.sizes, coloursNow, e.hidePrice ? null : e.priceUsd)
  await needPictures(e.imageKeys.filter((k) => !before.base.imageKeys.includes(k)), 'imageKeys')
  // Its category may be hidden for now: the product keeps it, and shows again when the category does.
  const keeps = !e.newCategory && e.categoryId === before.p.categoryId
  const categoryId = keeps ? e.categoryId : await categoryFor(db, e)
  const itemNumber = await db.$transaction(async (tx) => {
    await lockLedger(tx)
    if (approver) await asApprover(tx, username)
    await tx.$queryRaw`SELECT id FROM "Product" WHERE id = ${id} FOR UPDATE`
    await tx.$queryRaw`SELECT "productId" FROM "WebsiteOffer" WHERE "productId" = ${id} FOR UPDATE`
    const { p, base, offers, seen } = await read(tx, id)
    // ZP-1331: each website must still have exactly what this person had in front of them. Otherwise nothing is written.
    const moved = websites.filter((w) => !w.wholeCatalogue && (e.offersWas?.[w.id] ?? NO_OFFER) !== (seen.get(w.id) ?? NO_OFFER))
    if (moved.length) throw fieldError(409, 'websiteIds', `What ${new Intl.ListFormat('en').format(moved.map((w) => w.name))} ${moved.length === 1 ? 'shows' : 'show'} for this product changed while you were here. Nothing was saved. Open the product again and look at the websites. What you typed is kept.`, { websitesChanged: moved.map((w) => w.id) })
    // ZP-981: the counts by size are read here, under the lock. What this person did not change is not written: whatever
    // is newer stays. What they did change is written only over exactly what they saw; otherwise they are told and look again.
    const kept = countsOf(p.variants), sold = (to: number) => `The stock changed to ${to} while you were here, perhaps by a sale. Check the number again.`
    const nowCounts = { quantity: p.currentQuantity, variants: kept }
    let write: VariantCount[] | null = null, target = e.quantity
    if (counts) {
      const touched = !sameCounts(counts, e.variantsWas ?? kept)
      if (!touched) target = isCounted(counts) || isCounted(kept) ? e.stockWas : e.quantity // counts nobody touched say nothing new about the stock
      else {
        if (!e.variantsWas && kept.length) throw fieldError(409, 'variants', 'Open the product again to change how many you have of each one.', nowCounts)
        if (e.variantsWas && !sameCounts(e.variantsWas, kept)) throw fieldError(409, 'variants', 'The sizes and colours were counted again while you were here. Look at the numbers as they are now, then change them.', nowCounts)
        if (isCounted(counts)) {
          const numbersTouched = !sameCounts(counts.map(({ size, colour, quantity }) => ({ size, colour, quantity })), (e.variantsWas ?? kept).map(({ size, colour, quantity }) => ({ size, colour, quantity })))
          if (numbersTouched && p.currentQuantity !== e.stockWas) throw fieldError(409, 'variants', sold(p.currentQuantity), nowCounts)
          target = numbersTouched ? countedTotal(counts) : e.stockWas
        }
        write = counts
      }
    } else if (isCounted(kept)) target = e.stockWas // counted by size, and this form sent no counts: the stock is not its to set
    if (target !== e.stockWas) {
      if (p.currentQuantity !== e.stockWas) throw fieldError(409, 'quantity', sold(p.currentQuantity), { quantity: p.currentQuantity })
      await moveStock(tx, { productId: id, movementDate: new Date(), movementType: 'ADJUSTMENT', quantity: 0, targetQuantity: target, notes: `Stock set to ${target} when changing the product`, createdBy: username })
    }
    await tx.product.update({
      where: { id },
      data: {
        ...(e.name === base.title ? {} : { productName: e.name, ...(p.publicName === null ? {} : { publicName: e.name }) }),
        sellingPriceUsd: unlessSame(p.sellingPriceUsd, e.priceUsd ?? 0), priceDisplay: e.hidePrice ? 'ASK_FOR_PRICE' : 'SHOW_PRICE', unitCostUsd: unlessSame(p.unitCostUsd, e.costUsd ?? 0),
        categoryId, publicDescription: e.description || null, sizes: e.sizes || null, ...(e.colours === undefined ? {} : { colours: e.colours || null }),
        // ZP-981: a size that is no longer offered cannot stay "finished".
        sizesOut: finishedText(e.sizes, e.sizesOut ?? p.sizesOut), coloursOut: finishedText(e.colours ?? p.colours, e.coloursOut ?? p.coloursOut), ...(e.specs === undefined ? {} : { specs: e.specs ? { ...e.specs } : Prisma.DbNull }), updatedBy: username, ...(e.imageKeys.length ? {} : { imageUrl: null }),
      },
    })
    if (write) await writeCounts(tx, id, write)
    // ZP-981/982: a website with its own lower price: no size or colour may end at nothing or less there either.
    for (const o of p.websiteOffers) {
      const own = o.priceUsd === null ? null : Number(o.priceUsd), free = own === null || own === base.priceUsd ? undefined : costsNothing(own, write ?? kept)
      if (free) throw fieldError(400, 'variants', `${variantLabel(free)} would cost nothing or less on ${websites.find((w) => w.id === o.websiteId)?.name ?? 'one of your websites'}, which sells this for $${own}. Change what you typed, or that website's price.`)
    }
    if (!same(e.imageKeys, base.imageKeys)) {
      await tx.productImage.deleteMany({ where: { productId: id, imageKey: { notIn: e.imageKeys } } })
      await tx.productImage.updateMany({ where: { productId: id }, data: { isPrimary: false } })
      for (const [i, imageKey] of e.imageKeys.entries()) {
        await tx.productImage.upsert({ where: { productId_imageKey: { productId: id, imageKey } }, create: { productId: id, imageKey, sortOrder: i, isPrimary: i === 0 }, update: { sortOrder: i, isPrimary: i === 0 } })
      }
      if (e.imageKeys.length) await tx.product.update({ where: { id }, data: { imageUrl: imageUrlForKey(e.imageKeys[0]) } })
    }
    const now = { title: e.name, priceUsd: e.hidePrice ? null : e.priceUsd, imageKeys: e.imageKeys }
    for (const w of websites) {
      if (w.wholeCatalogue) continue
      const o = offers.get(w.id)
      // Hidden before and not shown now: which websites had it is remembered for when it is published again.
      const live = e.websiteIds.length || p.published ? e.websiteIds.includes(w.id) : !!o?.live
      if (!o && !live) continue
      const next: SiteOffer = !o ? { productId: id, ...now, live } : {
        productId: id, live, title: o.title === base.title ? now.title : o.title, priceUsd: o.priceUsd === base.priceUsd ? now.priceUsd : o.priceUsd,
        imageKeys: same(o.imageKeys, base.imageKeys) && now.imageKeys.length ? now.imageKeys : o.imageKeys,
      }
      await writeOffer(tx, w.id, next, username, approver)
    }
    if (e.websiteIds.length) {
      const r = await publishProduct(tx, id, { publish: true })
      if (!r.ok) throw new WebsiteError(400, `${describeMissing(r.missing)} first.`)
    } else if (p.published && websites.some((w) => w.wholeCatalogue)) await publishProduct(tx, id, { publish: false })
    return p.itemNumber
  })
  revalidateStorefront()
  return { id, itemNumber, shownOn: await shownOn(db, id, websites) }
}
