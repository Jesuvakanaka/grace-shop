// ZP-975: add a product from a phone and put it on the business's websites in one step. Server only.
import { countedTotal, fitCounts, isCounted, variantLabel, withDiff, writeCounts, type VariantCount } from './variants'
import { finishedText } from '@/lib/storefront/product-enquiry'
import { Prisma, type PrismaClient } from '@prisma/client'
import type { Website } from '@/lib/business-context'
import { insertProduct } from '@/lib/products'
import { readSpecs, sameSpecs } from '@/lib/storefront-model/specs'
import { imageUrlForKey } from '@/lib/storage/keys'
import { publishProduct } from '@/lib/storefront-model/db'
import { createCategory } from '@/lib/website/categories'
import { WebsiteError } from '@/lib/website/http'
import { describeMissing } from '@/lib/website/labels'
import { revalidateStorefront } from '@/lib/website/revalidate'
import type { SiteColours } from './colours'
import { myWebsites, needPictures } from './service'
import { writeOffer } from './store'
import type { NewWebsiteProduct } from './validate'

export interface AddProductChoices {
  websites: { id: string; name: string; sells: 'fashion' | 'other'; colours: SiteColours }[]
  categories: { id: number; name: string }[]
  /** Brands and models used before, offered while typing so each is spelt one way. */
  known: { brands: string[]; models: string[] }
}
export interface AddedProduct {
  id: number
  itemNumber: string
  /** Where it is on show now. */
  shownOn: { id: string; name: string; url: string; wholeCatalogue: boolean; open: boolean }[]
}

export async function addProductChoices(db: PrismaClient): Promise<AddProductChoices> {
  const [websites, categories, specs] = await Promise.all([
    myWebsites(db),
    db.category.findMany({ where: { published: true }, select: { id: true, name: true }, orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] }),
    db.product.findMany({ where: { specs: { not: Prisma.AnyNull } }, select: { specs: true }, orderBy: { id: 'desc' }, take: 2000 }),
  ])
  const used = (k: 'brand' | 'model') => [...new Map(specs.map((s) => readSpecs(s.specs)?.[k]).filter((v): v is string => !!v).map((v) => [v.toLowerCase(), v])).values()].sort((a, b) => a.localeCompare(b)).slice(0, 200)
  return { websites: websites.map(({ id, name, sells, mainColour, background }) => ({ id, name, sells, colours: { mainColour, background } })), categories, known: { brands: used('brand'), models: used('model') } }
}

/** The counts for what the product has, or a refusal the form can show under them. */
export function fittedCounts(given: readonly VariantCount[] | undefined, sizes: string | null | undefined, colours: string | null | undefined, priceUsd: number | null): VariantCount[] {
  const r = fitCounts(given ?? [], sizes, colours)
  if (!r.ok) throw fieldError(400, 'variants', r.error)
  // A price for one size is the product's price and a difference: there must be a price, and none may end at nothing.
  const priced = r.value.filter((v) => v.priceDiffUsd)
  if (priced.length && !priceUsd) throw fieldError(400, 'variants', 'Give the product a price customers can see first. Then say which ones cost more or less.')
  const free = priced.find((v) => withDiff(priceUsd!, v.priceDiffUsd!) <= 0)
  if (free) throw fieldError(400, 'variants', `${variantLabel(free)} would cost nothing or less. Check what you typed.`)
  return r.value
}

export const fieldError = (status: number, field: string, message: string, extra = {}) => new WebsiteError(status, message, { fieldErrors: { [field]: message }, ...extra })

export async function categoryFor(db: PrismaClient, p: Pick<NewWebsiteProduct, 'newCategory' | 'categoryId'>): Promise<number | null> {
  if (p.newCategory) {
    // Typed again after a failed save, or already there: use it.
    const same = await db.category.findFirst({ where: { name: { equals: p.newCategory, mode: 'insensitive' } }, select: { id: true, published: true } })
    if (same && !same.published) throw fieldError(400, 'newCategory', 'You have this category, but it is hidden. Show it in Categories first.')
    return same?.id ?? (await createCategory(db, { name: p.newCategory, published: true })).id
  }
  if (p.categoryId === null) return null
  const there = await db.category.findUnique({ where: { id: p.categoryId }, select: { published: true } })
  if (!there?.published) throw fieldError(400, 'categoryId', 'This category is not there any more. Choose another.')
  return p.categoryId
}

/** The next free "P-0001" number. Called while holding the lock below. */
async function nextItemNumber(tx: Prisma.TransactionClient): Promise<string> {
  const [row] = await tx.$queryRaw<{ last: number | null }[]>`SELECT max(substring("itemNumber" from '^P-([0-9]{1,8})$')::int) AS last FROM "Product"`
  return `P-${String((row.last ?? 0) + 1).padStart(4, '0')}`
}

