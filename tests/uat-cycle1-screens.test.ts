// Cycle 1 UAT: the words and sums the shop screens show. Pure: no database, no browser.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { closeQuestion, closedByOther, closingNeeds, countAgainMessage } from '../src/lib/closing-checks'
import { matchingProducts, saleTotal } from '../src/lib/daily-log-payloads'
import { accountStatus, debtorEntryWords } from '../src/lib/report-records'
import { closedDayMessage } from '../src/lib/shop-day'
import { receiptNumber, saleName } from '../src/lib/sales-ledger'

test('Close Day says what is missing, and zero is a count', () => {
  assert.match(closingNeeds('', '')!, /the cash counted .* and the manager/)
  assert.match(closingNeeds('-1', 'Ann')!, /the cash counted/)
  assert.match(closingNeeds('5', ' ')!, /^To close the day, enter the manager/)
  assert.equal(closingNeeds('0', 'Ann'), null)
})

test('the question before locking names the day, the count and the difference', () => {
  const q = closeQuestion('2026-12-29', 10.9, 0.9)
  assert.equal(q.title, 'Close Tuesday 29 December 2026?')
  assert.match(q.message, /Expected cash is \$10\.90 and you counted \$0\.90\. The till is short by \$10\.00\./)
  assert.match(closeQuestion('2026-12-29', 1, 3).message, /over by \$2\.00/)
  assert.match(closeQuestion('2026-12-29', 0.3, 0.1 + 0.2).message, /The till matches/)
})

test('a changed or already closed day is explained', () => {
  assert.match(countAgainMessage(0.9), /The earlier count was \$0\.90\. Check the new figures, count the cash again/)
  assert.doesNotMatch(countAgainMessage(null), /earlier count/)
  assert.match(closedByOther({ signOffName: 'Ann' }), /already closed and signed by Ann/)
  assert.match(closedDayMessage('2026-12-29', true), /^Today \(Tuesday 29 December 2026\) is already closed/)
})

test('the sale form shows the price times the quantity, and finds products by number or name', () => {
  assert.deepEqual(saleTotal({ sellingPriceUsd: 10 }, '2'), { quantity: 2, price: 10, total: 20 })
  assert.equal(saleTotal({ sellingPriceUsd: 0.1 }, '3')!.total, 0.3)
  for (const q of ['', '0', '1.5', '-1']) assert.equal(saleTotal({ sellingPriceUsd: 10 }, q), null)
  const list = [['1', 'Red dress'], ['10', 'Blue dress'], ['2', 'Hat']].map(([itemNumber, productName], id) => ({ id, itemNumber, productName, currentQuantity: 1, sellingPriceUsd: 1 }))
  const found = (search: string, chosen = '') => matchingProducts(list, search, chosen).map(p => p.id)
  assert.deepEqual(found('dress BLUE'), [1])
  assert.deepEqual(found('hat', '0'), [0, 2], 'the chosen product stays in the list')
  assert.deepEqual(found(''), [0, 1, 2])
})

test('states, entries and sales are named in words', () => {
  assert.deepEqual(['OPEN', 'PART_PAID', 'PAID', undefined].map(accountStatus), ['Owing', 'Part paid', 'Paid', 'Owing'])
  assert.deepEqual(debtorEntryWords({ transactionType: 'CREDIT_SALE', referenceId: 3 }), { words: 'Bought on credit (Sale 3)', sign: '+' })
  assert.equal(debtorEntryWords({ transactionType: 'PAYMENT' }).sign, '−')
  assert.equal(saleName(3, receiptNumber('receipt:0042')), 'Sale 3 · Receipt 0042')
  assert.equal(saleName(3, receiptNumber('import-row:9')), 'Sale 3')
})
