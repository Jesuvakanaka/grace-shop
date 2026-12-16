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
  targetQuantity?: number
}, session?: Session) {
  return prisma.$transaction(async (tx) => {
    await lockLedger(tx)
    const product = await tx.product.findUnique({
      where: { id: data.productId }
    })
    if (!product) throw new Error('Product not found')

    const openingBalance = product.currentQuantity
    const closingBalance = data.targetQuantity ?? openingBalance + data.quantity
    if (!Number.isSafeInteger(closingBalance) || closingBalance < 0) throw new Error('Invalid stock quantity')
    if (data.targetQuantity === openingBalance) return null

    const movement = await tx.stockMovement.create({
      data: {
        productId: data.productId,
        movementDate: data.movementDate,
        movementType: data.movementType,
        quantity: closingBalance - openingBalance,
        openingBalance,
        closingBalance,
        notes: data.notes,
        referenceType: data.referenceType,
        referenceId: data.referenceId,
        createdBy: data.createdBy
      }
    })

    await tx.product.update({
      where: { id: data.productId },
      data: { currentQuantity: closingBalance }
    })

    if (data.movementType === 'ADJUSTMENT') {
      await recordOwnerChange(tx, session, { action: 'STOCK_ADJUSTED', reference: 'Product #' + product.id,
        reason: 'Manual stock adjustment', before: { quantity: openingBalance }, after: { quantity: closingBalance } })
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

export async function adjustStock(productId: number, newQuantity: number, notes: string, createdBy?: string, session?: Session) {
  return createStockMovement({
    productId, movementDate: new Date(), movementType: 'ADJUSTMENT',
    quantity: 0, targetQuantity: newQuantity, notes, createdBy
  }, session)
}
