import { changeVariantStock, resolveVariant } from './products/variant-stock'
import { resolveDebtor } from './debtors'
import { WebsiteError } from './website/http'
import { cents, validatePayment } from './ledger-validation'
import { lockLedger, requireOpenDay } from '@/lib/ledger-write'
import { Prisma } from '@prisma/client'
import prisma from '@/lib/db'
import { ensureCashPosition } from '@/lib/cash-position'
import { dayRange, shopToday } from '@/lib/shop-day-db'

export async function createSale(data: {
  saleDate: Date
  paymentType: string
  debtorId?: number
  newDebtor?: boolean
  customerName?: string
  customerPhone?: string
  items: { productId: number, variantId?: number, quantity: number, unitPrice: number }[]
  cashAmount?: number
  creditAmount?: number
  notes?: string
  createdBy?: string
  /** ZP-1118 (MM-13-AC1): the receipt number. The same receipt is never recorded twice. */
  receiptRef?: string | null
}) {
  const externalRef = receiptKey(data.receiptRef)
  if (externalRef) {
    const seen = await prisma.sale.findUnique({ where: { externalRef }, select: { id: true } })
    if (seen) throw new DuplicateSaleError(seen.id)
  }
  try {
    return await recordSale(data, externalRef)
  } catch (e) {
    // Two identical requests at once: the second loses on the unique receipt key.
    if (externalRef && e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
      const seen = await prisma.sale.findUnique({ where: { externalRef }, select: { id: true } })
      if (seen) throw new DuplicateSaleError(seen.id)
    }
    throw e
  }
}

/** The stored key of a receipt number (trimmed, case kept), or null when none was given. */
export function receiptKey(ref: unknown): string | null {
  if (typeof ref !== 'string') return null
  const r = ref.replace(/\s+/g, ' ').trim()
  return r ? `receipt:${r.slice(0, 64)}` : null
}

export class DuplicateSaleError extends Error {
  constructor(public readonly saleId: number) {
    super(`This receipt is already recorded as sale ${saleId}.`)
  }
}

async function recordSale(data: Parameters<typeof createSale>[0], externalRef: string | null) {
  return prisma.$transaction(async (tx) => {
    await lockLedger(tx)
    if (!Number.isFinite(data.saleDate.getTime())) throw new WebsiteError(400, 'Invalid sale date.')
    await requireOpenDay(tx, data.saleDate)
    if (externalRef) {
      const seen = await tx.sale.findUnique({ where: { externalRef }, select: { id: true } })
      if (seen) throw new DuplicateSaleError(seen.id)
    }
    if (!Array.isArray(data.items) || !data.items.length) throw new WebsiteError(400, 'Select a product.')
    const items = []
    let totalCents = 0
    for (const item of data.items) {
      if (!Number.isSafeInteger(item?.productId) || !Number.isSafeInteger(item.quantity) || item.quantity <= 0) {
        throw new WebsiteError(400, 'Select a product and enter a positive whole quantity.')
      }
      if (item.variantId != null) {
        if (!Number.isSafeInteger(item.variantId) || item.variantId <= 0 || item.variantId > 2147483647) {
          throw new WebsiteError(409, 'Invalid variant.')
        }
        // Keep the selected price and retirement state stable through the stock write.
        await tx.$queryRaw`SELECT id FROM "ProductVariant" WHERE id = ${item.variantId} AND "productId" = ${item.productId} FOR UPDATE`
      }
      const { product, variant } = await resolveVariant(tx, item.productId, item.variantId)
      // Explicit variant sales come from the register. Preserve unlabelled Daily Log pricing.
      if (item.variantId != null) {
        if (variant.labelRetiredAt) throw new WebsiteError(409, 'Label retired. Scan a current label.')
        const current = variant.sellingPriceUsd?.toNumber() ?? product.sellingPriceUsd
        if (cents(current, 'Current price') !== cents(item.unitPrice, 'Unit price')) {
          throw new WebsiteError(409, 'Price changed. Scan again and confirm the current price.')
        }
      }
      items.push({ ...item, variantId: variant.id })
      totalCents += item.quantity * cents(item.unitPrice, 'Unit price')
    }
    const payment = validatePayment(data.paymentType, totalCents / 100, data.cashAmount, data.creditAmount)
    const debtor = data.paymentType === 'CASH' ? null : await resolveDebtor(tx, data)
    const sale = await tx.sale.create({
      data: {
        saleDate: data.saleDate,
        paymentType: data.paymentType,
        customerName: debtor ? debtor.customerName : data.customerName,
        customerPhone: debtor ? debtor.phoneNumber : data.customerPhone,
        ...payment,
        notes: data.notes,
        createdBy: data.createdBy,
        externalRef,
        items: {
          create: items.map(item => ({
            variantId: item.variantId,
            productId: item.productId,
            quantity: item.quantity,
            unitPrice: item.unitPrice,
            totalAmount: item.quantity * cents(item.unitPrice, 'Unit price') / 100
          }))
        }
      },
      include: { items: true }
    })

    for (const item of items) {
      await changeVariantStock(tx, {
        productId: item.productId, variantId: item.variantId, movementDate: data.saleDate,
        movementType: 'SALE', quantity: -item.quantity, referenceType: 'SALE',
        referenceId: sale.id, createdBy: data.createdBy,
      })
    }

    if (payment.cashAmount > 0) {
      const cashPosition = await ensureCashPosition(tx, data.saleDate, data.createdBy)
      await tx.cashPosition.update({
        where: { id: cashPosition.id },
        data: {
          cashSales: { increment: payment.cashAmount },
          expectedClosingCash: { increment: payment.cashAmount }
        }
      })
    }

    if (debtor && payment.creditAmount > 0) {
      const newCreditAmount = debtor.totalCreditAmount + payment.creditAmount
      const newOutstanding = debtor.outstandingBalance + payment.creditAmount

      await tx.debtor.update({
        where: { id: debtor.id },
        data: {
          totalCreditAmount: newCreditAmount,
          outstandingBalance: newOutstanding,
          status: newOutstanding > 0 ? 'OPEN' : 'PAID'
        }
      })

      await tx.debtorTransaction.create({
        data: {
          debtorId: debtor.id,
          transactionDate: data.saleDate,
          transactionType: 'CREDIT_SALE',
          amount: payment.creditAmount,
          referenceType: 'SALE',
          referenceId: sale.id,
          createdBy: data.createdBy
        }
      })
    }

    return sale
  })
}

/** The sales of one shop day (YYYY-MM-DD; ZP-1125), or all sales. */
export async function getSales(day?: string) {
  let where = {}
  if (day) {
    where = { saleDate: await dayRange(prisma, day) }
  }
  return prisma.sale.findMany({
    where,
    // ZP-1118: refunds show with their sale (voided ones too: history).
    include: { items: { include: { product: true } }, refunds: { orderBy: { id: 'asc' } } },
    orderBy: { saleDate: 'desc' }
  })
}

export async function getSaleById(id: number) {
  return prisma.sale.findUnique({
    where: { id },
    include: { items: { include: { product: true } } }
  })
}

export async function getTodaySales() {
  return getSales(await shopToday(prisma))
}
