// ZP-1125: the CI fixture for `npm run harare:check`: closed days on both sides of this database's switch day S.
// Test databases only (GRACE_ENV=test, a database on this machine, no day closed yet). Writes through the real money
// paths: sales (some at 22:30 and 23:30 UTC, which are the next day in Harare after S), expenses, and day closings.
//
//   GRACE_ENV=test npm run harare:fixture && npm run harare:check
import prisma from '../src/lib/db'
import { addShopDays, shopDayWindow } from '../src/lib/shop-day'
import { getShopCalendar } from '../src/lib/shop-day-db'
import { createSale } from '../src/lib/sales'
import { createExpense } from '../src/lib/expenses'
import { closeDayClosing, createOrUpdateDayClosing } from '../src/lib/closing'
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { checkDestructiveDbAllowed } = require('./lib/db-safety')

const ACTOR = 'harare-fixture'
const HOUR = 3_600_000

async function main() {
  if (process.env.GRACE_ENV !== 'test') throw new Error('Only on a test database (GRACE_ENV=test).')
  const safe = checkDestructiveDbAllowed(process.env)
  if (!safe.allowed) throw new Error(`Refused: ${safe.reason}`)
  if (await prisma.dayClosing.count()) throw new Error('This database already has day closings; use a fresh test database.')
  const { harareFrom: S } = await getShopCalendar(prisma)
  if (!S) throw new Error('This database has no switch day, so there is nothing to check either side of.')
  const cal = { harareFrom: S }
  const product = await prisma.product.create({ data: { itemNumber: `HARARE-FIXTURE-${Date.now().toString(36)}`, productName: 'Fixture dress', currentQuantity: 1000 } })
  for (const day of [-2, -1, 0, 1].map((n) => addShopDays(S, n))) {
    const w = shopDayWindow(day, cal)
    const dayStart = new Date(`${day}T00:00:00.000Z`).getTime()
    const moments = [w.gte.getTime() + HOUR / 2, dayStart + 10 * HOUR, dayStart + 22.5 * HOUR, dayStart + 23.5 * HOUR]
    for (const [i, t] of moments.entries()) {
      // A sale is only accepted at the product's own price (ZP-1688).
      await prisma.product.update({ where: { id: product.id }, data: { sellingPriceUsd: 10 + i } })
      await createSale({ saleDate: new Date(t), paymentType: 'CASH', items: [{ productId: product.id, quantity: 1, unitPrice: 10 + i }], cashAmount: 10 + i, createdBy: ACTOR })
      await createExpense({ expenseDate: new Date(t), category: 'Other', description: 'Fixture expense', amount: 1 + i, createdBy: ACTOR })
    }
  }
  // Close in order, as a shop would, once each day's money is in.
  for (const day of [-2, -1, 0, 1].map((n) => addShopDays(S, n))) {
    const draft = await createOrUpdateDayClosing(day, { createdBy: ACTOR, signOffName: 'Fixture' })
    await closeDayClosing(draft.id, 'Fixture', draft.expectedClosingCash, ACTOR)
  }
  console.log(`harare-fixture: closed ${addShopDays(S, -2)} to ${addShopDays(S, 1)} around S = ${S}.`)
}

main()
  .then(() => prisma.$disconnect())
  .catch(async (error) => {
    console.error('harare-fixture could not run:', error instanceof Error ? error.message : 'unknown error')
    await prisma.$disconnect()
    process.exit(1)
  })
