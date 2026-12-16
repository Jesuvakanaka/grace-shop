import { fromCents, toCents } from './sales-ledger'

export type ReportSale = {
  id: number; saleDate: string; status: string; paymentType: string; customerName: string | null
  totalAmount: number; items: { id: number; quantity: number; unitPrice: number; product: { productName: string } }[]
  refunds: { amount: number; voidedAt: string | null; method: string }[]
}

// A cohort of sales by sale day, with refunds to date. A later refund
// adjusts this view but moves till money only on its own shop day.
export function saleTotals(rows: ReportSale[]) {
  let gross = 0, refunded = 0, voided = 0
  for (const sale of rows) {
    if (sale.status === 'CANCELLED') continue
    gross += toCents(sale.totalAmount)
    for (const refund of sale.refunds) {
      if (refund.voidedAt) voided += toCents(refund.amount)
      else refunded += toCents(refund.amount)
    }
  }
  return { gross: fromCents(gross), refunded: fromCents(refunded), voided: fromCents(voided), net: fromCents(gross - refunded) }
}
