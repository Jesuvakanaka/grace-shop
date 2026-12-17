import type { findLabel } from './labels'

export type Label = NonNullable<Awaited<ReturnType<typeof findLabel>>>
export type BasketLine = Label & { units: number; discountRequestId?: number; approvedCents?: number }
export type Draft = { id: string; revision: number; lines: BasketLine[] }

export function price(line: BasketLine) {
  return line.approvedCents ?? Math.round(line.sellingPriceUsd * 100)
}

export function total(lines: BasketLine[]) {
  return lines.reduce((sum, line) => sum + price(line) * line.units, 0)
}

export function saleLines(lines: BasketLine[]) {
  return lines.map(line => ({
    productId: line.productId, variantId: line.id, quantity: line.units,
    unitPrice: price(line) / 100, discountRequestId: line.discountRequestId,
  }))
}

export function addLabel(lines: BasketLine[], label: Label) {
  const existing = lines.find(l => l.id === label.id)
  if (existing?.discountRequestId) throw new Error('A discount covers one unit. Remove it before increasing quantity.')
  const units = (existing?.units ?? 0) + 1
  if (units > label.quantity) throw new Error('Only ' + label.quantity + ' available for ' + label.sku)
  if (!existing && lines.length >= 100) throw new Error('Maximum of 100 different items.')
  const next = { ...label, units }
  return existing ? lines.map(l => l === existing ? next : l) : [...lines, next]
}
