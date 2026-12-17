import type { Prisma } from '@prisma/client'
import db from '@/lib/db'

// Never fall back to the parent item or another size for a missing label.
export async function findLabel(key: { id: number } | { code: string }, client: Prisma.TransactionClient = db) {
  const where = 'id' in key ? { id: key.id } :
    key.code.startsWith('V:') ? { labelCode: key.code } : { sku: key.code }
  const row = await client.productVariant.findUnique({
    where: { ...where, labelRetiredAt: null },
    select: {
      id: true, productId: true, sku: true, labelCode: true, isDefault: true,
      size: true, colour: true, quantity: true, sellingPriceUsd: true,
      product: { select: { productName: true, sellingPriceUsd: true, _count: { select: { variants: true } } } },
    },
  })
  if (!row || (row.isDefault && row.product._count.variants !== 1)) return null
  const { product, sellingPriceUsd, ...variant } = row
  return { ...variant, productName: product.productName,
    sellingPriceUsd: sellingPriceUsd?.toNumber() ?? product.sellingPriceUsd }
}
