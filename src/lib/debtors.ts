import type { Prisma } from '@prisma/client'
import { WebsiteError } from './website/http'
import { settlement } from './ledger-validation'
import { lockLedger, requireOpenDay } from '@/lib/ledger-write'
import prisma from '@/lib/db'
import { ensureCashPosition } from '@/lib/cash-position'

export async function getAllDebtors() {
  return prisma.debtor.findMany({
    orderBy: [
      { outstandingBalance: 'desc' },
      { customerName: 'asc' }
    ]
  })
}

export async function getDebtorById(id: number) {
  return prisma.debtor.findUnique({
    where: { id },
    include: { transactions: { orderBy: { transactionDate: 'desc' } } }
  })
}

// Names and phone numbers are descriptive only. An account ID is the only
// instruction to post to an existing balance, even for repeat customers.
export async function resolveDebtor(tx: Prisma.TransactionClient, input: {
  debtorId?: number; newDebtor?: boolean; customerName?: string; customerPhone?: string; createdBy?: string
}) {
  if (input.debtorId !== undefined) {
    if (!Number.isSafeInteger(input.debtorId) || input.newDebtor) throw new WebsiteError(400, 'Select one account.')
    const account = await tx.debtor.findUnique({ where: { id: input.debtorId } })
    if (!account) throw new WebsiteError(409, 'Account unavailable. Refresh and select another account.')
    return account
  }
  const customerName = typeof input.customerName === 'string' && input.customerName.trim()
  if (!customerName) throw new WebsiteError(400, 'Customer name required for credit sales')
  const phoneNumber = typeof input.customerPhone === 'string' ? input.customerPhone.trim() || null : null
  if (input.newDebtor !== true && await tx.debtor.findFirst({
    where: { OR: [{ customerName: { equals: customerName, mode: 'insensitive' } }, ...(phoneNumber ? [{ phoneNumber }] : [])] },
  })) throw new WebsiteError(409, 'Select the existing account or confirm a new customer.')
  return tx.debtor.create({ data: { customerName, phoneNumber, createdBy: input.createdBy } })
}

export function createDebtor(customerName: string, phoneNumber?: string) {
  return prisma.$transaction(async tx => {
    await lockLedger(tx)
    return resolveDebtor(tx, { customerName, customerPhone: phoneNumber, newDebtor: true })
  })
}

/** Owner review only. A different phone on a linked sale can indicate a
 * historical merge. Never change balances or reassign sales automatically. */
export async function accountsForReview() {
  const accounts = await getAllDebtors()
  const links = await prisma.debtorTransaction.findMany({
    where: { transactionType: 'CREDIT_SALE', referenceType: 'SALE', referenceId: { not: null } },
    select: { debtorId: true, referenceId: true },
  })
  const sales = await prisma.sale.findMany({
    where: { id: { in: links.map(l => l.referenceId!) } }, select: { id: true, customerPhone: true },
  })
  const phones = new Map(sales.map(s => [s.id, s.customerPhone]))
  const seen = new Map(accounts.map(d => [d.id, new Set<string>(d.phoneNumber ? [d.phoneNumber.replace(/\D/g, '')] : [])]))
  for (const link of links) {
    const phone = phones.get(link.referenceId!)?.replace(/\D/g, '')
    if (phone) seen.get(link.debtorId)?.add(phone)
  }
  return accounts.map(d => ({ ...d, reviewIdentity: (seen.get(d.id)?.size ?? 0) > 1 }))
}

export async function recordDebtorPayment(debtorId: number, amount: number, notes?: string, createdBy?: string, paidAt: Date = new Date()) {
  return prisma.$transaction(async (tx) => {
    await lockLedger(tx)
    await requireOpenDay(tx, paidAt)
    const debtor = await tx.debtor.findUnique({ where: { id: debtorId } })
    if (!debtor) throw new Error('Debtor not found')

    const changes = settlement(debtor, amount)
    const updated = await tx.debtor.update({
      where: { id: debtorId },
      data: changes
    })

    await tx.debtorTransaction.create({
      data: {
        debtorId,
        transactionDate: paidAt,
        transactionType: 'PAYMENT',
        amount,
        notes,
        createdBy
      }
    })

    const cashPos = await ensureCashPosition(tx, paidAt)
    await tx.cashPosition.update({
      where: { id: cashPos.id },
      data: {
        debtorPaymentsReceived: { increment: amount },
        expectedClosingCash: { increment: amount }
      }
    })

    return updated
  })
}

export async function getOutstandingDebtors() {
  return prisma.debtor.findMany({
    where: { outstandingBalance: { gt: 0 } },
    orderBy: { outstandingBalance: 'desc' }
  })
}
