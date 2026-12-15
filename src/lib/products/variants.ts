import db from '../db'
import { lockLedger } from '../ledger-write'

export type VariantAllocation = {
  sku: string
  labelCode: string
  size?: string
  colour?: string
  priceCents?: number
  quantity: number
}

function prepare(row: VariantAllocation) {
  const sku = row.sku.trim().toUpperCase()
  const labelCode = row.labelCode.trim().toUpperCase()
  const colour = row.colour?.trim() || null
  const size = row.size?.trim() || null
  if (!colour && !size) throw new Error('Specify a size or colour')
  if (!/^[A-Z0-9][A-Z0-9._-]{0,63}$/.test(sku) || sku.startsWith('BASE-')
    || !/^V:[A-Z0-9][A-Z0-9._-]{0,61}$/.test(labelCode) || labelCode.startsWith('V:BASE-')) {
    throw new Error('Invalid or reserved variant code')
  }
  if (!Number.isSafeInteger(row.quantity) || row.quantity < 0) throw new Error('Invalid count')
  const cents = row.priceCents
  if (cents !== undefined && (!Number.isSafeInteger(cents) || cents < 0 || cents >= 1e14)) {
    throw new Error('Invalid price')
  }
  return { sku, labelCode, colour, size, quantity: row.quantity,
    sellingPriceUsd: cents === undefined ? null : (cents / 100).toFixed(2) }
}

// One-time classification of existing stock. No receipt, sale or adjustment is created.
// Keep internal until the register and stock movement paths support selecting a variant.
export async function allocateVariants(productId: number, rows: readonly VariantAllocation[]) {
  if (!rows.length) throw new Error('Enter the counted variants')
  const variants = rows.map(prepare)
  const count = variants.reduce((sum, row) => sum + row.quantity, 0)
  return db.$transaction(async tx => {
    await lockLedger(tx)
    await tx.$queryRaw`SELECT id FROM "Product" WHERE id = ${productId} FOR UPDATE`
    const product = await tx.product.findUniqueOrThrow({
      where: { id: productId }, select: { currentQuantity: true, variants: true },
    })
    const [base] = product.variants
    if (product.variants.length !== 1 || !base.isDefault) throw new Error('Expected unsplit stock')
    if (count !== base.quantity || count !== product.currentQuantity) throw new Error('Counts must match current stock')
    await tx.productVariant.update({ where: { id: base.id }, data: { quantity: 0 } })
    await tx.productVariant.createMany({ data: variants.map(row => ({ productId, ...row })) })
    const result = await tx.product.findUniqueOrThrow({
      where: { id: productId },
      select: { currentQuantity: true, variants: { where: { isDefault: false }, orderBy: { sku: 'asc' } } },
    })
    if (result.currentQuantity !== count) throw new Error('Stock total changed during allocation')
    return result.variants
  })
}
