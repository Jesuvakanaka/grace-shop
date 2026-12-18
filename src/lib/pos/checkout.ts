import { cashTender } from './tender'
import { saleLines, type BasketLine } from './basket'
import { ledgerCode } from '@/lib/accounting/funds'
import { createHash } from 'node:crypto'
import type { Prisma, Sale } from '@prisma/client'
import type { Session } from '@/lib/auth'
import { currentShopKey } from '@/lib/shop-key'
import { WebsiteError } from '@/lib/website/http'
import { cents } from '@/lib/ledger-validation'
import { shopDayDate, HARARE_OFFSET_MS } from '@/lib/shop-day'
import { dayOf } from '@/lib/shop-day-db'
import { propose } from '@/lib/accounting/postings'
import { postInTransaction } from '@/lib/accounting/journal'
import type { createSale } from '@/lib/sales'
import type { resolveVariant } from '@/lib/products/variant-stock'

type Tx = Prisma.TransactionClient
type Input = Parameters<typeof createSale>[0]
type Item = Input['items'][number]
type Selection = Awaited<ReturnType<typeof resolveVariant>>
export type Checkout = { actor: Session; requestKey: string; basketRevision?: number; split?: boolean; tenderCents?: number }

export async function beginReceipt(tx: Tx, data: Input, { actor, requestKey, basketRevision, split, tenderCents }: Checkout) {
  const shopKey = currentShopKey()
  if (actor.shop !== shopKey) throw new WebsiteError(403, 'Wrong shop.')
  if (typeof requestKey !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(requestKey)) {
    throw new WebsiteError(400, 'A sale retry key is required.')
  }
  const attempt = await tx.posSplit.findFirst({ where: { id: requestKey }, include: { parts: true } })
  if (attempt && !split) throw new WebsiteError(409, 'Use payment lookup for this sale.')
  if (split) {
    if (!attempt || attempt.operatorId !== actor.userId || data.paymentType !== 'POS'
      || (data.debtorId ?? null) !== attempt.debtorId
      || JSON.stringify(saleLines(attempt.lines as unknown as BasketLine[])) !== JSON.stringify(data.items)) {
      throw new WebsiteError(409, 'Payment does not match this basket.')
    }
    if (!attempt.parts.length || attempt.parts.some(p => !p.verifiedAt)) {
      throw new WebsiteError(409, 'Verify every amount before completing this sale.')
    }
  }
  const due = attempt ? attempt.parts.find(p => p.channel === 'CASH')?.amountCents ?? 0 : cents(data.cashAmount ?? 0, 'Cash')
  const received = cashTender(due, attempt ? attempt.tenderCents ?? undefined : tenderCents)
  // Server time is deliberately excluded so a lost response can be retried tomorrow.
  const fingerprint = createHash('sha256').update(JSON.stringify([
    actor.userId, data.paymentType, data.cashAmount ?? 0, data.creditAmount ?? 0,
    data.debtorId, data.newDebtor, data.customerName, data.customerPhone, data.notes, data.receiptRef,
    ...(received === due ? [] : [received]),
    data.items.map(i => [i?.productId, i?.variantId, i?.quantity, i?.unitPrice, i?.discountRequestId]),
  ])).digest('hex')
  const existing = await tx.posReceipt.findUnique({
    where: { shopKey_requestKey: { shopKey, requestKey } }, include: { sale: { include: { items: true } } },
  })
  if (existing && existing.fingerprint !== fingerprint) throw new WebsiteError(409, 'Retry key already used for a different sale.')
  // Under the sale ledger lock. A failed sale rolls the removal back too.
  if (!existing && basketRevision !== undefined) {
    if (!Number.isInteger(basketRevision) || basketRevision < 1) throw new WebsiteError(400, 'Invalid held sale.')
    const removed = await tx.posBasket.deleteMany({
      where: { id: requestKey, operatorId: actor.userId, shopKey, revision: basketRevision },
    })
    if (!removed.count) throw new WebsiteError(409, 'Held sale changed or was already completed.')
  }
  return { previous: existing?.sale, shopKey, requestKey, fingerprint, actor, tenderCents: received, parts: attempt?.parts }
}

