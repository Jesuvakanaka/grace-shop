import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { PrismaClient } from '@prisma/client'
import dbSafety from '../scripts/lib/db-safety.js'
import { checkCutover } from '../src/lib/pos-cutover'
import { setShopCalendarForTests } from '../src/lib/shop-day-db'

const through = '2025-04-28'
const at = new Date(through + 'T12:00:00Z')
const day = new Date(through + 'T00:00:00Z')

async function populate(db: PrismaClient) {
  const doc = await db.importDocument.create({ data: {
    filename: 'Private spreadsheet', documentType: 'PRODUCT_LIST', status: 'COMPLETED', completedAt: at,
    totalRows: 1, importedRows: 1, rows: { create: { rowNumber: 2, status: 'IMPORTED' } },
  } })
  const product = await db.product.create({ data: {
    itemNumber: 'D101', productName: 'Dress', createdAt: at, updatedAt: at, sourceImportId: doc.id,
    unitCostUsd: 10, openingQuantity: 22, currentQuantity: 20,
  } })
  const sale = await db.sale.create({ data: {
    saleDate: at, paymentType: 'MIXED', totalAmount: 50, cashAmount: 30, creditAmount: 20,
    externalRef: 'receipt:Private ABC', customerName: 'Private customer',
    items: { create: { productId: product.id, quantity: 2, unitPrice: 25, totalAmount: 50 } },
  } })
  await db.stockMovement.createMany({ data: [
    { productId: product.id, movementDate: at, movementType: 'OPENING_BALANCE', quantity: 22,
      openingBalance: 0, closingBalance: 22, sourceImportId: doc.id },
    { productId: product.id, movementDate: at, movementType: 'SALE', quantity: -2,
      openingBalance: 22, closingBalance: 20, referenceType: 'SALE', referenceId: sale.id },
  ] })
  await db.debtor.create({ data: { customerName: 'Private customer', updatedAt: at,
    totalCreditAmount: 20, totalPaid: 5, outstandingBalance: 15, status: 'PART_PAID',
    transactions: { create: [
      { transactionType: 'CREDIT_SALE', referenceType: 'SALE', referenceId: sale.id, transactionDate: at, amount: 20 },
      { transactionType: 'PAYMENT', transactionDate: at, amount: 5 },
    ] },
  } })
  await db.creditor.create({ data: { creditorName: 'Private supplier', updatedAt: at,
    totalAmountOwed: 100, totalPaid: 10, outstandingBalance: 90, status: 'PART_PAID',
    transactions: { create: { transactionType: 'PAYMENT', transactionDate: at, amount: 10 } },
  } })
  await db.expense.create({ data: { expenseDate: at, category: 'Rent', description: 'Private', amount: 4 } })
  await db.saleRefund.create({ data: { saleId: sale.id, method: 'CASH', amount: 1, reason: 'Private', refundDate: at } })
  const till = { openingCash: 50, debtorPaymentsReceived: 5, creditorPaymentsMade: 10,
    refundsPaid: 1, expectedClosingCash: 70, actualCountedCash: 70 }
  await db.cashPosition.create({ data: { ...till, cashDate: day, cashSales: 30, expensesPaid: 4, variance: 0 } })
  await db.dayClosing.create({ data: { ...till, closingDate: day, totalCashSales: 30, totalCreditSales: 20,
    totalExpenses: 4, totalItemsSold: 2, status: 'CLOSED', cashVariance: 0 } })
}