const RETRY_MINUTES = 10

/**
 * All or nothing: the product, its opening stock, its photos, and its place on each chosen website.
 * On a bad connection the owner may send the same product twice. The second time answers with the first one.
 */
export async function addProduct(db: PrismaClient, p: NewWebsiteProduct, username: string): Promise<AddedProduct> {
  const websites = await myWebsites(db)
  const chosen = websites.filter((w) => p.websiteIds.includes(w.id))
  if (chosen.length !== p.websiteIds.length) throw fieldError(400, 'websiteIds', 'One of these websites is not there any more. Choose again.')
  await needPictures(p.imageKeys, 'imageKeys')
  // ZP-981: counted by size and colour: the product's quantity is the sum.
  const counts = fittedCounts(p.variants, p.sizes, p.colours, p.hidePrice ? null : p.priceUsd)
  if (isCounted(counts)) p = { ...p, quantity: countedTotal(counts) }
  const categoryId = await categoryFor(db, p)
  const price = p.priceUsd ?? 0
  const added = await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(975, 1)` // one new product at a time in this business
    // Two versions of one phone share a name and a photo: they are different products when their details differ.
    const same = (await tx.product.findMany({
      where: { productName: p.name, imageUrl: imageUrlForKey(p.imageKeys[0]), createdBy: username, createdAt: { gt: new Date(Date.now() - RETRY_MINUTES * 60_000) } },
      select: { id: true, itemNumber: true, sellingPriceUsd: true, openingQuantity: true, specs: true },
    })).find((x) => sameSpecs(readSpecs(x.specs), p.specs ?? null))
    if (same && same.sellingPriceUsd === price && same.openingQuantity === p.quantity && (!p.itemNumber || p.itemNumber === same.itemNumber)) return same
    if (same) throw fieldError(409, 'name', 'You added a product with this name and photo a few minutes ago. Open that one to change it, or use another name.', { productId: same.id })
    if (p.itemNumber && (await tx.product.findUnique({ where: { itemNumber: p.itemNumber }, select: { id: true } }))) {
      throw fieldError(409, 'itemNumber', 'Another product has this item number. Use another, or leave it empty.')
    }
    const { id, itemNumber } = await insertProduct(tx, {
      itemNumber: p.itemNumber || (await nextItemNumber(tx)), productName: p.name, openingQuantity: p.quantity, createdBy: username,
      unitCostRmb: 0, unitCostUsd: p.costUsd ?? 0, sellingPriceUsd: price,
    })
    await tx.product.update({
      where: { id },
      data: {
        categoryId, publicDescription: p.description || null, sizes: p.sizes || null, ...(p.colours ? { colours: p.colours } : {}), sizesOut: finishedText(p.sizes, p.sizesOut), coloursOut: finishedText(p.colours, p.coloursOut), ...(p.specs ? { specs: { ...p.specs } } : {}), priceDisplay: p.hidePrice ? 'ASK_FOR_PRICE' : 'SHOW_PRICE',
        imageUrl: imageUrlForKey(p.imageKeys[0]), images: { create: p.imageKeys.map((imageKey, i) => ({ imageKey, sortOrder: i, isPrimary: i === 0 })) },
      },
    })
    await writeCounts(tx, id, counts)
    if (chosen.length) {
      const r = await publishProduct(tx, id, { publish: true })
      if (!r.ok) throw new WebsiteError(400, `${describeMissing(r.missing)} first.`)
    }
    for (const w of chosen) if (!w.wholeCatalogue) await writeOffer(tx, w.id, { productId: id, title: p.name, priceUsd: p.hidePrice ? null : p.priceUsd, imageKeys: p.imageKeys, live: true }, username)
    return { id, itemNumber }
  })
  revalidateStorefront()
  // Read back, not assumed: a repeated send may have chosen other websites than the one that was saved.
  return { ...added, shownOn: await shownOn(db, added.id, websites) }
}

/** The websites that show a product now. */
export async function shownOn(db: PrismaClient, productId: number, websites: Website[]): Promise<AddedProduct['shownOn']> {
  const { published, category, slug, websiteOffers } = await db.product.findUniqueOrThrow({ where: { id: productId }, select: { published: true, category: { select: { published: true } }, slug: true, websiteOffers: { where: { live: true }, select: { websiteId: true } } } })
  const on = published && category?.published ? websites.filter((w) => w.wholeCatalogue || websiteOffers.some((o) => o.websiteId === w.id)) : []
  return on.map((w) => ({ id: w.id, name: w.name, url: `https://${w.host}/p/${slug}`, wholeCatalogue: w.wholeCatalogue, open: w.open }))
}
