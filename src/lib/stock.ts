import { lockLedger } from '@/lib/ledger-write'
import type { Prisma } from '@prisma/client'
import prisma from '@/lib/db'
import { daysRange } from '@/lib/shop-day-db'
import { receiptNumber } from './sales-ledger'

type NewMovement = {
  productId: number
  movementDate: Date
  movementType: string
  quantity: number
  notes?: string
  referenceType?: string
  referenceId?: number
  createdBy?: string
  targetQuantity?: number
}

export async function createStockMovement(data: NewMovement) {
  return prisma.$transaction((tx) => moveStock(tx, data))
}

/** The same, as part of a larger change. */
export async function moveStock(tx: Prisma.TransactionClient, data: NewMovement) {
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

  return movement
}

/** A product's stock movements, optionally from shop day `fromDay` to shop day `toDay` (YYYY-MM-DD, inclusive; ZP-1125). */
export async function getStockMovements(productId: number, fromDay?: string, toDay?: string) {
  const where: any = { productId }
  if (fromDay || toDay) {
    const r = await daysRange(prisma, fromDay ?? toDay!, toDay ?? fromDay!)
    where.movementDate = {}
    if (fromDay) where.movementDate.gte = r.gte
    if (toDay) where.movementDate.lt = r.lt
  }
  const movements = await prisma.stockMovement.findMany({
    where,
    orderBy: { movementDate: 'desc' }
  })
  // ZP-1691: name the sale and its receipt, so a movement can be matched to the paper receipt.
  const saleIds = movements.flatMap(m => m.referenceType === 'SALE' && m.referenceId !== null ? [m.referenceId] : [])
  const sales = new Map((await prisma.sale.findMany({ where: { id: { in: saleIds } }, select: { id: true, externalRef: true } })).map(s => [s.id, s]))
  return movements.map(m => {
    const sale = m.referenceType === 'SALE' && m.referenceId !== null ? sales.get(m.referenceId) : undefined
    return { ...m, saleId: sale?.id ?? null, receipt: receiptNumber(sale?.externalRef) }
  })
}

export async function getStockLedger(productId: number, fromDay?: string, toDay?: string) {
  return getStockMovements(productId, fromDay, toDay)
}

export async function adjustStock(productId: number, newQuantity: number, notes: string, createdBy?: string) {
  return createStockMovement({
    productId, movementDate: new Date(), movementType: 'ADJUSTMENT',
    quantity: 0, targetQuantity: newQuantity, notes, createdBy
  })
}
