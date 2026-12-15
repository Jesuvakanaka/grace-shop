import { test } from 'node:test'
import assert from 'node:assert/strict'
import { propose, reverse, type Event, type Proposal } from '../src/lib/accounting/postings'

function balances(...entries: Proposal[]) {
  const result: Record<string, number> = {}
  for (const entry of entries) {
    let difference = 0
    for (const line of entry.lines) {
      const change = line.side === 'debit' ? line.cents : -line.cents
      difference += change
      result[line.account] = (result[line.account] ?? 0) + change
    }
    assert.equal(difference, 0)
  }
  return result
}

test('ZP-1212: opening funding followed by purchase, ten sales units and rent', () => {
  const funding = propose({ kind: 'capital', cents: 100000, to: 'bank' })
  const day = [
    propose({ kind: 'purchase', cents: 100000, from: 'bank' }),
    propose({ kind: 'sale', cents: 25000, allocations: [{ account: 'till', cents: 25000 }], stockCostCents: 10000 }),
    propose({ kind: 'expense', cents: 2000, from: 'till' }),
  ]
  assert.equal(funding.flow, 'financing')
  assert.equal(day.reduce((sum, p) => sum + p.cashChangeCents, 0), -77000)
  const b = balances(funding, ...day)
  assert.deepEqual(b, { bank: 0, capital: -100000, inventory: 90000, till: 23000,
    sales: -25000, costOfSales: 10000, operatingExpense: 2000 })
  assert.equal(-b.sales - b.costOfSales - b.operatingExpense, 13000)
})

const split = {
  kind: 'sale', cents: 10000, stockCostCents: 4500, allocations: [
    { account: 'till', cents: 4000 }, { account: 'wallet', cents: 3000 },
    { account: 'cardClearing', cents: 2000 }, { account: 'receivables', cents: 1000 },
  ],
} as const

test('split tender counts only available funds until settlement and collection', () => {
  const sale = propose(split)
  assert.equal(sale.cashChangeCents, 7000)
  const settlement = propose({ kind: 'cardSettlement', cents: 2000, feeCents: 40 })
  assert.equal(settlement.cashChangeCents, 1960)
  const collection = propose({ kind: 'collection', to: 'bank', cents: 1000 })
  assert.deepEqual(balances(sale, settlement, collection), {
    till: 4000, wallet: 3000, bank: 2960, fees: 40, sales: -10000,
    receivables: 0, cardClearing: 0, inventory: -4500, costOfSales: 4500,
  })
})

test('partial return restores only resalable cost, correction reverses all original lines', () => {
  const sale = propose(split)
  const returned = propose({ kind: 'return', cents: 1500, stockCostCents: 600,
    allocations: [{ account: 'wallet', cents: 1500 }] })
  assert.deepEqual(balances(returned), { wallet: -1500, returns: 1500, inventory: 600, costOfSales: -600 })
  const correction = reverse(sale)
  assert.equal(correction.cashChangeCents, -7000)
  assert.ok(Object.values(balances(sale, correction)).every(n => n === 0))
  assert.deepEqual(reverse(correction), sale)
})

test('supplier credit, transfers, equipment and drawings have distinct effects', () => {
  const entries = [
    propose({ kind: 'purchase', from: 'payables', cents: 1500 }),
    propose({ kind: 'paySupplier', from: 'bank', cents: 700 }),
    propose({ kind: 'transfer', from: 'till', to: 'bank', cents: 300 }),
    propose({ kind: 'equipment', from: 'bank', cents: 600 }),
    propose({ kind: 'drawings', from: 'wallet', cents: 200 }),
  ]
  assert.deepEqual(entries.map(e => [e.flow, e.cashChangeCents]), [
    ['operating', 0], ['operating', -700], ['internal', 0], ['investing', -600], ['financing', -200],
  ])
  assert.deepEqual(balances(...entries), { inventory: 1500, payables: -800, bank: -1000,
    till: -300, equipment: 600, drawings: 200, wallet: -200 })
})

test('reject mismatches, unsafe amounts and invalid movements', () => {
  const invalid: Event[] = [
    ...[9999, 10001, 0, -1, 1.25, NaN, Infinity].map(cents => ({ ...split, cents })),
    { ...split, stockCostCents: Number.MAX_SAFE_INTEGER },
    { ...split, allocations: [] },
    { kind: 'transfer', from: 'bank', to: 'bank', cents: 100 },
    { kind: 'cardSettlement', cents: 100, feeCents: 101 },
    { kind: 'cardSettlement', cents: 100, feeCents: -1 },
  ]
  for (const event of invalid) assert.throws(() => propose(event))
  assert.throws(() => reverse({ flow: 'operating', cashChangeCents: 0, lines: [
    { side: 'debit', account: 'bank', cents: 100 }, { side: 'credit', account: 'sales', cents: 99 },
  ] }), /Unbalanced/)
})
