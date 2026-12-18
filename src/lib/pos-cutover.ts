// ZP-1181. Compare a frozen legacy snapshot. Never reconstruct older balances
// from mutable Product, Debtor or Creditor rows.
import type { PrismaClient, Prisma } from '@prisma/client'
import { addShopDays, isShopDay, shopDayOf, shopDayWindow, storedShopDay } from './shop-day'
import { getShopCalendar } from './shop-day-db'
import { DEBT_TX } from './sale-ledger-db'

function cents(value: number) {
  const n = Math.round(value * 100)
  if (!Number.isSafeInteger(n)) throw new Error('Invalid monetary total')
  return n
}

function dayFigures() {
  return { cash: 0, credit: 0, units: 0, expenses: 0, cashExpenses: 0, refunds: 0, collected: 0, paid: 0 }
}

export async function checkCutover(client: PrismaClient, through: string) {
  if (!isShopDay(through)) throw new Error('Expected a shop day')
  return client.$transaction(async tx => {
    await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY')
    return inspect(tx, through)
  }, { isolationLevel: 'RepeatableRead', timeout: 120_000 })
}

async function inspect(tx: Prisma.TransactionClient, through: string) {
  const cal = await getShopCalendar(tx)
  const end = shopDayWindow(through, cal).lt
  const findings = new Map<string, { count: number; examples: (number | string)[] }>()
  function flag(code: string, id: number | string) {
    const issue = findings.get(code) ?? { count: 0, examples: [] }
    issue.count++
    if (issue.examples.length < 20) issue.examples.push(id)
    findings.set(code, issue)
  }
  const days = new Map<string, ReturnType<typeof dayFigures>>()
  function dayOf(at: Date) {
    const day = shopDayOf(at, cal)
    if (!days.has(day)) days.set(day, dayFigures())
    return days.get(day)!
  }
  const orderBy = { id: 'asc' } as const
  const imports = await tx.importDocument.findMany({ orderBy, select: {
    id: true, status: true, importedRows: true, skippedRows: true, errorRows: true,
    totalRows: true, completedAt: true, _count: { select: { rows: true } },
  } })
  const completed = new Set<number>()
  let importedRows = 0
  for (const doc of imports) {
    if (doc.status === 'CANCELLED') continue
    if (doc.status !== 'COMPLETED') { flag('unfinishedImport', doc.id); continue }
    completed.add(doc.id)
    importedRows += doc.importedRows
    if (!doc.completedAt || doc.completedAt >= end) flag('checkImportDate', doc.id)
    if (doc.errorRows || doc.skippedRows || (doc.totalRows > 0 && doc.totalRows !== doc._count.rows) ||
      doc.importedRows + doc.skippedRows !== doc._count.rows) flag('checkImportRows', doc.id)
  }
  const sales = await tx.sale.findMany({ orderBy, select: {
    id: true, externalRef: true, saleDate: true, cancelledAt: true, status: true,
    totalAmount: true, cashAmount: true, creditAmount: true,
    payments: { where: { state: 'CONFIRMED', account: { channel: { in: ['BANK', 'ECOCASH', 'CARD_CLEARING'] } } },
      select: { amountCents: true } },
    items: { select: { id: true, productId: true, quantity: true, totalAmount: true } },
  } })
  const saleIds = new Set(sales.map(s => s.id))
  const importRows = new Set((await tx.importRow.findMany({
    where: { detectedRecordType: 'SALE', importDocument: { status: 'COMPLETED' } }, select: { id: true },
  })).map(r => r.id))
  const refs = new Map<string, number>()
  const lines = new Map<number, number>()
  const creditSales = new Map<number, number>()
  const products = await tx.product.findMany({ orderBy, select: {
    id: true, unitCostUsd: true, currentQuantity: true, sourceImportId: true, createdAt: true,
  } })
  const productIds = new Set(products.map(p => p.id))
  let grossCents = 0, cancelled = 0
  for (const s of sales) {
    if (s.saleDate >= end || (s.cancelledAt && s.cancelledAt >= end)) flag('laterSaleActivity', s.id)
    if (!s.externalRef?.trim()) flag('unkeyedReceipt', s.id)
    else if (s.externalRef.startsWith('import-row:')) {
      if (!importRows.has(Number(s.externalRef.slice(11)))) flag('orphanImportReceipt', s.id)
    } else {
      // Exact keys are already unique. Similar-looking keys require human review.
      const key = s.externalRef.trim().replace(/^receipt:/i, '').trim().replace(/\s+/g, ' ').toUpperCase()
      const first = refs.get(key)
      if (first !== undefined) flag('possibleDuplicateReceipts', first + '/' + s.id)
      else refs.set(key, s.id)
    }
    for (const item of s.items) {
      lines.set(item.id, s.id)
      if (!productIds.has(item.productId)) flag('orphanSaleProduct', item.id)
    }
    if (s.status === 'CANCELLED') { cancelled++; continue }
    if (s.status !== 'COMPLETED') { flag('unresolvedSale', s.id); continue }
    const total = cents(s.totalAmount)
    const electronic = s.payments.reduce((sum, p) => sum + p.amountCents, 0)
    if (total !== cents(s.cashAmount) + cents(s.creditAmount) + electronic) flag('salePaymentDifference', s.id)
    if (!s.items.length) flag('receiptWithoutLines', s.id)
    else if (total !== s.items.reduce((n, i) => n + cents(i.totalAmount), 0)) flag('saleLineDifference', s.id)
    if (s.creditAmount > 0) creditSales.set(s.id, cents(s.creditAmount))
    const day = dayOf(s.saleDate)
    day.cash += cents(s.cashAmount)
    day.credit += cents(s.creditAmount)
    day.units += s.items.reduce((n, i) => n + i.quantity, 0)
    grossCents += total
  }
  const refunds = await tx.saleRefund.findMany({ orderBy, select: {
    id: true, saleId: true, saleItemId: true, method: true, refundDate: true, voidedAt: true, amount: true,
  } })
  let refundCents = 0
  for (const r of refunds) {
    if (!saleIds.has(r.saleId) || (r.saleItemId !== null && lines.get(r.saleItemId) !== r.saleId)) flag('orphanRefund', r.id)
    if (r.refundDate >= end || (r.voidedAt && r.voidedAt >= end)) flag('laterRefundActivity', r.id)
    if (!r.voidedAt) refundCents += cents(r.amount)
    if (r.method === 'CASH') {
      dayOf(r.refundDate).refunds += cents(r.amount)
      if (r.voidedAt) dayOf(r.voidedAt).refunds -= cents(r.amount)
    }
  }

  const movements = await tx.stockMovement.findMany({ orderBy, select: {
    id: true, productId: true, quantity: true, openingBalance: true, closingBalance: true,
    movementDate: true, referenceType: true, referenceId: true, sourceImportId: true,
  } })
  const balances = new Map<number, number>()
  for (const m of movements) {
    if (m.movementDate >= end) flag('laterMovement', m.id)
    if (!productIds.has(m.productId)) flag('orphanMovementProduct', m.id)
    if (m.referenceType === 'SALE' && !saleIds.has(m.referenceId ?? -1)) flag('orphanMovementSale', m.id)
    if (m.sourceImportId !== null && !completed.has(m.sourceImportId)) flag('orphanMovementImport', m.id)
    const prior = balances.get(m.productId) ?? 0
    if (m.openingBalance !== prior || m.closingBalance !== m.openingBalance + m.quantity) flag('movementChainBreak', m.id)
    balances.set(m.productId, prior + m.quantity)
  }
  let units = 0, movementUnits = 0, knownCost = 0, unpricedUnits = 0
  for (const p of products) {
    const recorded = balances.get(p.id) ?? 0
    if (p.createdAt >= end) flag('laterProduct', p.id)
    if (p.sourceImportId !== null && !completed.has(p.sourceImportId)) flag('orphanProductImport', p.id)
    if (p.currentQuantity !== recorded || p.currentQuantity < 0) flag('stockDifference', p.id)
    units += p.currentQuantity
    movementUnits += recorded
    if (p.currentQuantity && !(p.unitCostUsd > 0)) {
      flag('missingCost', p.id)
      unpricedUnits += p.currentQuantity
    } else knownCost += p.currentQuantity * p.unitCostUsd
  }

  const account = { id: true, totalPaid: true, outstandingBalance: true, updatedAt: true, status: true } as const
  const debtors = await tx.debtor.findMany({ orderBy, select: { ...account, totalCreditAmount: true } })
  const creditors = await tx.creditor.findMany({ orderBy, select: { ...account, totalAmountOwed: true } })
  const payment = { id: true, transactionType: true, transactionDate: true, amount: true } as const
  const customerRows = await tx.debtorTransaction.findMany({ orderBy, select: {
    ...payment, account: { select: { channel: true } }, debtorId: true, referenceType: true, referenceId: true,
  } })
  const supplierRows = await tx.creditorTransaction.findMany({ orderBy, select: { ...payment, creditorId: true } })
  const debtIds = new Set(debtors.map(d => d.id))
  const supplierIds = new Set(creditors.map(c => c.id))
  const received = new Map<number, number>()
  const paid = new Map<number, number>()
  const linked = new Map<number, number>()
  const links = new Map<number, number>()
  for (const r of customerRows) {
    if (r.transactionDate >= end) flag('laterCustomerActivity', r.id)
    if (!debtIds.has(r.debtorId)) flag('orphanCustomerTransaction', r.id)
    if (r.referenceType === 'SALE' && !saleIds.has(r.referenceId ?? -1)) flag('orphanCustomerSale', r.id)
    const amount = cents(r.amount)
    if (r.transactionType === 'PAYMENT') {
      received.set(r.debtorId, (received.get(r.debtorId) ?? 0) + amount)
      if (!r.account || r.account.channel === 'CASH') dayOf(r.transactionDate).collected += amount
    } else {
      if (r.transactionType === DEBT_TX.SALE && r.referenceType === 'SALE' && r.referenceId !== null) {
        if (links.has(r.referenceId)) flag('duplicateCreditLink', r.id)
        links.set(r.referenceId, amount)
      }
      const delta = r.transactionType === DEBT_TX.SALE || r.transactionType === DEBT_TX.REFUND_VOIDED ? amount
        : r.transactionType === DEBT_TX.CANCELLED || r.transactionType === DEBT_TX.REFUND ? -amount : 0
      linked.set(r.debtorId, (linked.get(r.debtorId) ?? 0) + delta)
    }
  }
  for (const [id, amount] of creditSales) if (amount !== links.get(id)) flag('checkCreditReceipt', id)
  for (const r of supplierRows) {
    if (r.transactionDate >= end) flag('laterSupplierActivity', r.id)
    if (!supplierIds.has(r.creditorId)) flag('orphanSupplierTransaction', r.id)
    if (r.transactionType === 'PAYMENT') {
      paid.set(r.creditorId, (paid.get(r.creditorId) ?? 0) + cents(r.amount))
      dayOf(r.transactionDate).paid += cents(r.amount)
    }
  }
  function reconcile(rows: typeof debtors | typeof creditors, kind: 'customer' | 'supplier', payments: Map<number, number>) {
    let open = 0, outstandingCents = 0, calculatedCents = 0
    for (const r of rows) {
      const total = cents('totalCreditAmount' in r ? r.totalCreditAmount : r.totalAmountOwed)
      const balance = cents(r.outstandingBalance)
      const expected = total - cents(r.totalPaid)
      if (r.updatedAt >= end) flag(kind + 'UpdatedAfterCutoff', r.id)
      if (balance !== expected || balance < 0 || (r.status === 'PAID') !== (balance === 0)) flag(kind + 'BalanceDifference', r.id)
      if (cents(r.totalPaid) !== (payments.get(r.id) ?? 0)) flag(kind + 'PaymentHistoryGap', r.id)
      if (kind === 'customer' && total !== (linked.get(r.id) ?? 0)) flag('customerCreditHistoryGap', r.id)
      if (balance > 0) open++
      outstandingCents += balance
      calculatedCents += expected
    }
    return { accounts: rows.length, open, outstandingCents, calculatedCents }
  }
  const customers = reconcile(debtors, 'customer', received)
  const suppliers = reconcile(creditors, 'supplier', paid)

  const expenses = await tx.expense.findMany({ orderBy, select: { id: true, expenseDate: true, paymentMethod: true, amount: true } })
  for (const e of expenses) {
    if (e.expenseDate >= end) flag('laterExpense', e.id)
    const day = dayOf(e.expenseDate)
    day.expenses += cents(e.amount)
    if (e.paymentMethod === 'CASH') day.cashExpenses += cents(e.amount)
  }
  const tillFields = { openingCash: true, expectedClosingCash: true, actualCountedCash: true,
    debtorPaymentsReceived: true, creditorPaymentsMade: true, refundsPaid: true } as const
  const tills = await tx.cashPosition.findMany({ orderBy: { cashDate: 'asc' }, select: {
    ...tillFields, cashDate: true, cashSales: true, otherCashIn: true, expensesPaid: true,
  } })
  const closings = await tx.dayClosing.findMany({ orderBy: { closingDate: 'asc' }, select: {
    ...tillFields, closingDate: true, status: true, totalCashSales: true, totalCreditSales: true,
    totalExpenses: true, totalItemsSold: true, cashVariance: true,
  } })
  const cash = new Map(tills.map(t => [storedShopDay(t.cashDate), t]))
  const locked = new Map(closings.filter(c => c.status === 'CLOSED').map(c => [storedShopDay(c.closingDate), c]))
  for (const c of closings) if (c.status !== 'CLOSED') flag('unsignedDay', storedShopDay(c.closingDate))
  let previous: number | null = null
  for (const [day, t] of cash) {
    if (previous !== null && cents(t.openingCash) !== previous) flag('cashCarryDifference', day)
    previous = cents(t.actualCountedCash ?? t.expectedClosingCash)
  }
  for (const day of [...new Set([...days.keys(), ...cash.keys(), ...locked.keys(), through])].sort()) {
    if (day > through) flag('laterTradingDay', day)
    const facts = days.get(day) ?? dayFigures()
    const t = cash.get(day), c = locked.get(day)
    if (!c) flag('missingLock', day)
    if (!t) { flag('missingTill', day); continue }
    const expected = cents(t.openingCash) + facts.cash + facts.collected + cents(t.otherCashIn)
      - facts.cashExpenses - facts.paid - facts.refunds
    if (expected !== cents(t.expectedClosingCash) || facts.cash !== cents(t.cashSales)
      || facts.cashExpenses !== cents(t.expensesPaid) || facts.refunds !== cents(t.refundsPaid)
      || facts.collected !== cents(t.debtorPaymentsReceived) || facts.paid !== cents(t.creditorPaymentsMade)) {
      flag('tillDifference', day)
    }
    const counted = t.actualCountedCash === null ? null : cents(t.actualCountedCash)
    if (counted === null) flag('missingCount', day)
    else if (counted !== expected) flag('cashVariance', day)
    if (c && (cents(c.openingCash) !== cents(t.openingCash) || cents(c.expectedClosingCash) !== expected
      || c.actualCountedCash === null || cents(c.actualCountedCash) !== counted
      || c.cashVariance === null || cents(c.cashVariance) !== cents(c.actualCountedCash) - expected
      || cents(c.totalCashSales) !== facts.cash || cents(c.totalCreditSales) !== facts.credit
      || cents(c.totalExpenses) !== facts.expenses || c.totalItemsSold !== facts.units
      || cents(c.debtorPaymentsReceived) !== facts.collected || cents(c.creditorPaymentsMade) !== facts.paid
      || cents(c.refundsPaid) !== facts.refunds)) flag('lockedDayDifference', day)
  }
  const last = cash.get(through)
  return {
    through, firstPosDay: addShopDays(through, 1), boundaryUtc: end.toISOString(), harareFrom: cal.harareFrom,
    decision: findings.size ? 'HOLD' : 'REVIEW_WITH_OWNER',
    basis: 'Frozen snapshot in USD cents. Legacy history stays read-only. Carry approved balances once at the boundary.',
    stock: { products: products.length, movements: movements.length, units, movementUnits, knownCostCents: cents(knownCost), unpricedUnits },
    customers, suppliers,
    receipts: { rows: sales.length, cancelled, grossCents, refundCents, netCents: grossCents - refundCents },
    imports: { documents: imports.length, completed: completed.size, importedRows },
    till: { days: cash.size, lockedDays: locked.size, expectedCents: last ? cents(last.expectedClosingCash) : null,
      countedCents: last?.actualCountedCash == null ? null : cents(last.actualCountedCash) },
    findings: Object.fromEntries(findings),
  }
}
