import { WebsiteError } from './website/http'

export function cents(amount: unknown, label: string) {
  if (typeof amount === 'number' && amount >= 0) {
    const value = Math.round(amount * 100)
    if (Number.isSafeInteger(value) && Math.abs(value - amount * 100) < 1e-6) return value
  }
  throw new WebsiteError(400, `${label} must be a non-negative amount with at most two decimal places.`)
}

export function validatePayment(type: string, total: number, cash = 0, credit = 0) {
  const paid = cents(cash, 'Cash')
  const owed = cents(credit, 'Credit')
  const expected = cents(total, 'Sale total')
  const valid = (type === 'CASH' && owed === 0) || (type === 'CREDIT' && paid === 0)
    || (type === 'MIXED' && paid > 0 && owed > 0)
  if (!valid || paid + owed !== expected) {
    throw new WebsiteError(400, 'Cash and credit must match the payment type and sale total.')
  }
  return { cashAmount: paid / 100, creditAmount: owed / 100, totalAmount: expected / 100 }
}
