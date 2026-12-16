// ZP-1155: what each of the four Daily Log forms sends. Pure: no database, no browser.
import { describe, test } from 'node:test'
import assert from 'node:assert'
import { EMPTY_EXPENSE, EMPTY_PAYMENT, EMPTY_SALE, expensePayload, paymentPayload, salePayload } from '../src/lib/daily-log-payloads'
import { toReportResult, reportUrl, REPORT_TYPES } from '../src/lib/report-records'

const now = new Date('2026-12-15T09:30:00.000Z')
const products = [{ id: 3, itemNumber: 'A3', productName: 'Dress', currentQuantity: 5, sellingPriceUsd: 12.5 }]

describe('sale', () => {
  test('a cash sale is the price times the quantity, all cash', () => {
    const req = salePayload({ ...EMPTY_SALE, productId: '3', quantity: '2', receipt: ' 0042 ' }, products, now)
    assert.ok(!('invalid' in req))
    assert.strictEqual(req.url, '/api/sales')
    assert.deepStrictEqual(req.body, {
      saleDate: now, paymentType: 'CASH', customerName: null, customerPhone: null, cashAmount: 25, creditAmount: 0,
      notes: null, receiptRef: '0042', items: [{ productId: 3, quantity: 2, unitPrice: 12.5 }],
    })
  })
  test('a credit sale on an existing account names the account and is all credit', () => {
    const req = salePayload({ ...EMPTY_SALE, productId: '3', paymentType: 'CREDIT', account: '9' }, products, now)
    assert.ok(!('invalid' in req))
    assert.strictEqual(req.body.debtorId, 9)
    assert.strictEqual(req.body.newDebtor, undefined)
    assert.strictEqual(req.body.cashAmount, 0)
    assert.strictEqual(req.body.creditAmount, 12.5)
  })
  test('a credit sale on a new account asks for one, with the name and phone typed', () => {
    const req = salePayload({ ...EMPTY_SALE, productId: '3', paymentType: 'CREDIT', account: 'new', customerName: 'Sam', customerPhone: '0772' }, products, now)
    assert.ok(!('invalid' in req))
    assert.strictEqual(req.body.newDebtor, true)
    assert.strictEqual(req.body.debtorId, undefined)
    assert.strictEqual(req.body.customerName, 'Sam')
    assert.strictEqual(req.body.customerPhone, '0772')
  })
  test('no product chosen is refused before anything is sent', () => {
    assert.deepStrictEqual(salePayload(EMPTY_SALE, products, now), { invalid: 'Please select a product' })
  })
})

describe('expense', () => {
  test('sends the amount as a number and empty optional fields as null', () => {
    const req = expensePayload({ ...EMPTY_EXPENSE, category: 'Logistics', amount: '150.00', description: 'Customs' }, now)
    assert.strictEqual(req.url, '/api/expenses')
    assert.deepStrictEqual(req.body, { expenseDate: now, category: 'Logistics', description: 'Customs', amount: 150, paymentMethod: 'CASH', paidTo: null, notes: null })
  })
})

describe('debtor and creditor payments', () => {
  test('a debtor payment goes to that debtor', () => {
    const req = paymentPayload('debtor', { accountId: '4', amount: '10', notes: '' })
    assert.ok(!('invalid' in req))
    assert.strictEqual(req.url, '/api/debtors/4/payment')
    assert.deepStrictEqual(req.body, { amount: 10, notes: null })
    assert.strictEqual(req.success, 'Debtor payment received successfully!')
  })
  test('a creditor payment goes to that creditor', () => {
    const req = paymentPayload('creditor', { accountId: '6', amount: '7.5', notes: 'part' })
    assert.ok(!('invalid' in req))
    assert.strictEqual(req.url, '/api/creditors/6/payment')
    assert.deepStrictEqual(req.body, { amount: 7.5, notes: 'part' })
  })
  test('no account chosen is refused', () => {
    assert.deepStrictEqual(paymentPayload('debtor', EMPTY_PAYMENT), { invalid: 'Please select a debtor' })
    assert.deepStrictEqual(paymentPayload('creditor', EMPTY_PAYMENT), { invalid: 'Please select a creditor' })
  })
})

describe('report responses', () => {
  test('each report has a URL, and day reports use the day', () => {
    for (const t of REPORT_TYPES) assert.match(reportUrl(t, '2026-12-15', '3'), /^\/api\//)
    assert.strictEqual(reportUrl('cash', '2026-12-15', ''), '/api/cash?date=2026-12-15')
    assert.strictEqual(reportUrl('ledger', '', '3'), '/api/stock-movements?productId=3')
  })
  test('a list report must be a list and a day report an object, or the report is unavailable', () => {
    assert.deepStrictEqual(toReportResult('debtors', []), { type: 'debtors', rows: [] })
    assert.deepStrictEqual(toReportResult('cash', { openingCash: 1 }), { type: 'cash', record: { openingCash: 1 } })
    assert.throws(() => toReportResult('sales', {}), /Sales report unavailable/)
    assert.throws(() => toReportResult('closing', []), /Closing report unavailable/)
    assert.throws(() => toReportResult('cash', null), /Cash report unavailable/)
  })
})
