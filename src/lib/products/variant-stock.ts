import type { Prisma } from '@prisma/client'
import { WebsiteError } from '@/lib/website/http'

type Tx = Prisma.TransactionClient
type Change = Pick<Prisma.StockMovementUncheckedCreateInput,
  'productId' | 'variantId' | 'movementDate' | 'movementType' | 'quantity' | 'referenceType' |
  'referenceId' | 'createdBy' | 'notes' | 'sourceImportId' | 'countReason'> & { targetQuantity?: number; expectedQuantity?: number }

// Call under lockLedger. A base option is only sellable until stock is split.
export async function resolveVariant(tx: Tx, productId: number, variantId?: number | null) {
  await tx.$queryRaw`SELECT id FROM "Product" WHERE id = ${productId} FOR NO KEY UPDATE`
  const product = await tx.product.findUnique({
    where: { id: productId },
    select: { productName: true, currentQuantity: true, unitCostUsd: true, itemNumber: true, sellingPriceUsd: true,
      variants: { select: { id: true, sku: true, size: true, colour: true, isDefault: true, quantity: true, sellingPriceUsd: true, labelRetiredAt: true } } },
  })
  if (!product) throw new WebsiteError(404, 'Product not found')
  const variant = product.variants.find(v => (variantId == null ? v.isDefault : v.id === variantId)
    && (!v.isDefault || product.variants.length === 1))
  if (!variant) throw new WebsiteError(409, 'Choose an exact size or colour for ' + product.itemNumber)
  return { variant, product }
}

export async function changeVariantStock(tx: Tx, change: Change) {
  const { targetQuantity, expectedQuantity, ...data } = change
  const { variant, product } = await resolveVariant(tx, data.productId, data.variantId)
  const variantOpening = variant.quantity
  if (expectedQuantity !== undefined && expectedQuantity !== variantOpening) {
    throw new WebsiteError(409, 'Stock has changed. Look up the item again before counting.')
  }
  const variantClosing = targetQuantity ?? variantOpening + data.quantity
  const quantity = variantClosing - variantOpening
  const openingBalance = product.currentQuantity
  const closingBalance = openingBalance + quantity
  if (!Number.isSafeInteger(variantClosing) || closingBalance > 2147483647) throw new WebsiteError(400, 'Invalid stock quantity')
  if (variantClosing < 0) throw new WebsiteError(409, 'Insufficient stock for product ' + product.itemNumber)
  if (targetQuantity !== undefined) {
    if (!['STOCKTAKE', 'DAMAGE', 'LOSS', 'CORRECTION'].includes(data.countReason ?? '')) {
      throw new WebsiteError(400, 'Choose a stock count reason')
    }
    if ((data.countReason === 'DAMAGE' || data.countReason === 'LOSS') && quantity >= 0) {
      throw new WebsiteError(400, 'Damage and loss must reduce stock')
    }
    if (!quantity && data.countReason !== 'STOCKTAKE') return null
  }
  // The existing pos_variant_stock trigger refreshes Product.currentQuantity.
  const updated = await tx.productVariant.updateMany({
    where: { id: variant.id, quantity: variantOpening }, data: { quantity: variantClosing },
  })
  if (updated.count !== 1) throw new WebsiteError(409, 'Stock changed. Refresh and retry.')
  return tx.stockMovement.create({ data: {
    ...data, variantId: variant.id, quantity, openingBalance, closingBalance, variantOpening, variantClosing,
  } })
}
