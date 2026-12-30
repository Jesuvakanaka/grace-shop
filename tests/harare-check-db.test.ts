// ZP-1125: `npm run harare:check` is read only, prints S and totals only, keeps closed days before S unchanged, and
// reports a closed day after S that no longer matches what was closed.
import { describe, test, before, after } from 'node:test'
import assert from 'node:assert'
import prisma from '../src/lib/db'
import { addShopDays, shopDayDate, type ShopCalendar } from '../src/lib/shop-day'
import { setShopCalendarForTests } from '../src/lib/shop-day-db'
import { createSale } from '../src/lib/sales'
import { createExpense } from '../src/lib/expenses'
import { closeDayClosing, createOrUpdateDayClosing } from '../src/lib/closing'
import { harareCheck } from '../src/lib/harare-check'

const S = '2034-02-10'
const CAL: ShopCalendar = { harareFrom: S }
const DAYS = [-2, -1, 0, 1].map((n) => addShopDays(S, n))
const ACTOR = 'zp1125-check'
const range = { gte: shopDayDate(addShopDays(S, -5)), lt: shopDayDate(addShopDays(S, 5)) }
let productId = 0

async function cleanup() {
  const ids = (await prisma.sale.findMany({ where: { createdBy: ACTOR }, select: { id: true } })).map((s) => s.id)
  await prisma.stockMovement.deleteMany({ where: { referenceType: 'SALE', referenceId: { in: ids } } })
  await prisma.saleItem.deleteMany({ where: { saleId: { in: ids } } })
  await prisma.sale.deleteMany({ where: { id: { in: ids } } })
  await prisma.expense.deleteMany({ where: { createdBy: ACTOR } })
  await prisma.stockMovement.deleteMany({ where: { product: { itemNumber: { startsWith: 'ZP1125-CHECK' } } } })
  await prisma.product.deleteMany({ where: { itemNumber: { startsWith: 'ZP1125-CHECK' } } })
  await prisma.cashPosition.deleteMany({ where: { cashDate: range } })
  await prisma.dayClosing.deleteMany({ where: { closingDate: range } })
}

/** A db that records every model call, to prove the check only reads. */
function watched() {
  const calls: string[] = []
  const db = new Proxy(prisma, {
    get(target, model: string) {
      const v = (target as unknown as Record<string, unknown>)[model] as Record<string, unknown> | ((...a: unknown[]) => unknown) | undefined
      if (v && typeof v === 'object' && typeof v.findMany === 'function') {
        return new Proxy(v, { get(m, op: string) { const f = m[op]; return typeof f === 'function' ? (...a: unknown[]) => { calls.push(`${model}.${op}`); return (f as (...x: unknown[]) => unknown).apply(m, a) } : f } })
      }
      if (typeof v === 'function' && model.startsWith('$')) return (...a: unknown[]) => { calls.push(model); return v.apply(target, a) }
      return v
    },
  })
  return { db, calls }
}

before(async () => {
  setShopCalendarForTests(CAL)
  await cleanup()
  productId = (await prisma.product.create({ data: { itemNumber: `ZP1125-CHECK-${Date.now().toString(36)}`, productName: 'Check dress', currentQuantity: 100, sellingPriceUsd: 10 } })).id
  for (const day of DAYS) {
    for (const h of [0.5, 10, 22.5, 23.5]) {
      const t = new Date(new Date(`${day}T00:00:00Z`).getTime() + h * 3_600_000)
      await createSale({ saleDate: t, paymentType: 'CASH', items: [{ productId, quantity: 1, unitPrice: 10 }], cashAmount: 10, customerName: 'Demo Customer Rudo', customerPhone: '+263770000600', createdBy: ACTOR })
      await createExpense({ expenseDate: t, category: 'Other', description: 'Demo rent for Rudo', amount: 2, createdBy: ACTOR })
    }
  }
  for (const day of DAYS) {
    const d = await createOrUpdateDayClosing(day, { createdBy: ACTOR, signOffName: 'Demo Owner' })
    await closeDayClosing(d.id, 'Demo Owner', d.expectedClosingCash, ACTOR)
  }
})

