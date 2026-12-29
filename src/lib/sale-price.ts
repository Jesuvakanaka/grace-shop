// ZP-1688: the prices a sale may be recorded at. Pure, so the sale form and the server use the same rule.

export interface PricedProduct {
  itemNumber: string
  sellingPriceUsd: number
  wholesalePriceUsd?: number | null
  wholesaleMinQuantity?: number | null
}

/** A product's retail price in USD, in whole cents (an imported price can carry more decimals). */
export function retailPrice(p: Pick<PricedProduct, 'sellingPriceUsd'>): number {
  return Math.round(p.sellingPriceUsd * 100) / 100
}

/**
 * Why a sale of `quantity` pieces at `unitPrice` cannot be recorded, or null when it can. The price is the retail
 * price, or the wholesale price once the quantity reaches the product's wholesale minimum.
 */
export function salePriceProblem(p: PricedProduct, quantity: number, unitPrice: number): string | null {
  const retail = retailPrice(p)
  if (!(retail > 0)) return `Item ${p.itemNumber} has no retail price yet. The owner can set it on the Products screen, then record the sale.`
  const cents = Math.round(unitPrice * 100)
  if (cents === Math.round(retail * 100)) return null
  const { wholesalePriceUsd: wholesale, wholesaleMinQuantity: min } = p
  if (wholesale != null && wholesale > 0 && min != null && quantity >= min && cents === Math.round(wholesale * 100)) return null
  return `Item ${p.itemNumber} sells for $${retail.toFixed(2)}. Nothing was recorded. Check the price and total, then record the sale again.`
}
