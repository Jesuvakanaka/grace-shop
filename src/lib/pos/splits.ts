import { cashTender } from './tender'
import type { PaymentChannel, Prisma } from '@prisma/client'
import { canonicalReference } from '@/lib/payment-allocations'
import { WebsiteError } from '@/lib/website/http'
import { total, type BasketLine } from './basket'

type Part = { channel: PaymentChannel; amountCents: number; providerReference: string | null }

// Called under the same ledger lock as sales and later customer collections.
export async function stageSplit(tx: Prisma.TransactionClient,
  basket: { id: string; shopKey: string; operatorId: number; revision: number },
  lines: BasketLine[], input: unknown, debtorId: unknown, received: unknown) {
  if (!Array.isArray(input) || !input.length || input.length > 5) throw new WebsiteError(400, 'Enter payment amounts.')
  const parts: Part[] = []
  for (const row of input) {
    const { channel, amountCents, reference } = row ?? {}
    if (!['CASH', 'BANK', 'ECOCASH', 'CARD_CLEARING', 'CREDIT'].includes(channel)
      || parts.some(p => p.channel === channel) || !Number.isSafeInteger(amountCents) || amountCents <= 0) {
      throw new WebsiteError(400, 'Use a positive amount once per payment method.')
    }
    const external = channel !== 'CASH' && channel !== 'CREDIT'
    const providerReference = typeof reference === 'string' ? canonicalReference(reference) : null
    if (external ? !providerReference || !/^[A-Z0-9][A-Z0-9._:/-]{0,127}$/.test(providerReference) : reference != null) {
      throw new WebsiteError(400, 'Check the merchant reference for each electronic payment.')
    }
    if (providerReference && (channel === 'CARD_CLEARING' || channel === 'BANK') &&
      /(?:[0-9][._:/-]*){13,}/.test(providerReference)) {
      throw new WebsiteError(400, 'Use the short merchant reference only. Never enter a card or account number.')
    }
    const account = await tx.paymentAccount.findFirst({ where: { code: 'POS_' + channel + '_USD', channel, currency: 'USD' } })
    if (!account) throw new WebsiteError(409, 'Payment account unavailable.')
    if (providerReference) {
      const where = { accountId: account.id, providerReference }
      if (await tx.posSplitPart.findFirst({ where: { channel, providerReference } })
        || await tx.salePayment.findFirst({ where }) || await tx.debtorTransaction.findFirst({ where })) {
        throw new WebsiteError(409, 'Reference already used. Look up the original payment.')
      }
    }
    parts.push({ channel, amountCents, providerReference })
  }
  if (parts.reduce((sum, p) => sum + p.amountCents, 0) !== total(lines)) {
    throw new WebsiteError(400, 'Payments must equal the sale total exactly.')
  }
  const credit = parts.some(p => p.channel === 'CREDIT')
  if (credit && (typeof debtorId !== 'number' || !Number.isSafeInteger(debtorId) || debtorId <= 0 || debtorId > 2147483647
    || !await tx.debtor.findUnique({ where: { id: debtorId } }))) throw new WebsiteError(400, 'Select the credit customer.')
  const tenderCents = cashTender(parts.find(p => p.channel === 'CASH')?.amountCents ?? 0, received)
  const { revision, ...identity } = basket
  if (revision) await tx.posBasket.delete({ where: basket })
  return tx.posSplit.create({ data: {
    ...identity, lines, tenderCents, debtorId: credit ? debtorId as number : null, parts: { create: parts },
  }, include: { parts: true } })
}
