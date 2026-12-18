import type { Session } from './auth'
import { currentShopKey } from './shop-key'
import { checkPostingDay } from './pos/checkout'
import { postInTransaction } from './accounting/journal'
import { ledgerCode } from './accounting/funds'
import { propose } from './accounting/postings'
import { canonicalReference } from './payment-allocations'
import type { Prisma } from '@prisma/client'
import { WebsiteError } from './website/http'
import { cents, settlement } from './ledger-validation'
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

type Collection = {
  actor: Session
  channel: 'CASH' | 'BANK' | 'ECOCASH'
  requestKey: string
  reference?: string
}

export async function recordDebtorPayment(debtorId: number, amount: number, notes?: string,
  createdBy?: string, paidAt: Date = new Date(), collection?: Collection) {
  if (!Number.isSafeInteger(debtorId) || debtorId < 1) throw new WebsiteError(400, 'Select a customer account.')
  const shop = currentShopKey()
  if (collection && collection.actor.shop !== shop) throw new WebsiteError(403, 'Wrong shop.')
  return prisma.$transaction(async tx => {
    await lockLedger(tx)
    const debtor = await tx.debtor.findUnique({ where: { id: debtorId } })
    if (!debtor) throw new WebsiteError(404, 'Customer account unavailable.')
    let details: Partial<Pick<Prisma.DebtorTransactionUncheckedCreateInput, 'journalId' | 'accountId' | 'requestKey' | 'providerReference'>> = {}
    if (collection) {
      const { actor, channel, requestKey, reference } = collection
      if (!['CASH', 'BANK', 'ECOCASH'].includes(channel) || typeof requestKey !== 'string'
        || !/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(requestKey)) {
        throw new WebsiteError(400, 'Select an account and supply a retry key.')
      }
      const providerReference = typeof reference === 'string' ? canonicalReference(reference) : null
      if (channel === 'CASH' ? reference != null : !providerReference || !/^[A-Z0-9][A-Z0-9._:/-]{0,127}$/.test(providerReference)) {
        throw new WebsiteError(400, 'Check the merchant reference.')
      }
      const account = await tx.paymentAccount.findFirst({ where: { code: 'POS_' + channel + '_USD', currency: 'USD', channel } })
      if (!account) throw new WebsiteError(409, 'Receiving account unavailable.')
      const prior = await tx.debtorTransaction.findUnique({ where: { requestKey }, include: { journal: true } })
      if (prior) {
        if (prior.debtorId !== debtorId || prior.amount !== amount || prior.accountId !== account.id ||
          prior.providerReference !== providerReference || prior.journal?.actorId !== actor.userId ||
          prior.journal.shopKey !== shop || prior.notes !== (notes ?? null)) {
          throw new WebsiteError(409, 'Retry key already used for a different collection.')
        }
        return debtor
      }
      const where = { accountId: account.id, providerReference }
      details = { ...where, requestKey }
      if (providerReference && (await tx.posSplitPart.findFirst({ where: { channel, providerReference } })
        || await tx.salePayment.findFirst({ where }) || await tx.debtorTransaction.findFirst({ where }))) {
        throw new WebsiteError(409, 'This merchant reference has already been recorded.')
      }
    }
    const changes = settlement(debtor, amount)
    await requireOpenDay(tx, paidAt)
    if (collection) {
      const { actor, channel, requestKey } = collection
      const day = await checkPostingDay(tx, paidAt, shop)
      const proposal = propose({ kind: 'collection', to: ledgerCode[channel], cents: cents(amount, 'Payment') })
      const [journalId] = await postInTransaction(tx, actor, [{ day, sourceEvent: 'collection:' + requestKey, proposal }])
      details.journalId = journalId
    }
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
        ...details,
        notes,
        createdBy: collection?.actor.username ?? createdBy
      }
    })

    if (collection && collection.channel !== 'CASH') return updated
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