after(async () => {
  await cleanup()
  setShopCalendarForTests(null)
  await prisma.$disconnect()
})

describe('harare:check', () => {
  test('says S, keeps closed days before S unchanged, and closed days from S on match what was closed', async () => {
    const r = await harareCheck(prisma)
    assert.strictEqual(r.harareFrom, S)
    assert.match(r.lines[0], /^S = 2034-02-10: the shop moved to Harare days on Friday 10 February 2034\. .*22 hours long\.$/)
    const mine = (day: string) => r.lines.find((l) => l.startsWith(day))!
    assert.match(mine('2034-02-08'), /before S, 24h {2}same window as before; matches what was closed: 4 sales, cash \$40\.00/)
    assert.match(mine('2034-02-09'), /before S, 24h {2}same window as before; matches what was closed: 4 sales, cash \$40\.00/)
    // Day S: 00:30 and 10:00 UTC only (22:30 and 23:30 UTC are already the 11th in Harare).
    assert.match(mine('2034-02-10'), /S, 22h {2}matches what was closed: 2 sales, cash \$20\.00, credit \$0\.00, expenses \$4\.00/)
    // The 11th: 22:30 and 23:30 UTC on the 10th, then 00:30 and 10:00 UTC on the 11th.
    assert.match(mine('2034-02-11'), /after S, 24h {2}matches what was closed: 4 sales, cash \$40\.00/)
    assert.ok(r.ok)
    assert.deepStrictEqual(r.changed, [])
    assert.ok(!r.differ.some((d) => DAYS.includes(d)))
  })

  test('only reads, and prints dates and totals only (no names, phone numbers or notes)', async () => {
    const { db, calls } = watched()
    const r = await harareCheck(db as typeof prisma)
    assert.ok(calls.length > 0)
    for (const c of calls) assert.match(c, /^\w+\.(findMany|findUnique|findFirst|aggregate|count)$/, c)
    const text = r.lines.join('\n')
    for (const secret of ['Rudo', '263770000600', 'Demo Owner', 'Demo rent']) assert.ok(!text.includes(secret), secret)
  })

  test('a closed day before S that no longer matches what was closed is counted too, and the summary says what the window line proves', async () => {
    const late = await prisma.sale.create({ data: { saleDate: new Date('2034-02-09T08:00:00Z'), paymentType: 'CASH', totalAmount: 5, cashAmount: 5, createdBy: ACTOR } })
    try {
      const r = await harareCheck(prisma)
      assert.ok(r.differ.includes('2034-02-09'))
      assert.match(r.lines.find((l) => l.startsWith('2034-02-09'))!, /same window as before; differs from what was closed/)
      assert.ok(r.lines.some((l) => /closed days? before S: all unchanged \(a day before S keeps its UTC window by the rule, so this line confirms the code, not the records\)\./.test(l)))
      assert.ok(r.ok)
    } finally {
      await prisma.sale.delete({ where: { id: late.id } })
    }
  })

  test('a closed day after S that no longer matches its money is reported plainly', async () => {
    const late = await prisma.sale.create({ data: { saleDate: new Date('2034-02-11T08:00:00Z'), paymentType: 'CASH', totalAmount: 5, cashAmount: 5, createdBy: ACTOR } })
    try {
      const r = await harareCheck(prisma)
      assert.ok(r.differ.includes('2034-02-11'))
      assert.match(r.lines.find((l) => l.startsWith('2034-02-11'))!, /differs from what was closed \(closed with cash \$40\.00, credit \$0\.00, expenses \$8\.00\): 5 sales, cash \$45\.00/)
      assert.match(r.lines[r.lines.length - 1], /closed days? \(either side of S\) differ from what was closed.*2034-02-11/)
      assert.ok(r.ok, 'a difference after S is reported, not a failure of the switch')
    } finally {
      await prisma.sale.delete({ where: { id: late.id } })
    }
  })
})