test('compare an isolated populated copy, stop on discrepancies and leave records unchanged', async () => {
  dbSafety.assertDestructiveDbAllowed('POS synthetic cutover test')
  const url = new URL(process.env.DATABASE_URL!)
  url.search = ''
  url.pathname = '/postgres'
  const created: string[] = []
  const name = 'pos_check_' + randomUUID().replaceAll('-', '')
  const copy = name + '_copy'
  const run = (sql: string) => execFileSync('psql', [url.href, '-v', 'ON_ERROR_STOP=1', '-q', '-c', sql])
  const env = (database: string) => {
    const endpoint = new URL('/' + database, url).href
    return { ...process.env, DATABASE_URL: endpoint, DIRECT_URL: endpoint }
  }
  const source = new PrismaClient({ datasourceUrl: env(name).DATABASE_URL })
  const db = new PrismaClient({ datasourceUrl: env(copy).DATABASE_URL })
  try {
    run('CREATE DATABASE ' + name)
    created.push(name)
    execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'deploy'], { env: env(name), stdio: 'pipe' })
    await populate(source)
    await source.$disconnect()
    run('CREATE DATABASE ' + copy + ' TEMPLATE ' + name)
    created.push(copy)
    const cli = (arg: string) => spawnSync(process.execPath, ['--import', 'tsx', 'scripts/pos-check.ts', arg],
      { env: env(copy), encoding: 'utf8' })
    assert.equal(cli('2025-02-30').status, 2)
    const good = cli(through)
    assert.equal(good.status, 0, good.stderr)
    assert.doesNotMatch(good.stdout, /private/i)
    const report = await checkCutover(db, through)
    assert.deepEqual(JSON.parse(good.stdout), report)
    assert.deepEqual(report.findings, {})
    assert.deepEqual(report.stock, { products: 1, movements: 2, units: 20, movementUnits: 20, knownCostCents: 20000, unpricedUnits: 0 })
    assert.equal(report.customers.outstandingCents, 1500)
    assert.equal(report.suppliers.outstandingCents, 9000)
    assert.equal(report.till.countedCents, 7000)
    assert.equal(report.receipts.netCents, 4900)
    assert.equal(report.imports.importedRows, 1)
    assert.equal(report.firstPosDay, '2025-04-29')
    assert.equal(report.boundaryUtc, '2025-04-29T00:00:00.000Z')
    setShopCalendarForTests({ harareFrom: '2025-04-01' })
    assert.equal((await checkCutover(db, through)).boundaryUtc, '2025-04-28T22:00:00.000Z')
    setShopCalendarForTests(null)
    assert.equal((await checkCutover(db, '2025-04-27')).decision, 'HOLD')

    await db.product.updateMany({ data: { unitCostUsd: 0, currentQuantity: 19, sourceImportId: 999 } })
    await db.stockMovement.updateMany({ where: { referenceType: 'SALE' }, data: { referenceId: 999 } })
    await db.sale.create({ data: { saleDate: at, paymentType: 'CASH', cashAmount: 1,
      totalAmount: 1, externalRef: 'receipt:private   abc' } })
    await db.debtor.updateMany({ data: { outstandingBalance: 22 } })
    await db.creditor.updateMany({ data: { outstandingBalance: 91 } })
    const snapshot = () => execFileSync('pg_dump', ['--data-only', '--inserts', env(copy).DATABASE_URL],
      { encoding: 'utf8' }).split('\n').filter(line => line.startsWith('INSERT') || line.startsWith('SELECT pg_catalog.setval')).sort()
    const before = snapshot()
    assert.ok(before.length > 10)
    const bad = cli(through)
    assert.equal(bad.status, 1, bad.stderr)
    assert.doesNotMatch(bad.stdout, /private/i)
    const result = JSON.parse(bad.stdout)
    assert.equal(result.decision, 'HOLD')
    for (const issue of ['missingCost', 'stockDifference', 'orphanMovementSale', 'orphanProductImport',
      'possibleDuplicateReceipts', 'receiptWithoutLines', 'customerBalanceDifference',
      'supplierBalanceDifference', 'lockedDayDifference', 'tillDifference']) {
      assert.equal(result.findings[issue]?.count, 1, issue)
    }
    assert.deepEqual(snapshot(), before)
  } finally {
    setShopCalendarForTests(null)
    await Promise.all([source.$disconnect(), db.$disconnect()])
    for (const database of created.reverse()) run('DROP DATABASE ' + database + ' WITH (FORCE)')
  }
})
