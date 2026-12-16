import type { Product } from '@prisma/client'

// Deliberately enumerate fields. New database columns stay private by default.
export const sellingFields = {
  id: true, itemNumber: true, productName: true, imageUrl: true, sellingPriceUsd: true,
  sellingPriceRmb: true, wholesalePriceUsd: true, wholesaleMinQuantity: true,
  openingQuantity: true, currentQuantity: true,
} as const

export function staffProduct(product: Product) {
  return Object.fromEntries(Object.keys(sellingFields).map(key => [key, product[key as keyof typeof sellingFields]]))
}

export function staffSale<T extends { items: { product: Product }[] }>(sale: T) {
  return { ...sale, items: sale.items.map(item => ({ ...item, product: staffProduct(item.product) })) }
}
