import { changeVariantStock } from './products/variant-stock'
import type { Session } from '@/lib/auth'
import { recordOwnerChange } from '@/lib/pos/audit'
import { lockLedger } from '@/lib/ledger-write'
import prisma from '@/lib/db'
import { daysRange } from '@/lib/shop-day-db'

export async function createStockMovement(data: {
  productId: number
  movementDate: Date
  movementType: string
  quantity: number
  notes?: string
  referenceType?: string
  referenceId?: number
  createdBy?: string
  variantId?: number
  countReason?: string
  expectedQuantity?: number
  targetQuantity?: number
}, session?: Session) {
  return prisma.$transaction(async (tx) => {
    await lockLedger(tx)
    const movement = await changeVariantStock(tx, data)
    if (movement && data.movementType === 'ADJUSTMENT') {
      await recordOwnerChange(tx, session, { action: 'STOCK_ADJUSTED', reference: 'Product #' + data.productId,
        reason: movement.countReason ?? 'Manual stock adjustment',
        before: { variantId: movement.variantId, quantity: movement.variantOpening },
        after: { variantId: movement.variantId, quantity: movement.variantClosing } })
    }
    return movement
  })
}

/** A product's stock movements, optionally from shop day `fromDay` to shop day `toDay` (YYYY-MM-DD, inclusive; ZP-1125). */
export async function getStockMovements(productId: number, fromDay?: string, toDay?: string) {
  const where: { productId: number; movementDate?: { gte?: Date; lt?: Date } } = { productId }
  if (fromDay || toDay) {
    const r = await daysRange(prisma, fromDay ?? toDay!, toDay ?? fromDay!)
    where.movementDate = {}
    if (fromDay) where.movementDate.gte = r.gte
    if (toDay) where.movementDate.lt = r.lt
  }
  return prisma.stockMovement.findMany({
    where,
    orderBy: { movementDate: 'desc' }
  })
}

export async function getStockLedger(productId: number, fromDay?: string, toDay?: string) {
  return getStockMovements(productId, fromDay, toDay)
}

export async function adjustStock(productId: number, newQuantity: number, notes: string, createdBy?: string, session?: Session, variantId?: number, countReason = 'CORRECTION', expectedQuantity?: number) {
  return createStockMovement({
    productId, movementDate: new Date(), movementType: 'ADJUSTMENT',
    quantity: 0, targetQuantity: newQuantity, notes, createdBy: session?.username ?? createdBy, variantId, countReason, expectedQuantity
  }, session)
}
