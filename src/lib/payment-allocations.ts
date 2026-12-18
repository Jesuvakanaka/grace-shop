import type { PaymentChannel, Sale } from '@prisma/client'
import db from './db'
import { cents, validatePayment } from './ledger-validation'
import { lockLedger } from './ledger-write'

type HistoricSale = Pick<Sale, 'paymentType' | 'status' | 'totalAmount' | 'cashAmount' | 'creditAmount'>

// A read-only projection. Credit is a receivable, never cash collected.
// Do not combine these rows with the existing ledger's cash or debtor events.
export function legacyAllocations(sale: HistoricSale) {
  if (sale.status !== 'COMPLETED' || sale.paymentType === 'POS') return []
  const amounts = validatePayment(sale.paymentType, sale.totalAmount, sale.cashAmount, sale.creditAmount)
  const rows: { channel: PaymentChannel; amountCents: number }[] = []
  if (amounts.cashAmount) rows.push({ channel: 'CASH', amountCents: cents(amounts.cashAmount, 'Cash') })
  if (amounts.creditAmount) rows.push({ channel: 'CREDIT', amountCents: cents(amounts.creditAmount, 'Credit') })
  return rows
}

type PaymentRequest = {
  saleId: number
  accountId: number
  amountCents: number
  currency: 'USD'
  requestKey: string
  providerReference?: string
}

export function canonicalReference(value?: string | null) {
  return value?.normalize('NFKC').replace(/\s+/g, '').toUpperCase() ?? null
}

// Internal only. Reserve an allocation against a future POS draft. Never call
// a provider, complete a sale or recognise funds merely from a reference.
export async function reservePayment(input: PaymentRequest) {
  const { saleId, accountId, amountCents, currency, requestKey } = input
  if (currency !== 'USD' || !Number.isSafeInteger(amountCents) || amountCents < 1 || amountCents > 2147483647) {
    throw new Error('Expected positive USD cents within the supported range')
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(requestKey)) throw new Error('Invalid request key')
  const providerReference = canonicalReference(input.providerReference)
  if (providerReference !== null && (!/^[A-Z0-9][A-Z0-9._:/-]{0,127}$/.test(providerReference))) {
    throw new Error('Invalid payment reference')
  }
  return db.$transaction(async tx => {
    await lockLedger(tx)
    const prior = await tx.salePayment.findUnique({ where: { requestKey } })
    if (prior) {
      if (prior.saleId !== saleId || prior.accountId !== accountId || prior.currency !== currency
        || prior.amountCents !== amountCents || prior.providerReference !== providerReference) {
        throw new Error('Request key already used for different payment details')
      }
      return prior
    }
    const sale = await tx.sale.findUniqueOrThrow({ where: { id: saleId } })
    if (sale.paymentType !== 'POS' || sale.status !== 'PENDING') throw new Error('Expected pending POS sale')
    const account = await tx.paymentAccount.findUniqueOrThrow({ where: { id: accountId } })
    const external = account.channel !== 'CASH' && account.channel !== 'CREDIT'
    if (external !== (providerReference !== null)) throw new Error('Reference does not match account type')
    if (providerReference && await tx.debtorTransaction.findFirst({ where: { accountId, providerReference } })) {
      throw new Error('Reference already recorded for a collection')
    }
    if (providerReference && await tx.posSplitPart.findFirst({ where: { channel: account.channel, providerReference } })) {
      throw new Error('Reference reserved for a register payment')
    }
    const active = await tx.salePayment.aggregate({
      where: { saleId, state: { not: 'FAILED' } }, _sum: { amountCents: true },
    })
    if (amountCents > cents(sale.totalAmount, 'Sale total') - (active._sum.amountCents ?? 0)) {
      throw new Error('Allocation exceeds balance')
    }
    return tx.salePayment.create({
      data: { saleId, accountId, currency, amountCents, requestKey, providerReference },
    })
  })
}