export async function snapshotLine(tx: Tx, actor: Session, item: Item, { product, variant }: Selection) {
  const listPriceCents = cents(variant.sellingPriceUsd?.toNumber() ?? product.sellingPriceUsd, 'List price')
  const paidPriceCents = cents(item.unitPrice, 'Unit price')
  const unitCostCents = Math.round(product.unitCostUsd * 100)
  if (!Number.isSafeInteger(unitCostCents) || unitCostCents < 1 || unitCostCents > 2147483647) {
    throw new WebsiteError(409, 'Set a valid USD cost before selling this item.')
  }
  if (variant.labelRetiredAt || !paidPriceCents || listPriceCents > 2147483647) throw new WebsiteError(409, 'Check label and price.')
  let approvalId: number | null = null
  if (item.discountRequestId != null) {
    const id = item.discountRequestId
    if (!Number.isInteger(id) || id < 1 || id > 2147483647 || item.quantity !== 1) throw new WebsiteError(400, 'Use one discount request per unit.')
    const approval = await tx.posAuditEvent.findFirst({
      where: { requestId: id, action: 'DISCOUNT_APPROVED', role: 'OWNER', shopKey: actor.shop },
      include: { request: true, redemption: true },
    })
    const before = approval?.before as { productId: number; variantId?: number; cents: number } | undefined
    const after = approval?.after as { cents: number } | undefined
    if (!approval || approval.redemption || approval.request?.actorId !== actor.userId ||
        before?.productId !== item.productId || before.cents !== listPriceCents ||
        (before.variantId == null ? !variant.isDefault : before.variantId !== variant.id) ||
        after?.cents !== paidPriceCents || paidPriceCents >= listPriceCents) {
      throw new WebsiteError(409, 'Discount is missing, used or no longer applies.')
    }
    approvalId = approval.id
  } else if (paidPriceCents !== listPriceCents) {
    throw new WebsiteError(409, 'Price changed. Check the current price.')
  }
  return { productName: product.productName, sku: variant.sku, size: variant.size, colour: variant.colour, unitCostCents, listPriceCents, paidPriceCents, approvalId }
}

export async function checkPostingDay(tx: Tx, instant: Date, shopKey: string) {
  const day = await dayOf(tx, instant)
  if (day !== new Date(instant.getTime() + HARARE_OFFSET_MS).toISOString().slice(0, 10)) {
    throw new WebsiteError(409, 'Check the Harare shop calendar before posting.')
  }
  const month = shopDayDate(day.slice(0, 7) + '-01')
  const period = await tx.accountingPeriod.findFirst({ where: { shopKey, month, lockedAt: null } })
  if (!period) throw new WebsiteError(409, 'The accounting month is missing or locked. Contact the owner.')
  return day
}

export async function finishReceipt(tx: Tx, sale: Sale, receipt: Awaited<ReturnType<typeof beginReceipt>>, stockCostCents: number) {
  const { actor, requestKey, fingerprint, shopKey } = receipt
  const day = await checkPostingDay(tx, sale.saleDate, shopKey)
  const allocations = []
  const parts = receipt.parts ?? (['CASH', 'CREDIT'] as const).map(channel => ({
    channel, amountCents: cents(channel === 'CASH' ? sale.cashAmount : sale.creditAmount, channel), providerReference: null,
  }))
  for (const { channel, amountCents, providerReference } of parts) {
    if (!amountCents) continue
    const account = await tx.paymentAccount.findUniqueOrThrow({ where: { code: 'POS_' + channel + '_USD', channel, currency: 'USD' } })
    const payment = await tx.salePayment.create({ data: {
      saleId: sale.id, accountId: account.id, currency: 'USD', amountCents, providerReference, state: 'CONFIRMED',
      requestKey: 'sale:' + sale.id + ':' + channel,
    } })
    if (channel === 'CARD_CLEARING' || channel === 'BANK') {
      const linked = await tx.paymentEvidence.updateMany({
        where: { shopKey, splitId: requestKey, source: channel, paymentId: null, uploadedBy: actor.userId,
          confirmation: channel === 'BANK' ? 'BANK_CREDITED' : 'TERMINAL_APPROVED',
          image: { not: null }, expiresAt: { gt: new Date() } },
        data: { paymentId: payment.id },
      })
      if (linked.count !== 1) throw new WebsiteError(409, 'Merchant record missing or expired. Review the payment.')
    }
    allocations.push({ account: ledgerCode[channel], cents: amountCents })
  }
  if (receipt.parts) await tx.posSplit.update({ where: { id: requestKey }, data: { saleId: sale.id } })
  const proposal = propose({ kind: 'sale', cents: cents(sale.totalAmount, 'Sale'), allocations, stockCostCents })
  const [journalId] = await postInTransaction(tx, actor, [{ day, sourceEvent: 'sale:' + sale.id, proposal }])
  await tx.posReceipt.create({ data: {
    tenderCents: receipt.tenderCents, saleId: sale.id, operatorId: actor.userId, businessDay: shopDayDate(day), journalId, shopKey, requestKey, fingerprint,
  } })
}
