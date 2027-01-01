// Approve a draft: create the Product, gallery and website fields (ZP-1100). Server only.
import type { PrismaClient } from '@prisma/client'
import { parseListingDraft } from '@/lib/ai/listing'
import { publishProduct } from '@/lib/storefront-model/db'
import { imageUrlForKey } from '@/lib/storage/keys'
import { GALLERY_MAX_IMAGES } from '@/lib/website/labels'
import { WebsiteError } from '@/lib/website/http'
import { creditsOn, release, undoUncorrected } from '@/lib/studio/credits'
import { keptFor } from '@/lib/studio/again'
import { ownerSaid, shownChecks } from '@/lib/studio/checks'
import { isBusy, SLOT_COUNT } from './drafts'

export type ApproveResult = {
  productId: number
  published: boolean
  slug: string | null
  missing?: string[]
}

export async function approveDraft(
  db: PrismaClient,
  id: number,
  opts: { publish: boolean; itemNumber?: string | null; username?: string; /** The owner says that they looked at what the check marked. */ looked?: boolean },
): Promise<ApproveResult> {
  const itemNumberRaw = opts.itemNumber?.trim()
  if (itemNumberRaw && itemNumberRaw.length > 60) throw new WebsiteError(400, 'The item number is too long.', { field: 'itemNumber' })

  const productId = await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "CaptureDraft" WHERE id = ${id} FOR UPDATE`
    const draft = await tx.captureDraft.findUnique({ where: { id } })
    if (!draft) throw new WebsiteError(404, 'Draft not found')
    if (draft.status === 'APPROVED') throw new WebsiteError(400, 'This draft is already approved.')
    if (draft.status === 'REJECTED') throw new WebsiteError(400, 'This draft was rejected.')
    if (isBusy(draft)) throw new WebsiteError(409, 'A step is still running. Try again in a moment.')
    if (!draft.listing) throw new WebsiteError(400, 'The listing is not written yet.')
    const categoryIds = (await tx.category.findMany({ select: { id: true } })).map((c) => c.id)
    const listing = parseListingDraft(draft.listing, categoryIds)
    if (!listing.publicName) throw new WebsiteError(400, 'The listing needs a name.')

    const credits = creditsOn()
    let generated = draft.generatedKeys.slice(0, SLOT_COUNT)
    // Another look that was asked and not made: the photo that was there is the photo (ZP-1666).
    if (credits) generated = generated.map((k, i) => k || keptFor(draft.photoWords, i) || '')
    const gone = [0, 1, 2].filter((i) => !generated[i])
    // ZP-1666: with credits the owner may finish with the photos there are; the rest is not charged.
    if (credits && draft.status === 'FAILED') generated = generated.filter(Boolean)
    if (credits && draft.imageMode === 'AI' && !generated.length) throw new WebsiteError(400, 'There is no finished photo yet.')
    if (!(credits && draft.status === 'FAILED') && draft.imageMode === 'AI' && (generated.length < SLOT_COUNT || generated.some((k) => !k))) {
      throw new WebsiteError(400, 'The model photos are not all ready yet.')
    }
    if (credits && !opts.looked && Object.values(await shownChecks(tx, draft)).some((c) => c.verdict !== 'PASSED')) {
      throw new WebsiteError(400, 'Look at the marked points first, then tick “I looked, and it is right”.', { field: 'looked' })
    }
    // Only the finished photos go on the product. The owner's raw garment photos
    // (on the floor, on a hanger) stay on the draft as the AI's reference.
    const keys = [...new Set(draft.imageMode === 'AI' ? generated : draft.ownKeys)]
    if (keys.length > GALLERY_MAX_IMAGES) throw new WebsiteError(400, `At most ${GALLERY_MAX_IMAGES} photos per product.`)
    const aiKeys = new Set(draft.imageMode === 'AI' ? generated : [])

    const itemNumber = itemNumberRaw || `CAP-${draft.id}`
    if (await tx.product.findUnique({ where: { itemNumber }, select: { id: true } })) {
      throw new WebsiteError(400, `Item number ${itemNumber} is already used.`, { field: 'itemNumber' })
    }

    const rate = await tx.exchangeRate.findFirst({ orderBy: { effectiveDate: 'desc' } })
    const unitCostRmb = draft.unitCostRmb ?? 0
    const unitCostUsd = rate ? Math.round(unitCostRmb * rate.rmbToUsd * 100) / 100 : 0
    const sellingPriceUsd = draft.sellingPriceUsd ?? 0
    const inStock = draft.listingType === 'IN_STOCK'
    const qty = inStock ? draft.quantity : 0

    const product = await tx.product.create({
      data: {
        itemNumber,
        productName: listing.publicName,
        imageUrl: imageUrlForKey(keys[0]),
        unitCostRmb,
        unitCostUsd,
        sellingPriceRmb: 0,
        sellingPriceUsd,
        openingQuantity: qty,
        currentQuantity: qty,
        createdBy: opts.username,
        publicName: listing.publicName,
        publicDescription: listing.description || null,
        categoryId: listing.categoryId,
        colours: listing.colours,
        sizes: listing.sizes,
        fabric: listing.fabric,
        care: listing.care,
        priceDisplay: sellingPriceUsd > 0 ? 'SHOW_PRICE' : 'ASK_FOR_PRICE',
        listingType: draft.listingType,
        ...(inStock
          ? {}
          : { preorderShipFrom: draft.shipFrom, preorderShipTo: draft.shipTo, preorderExpectedQty: draft.quantity }),
      },
    })
    if (qty > 0) {
      await tx.stockMovement.create({
        data: {
          productId: product.id,
          movementDate: new Date(),
          movementType: 'OPENING_BALANCE',
          quantity: qty,
          openingBalance: 0,
          closingBalance: qty,
          notes: 'Initial opening stock',
          referenceType: 'MANUAL',
          createdBy: opts.username,
        },
      })
    }
    for (const [index, imageKey] of keys.entries()) {
      await tx.productImage.create({
        data: {
          productId: product.id,
          imageKey,
          alt: listing.altText || null,
          sortOrder: index,
          isPrimary: index === 0,
          aiGenerated: aiKeys.has(imageKey),
          // ZP-1129 AC05: the source is known here, so prompt 1A gets it automatically. A photo the owner
          // uploaded to the AI listing flow is not proof of an original, so it stays UNKNOWN until they say.
          source: aiKeys.has(imageKey) ? 'GENERATED' : 'UNKNOWN',
        },
      })
    }
    await tx.captureDraft.update({ where: { id }, data: { status: 'APPROVED', productId: product.id, error: null } })
    if (credits) await ownerSaid(tx, draft)
    if (credits) await release(tx, id, opts.username ?? 'owner')
    if (credits && draft.imageMode === 'AI') await undoUncorrected(tx, id, gone, opts.username ?? 'owner')
    return product.id
  })

  if (!opts.publish) return { productId, published: false, slug: null }
  let result: Awaited<ReturnType<typeof publishProduct>>
  try {
    result = await publishProduct(db, productId, { publish: true })
  } catch (error) {
    // ZP-991: the product is saved; its website's plan has no room for it.
    if (error instanceof WebsiteError && error.extra.planFull) return { productId, published: false, slug: null, missing: [error.message] }
    throw error
  }
  if (!result.ok) return { productId, published: false, slug: null, missing: result.missing }
  return { productId, published: result.published, slug: result.slug }
}
