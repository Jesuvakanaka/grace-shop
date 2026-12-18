import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import db from '../src/lib/db'
import { fundsReport, ledgerCode, moveFunds } from '../src/lib/accounting/funds'
import { openPeriod, postBatch } from '../src/lib/accounting/journal'
import { propose } from '../src/lib/accounting/postings'
import { shopToday } from '../src/lib/shop-day-db'
import { addShopDays } from '../src/lib/shop-day'

test('USD money locations in a synthetic shop', async t => {
  const previous = process.env.GRACE_SHOP_KEY
  const shop = 'demo-' + randomUUID().slice(0, 8)
  process.env.GRACE_SHOP_KEY = shop
  t.after(() => {
    if (previous === undefined) delete process.env.GRACE_SHOP_KEY
    else process.env.GRACE_SHOP_KEY = previous
  })
  const owner = { username: 'demo', userId: 1, role: 'OWNER' as const, shop }
  const day = await shopToday(db)
  await openPeriod(owner, day)
  const report = () => fundsReport(owner, day)
  const snapshot = async () => (await report()).rows.map(row => Number(row.closing))
  const sale = async (channel: 'ECOCASH' | 'CARD_CLEARING', cents: number) => {
    const facility = await db.paymentAccount.findUniqueOrThrow({ where: { code: 'POS_' + channel + '_USD' } })
    await postBatch(owner, [{ day, sourceEvent: 'test:' + channel, proposal: propose({
      kind: 'sale', cents, stockCostCents: 0, allocations: [{ account: ledgerCode[facility.channel], cents }],
    }) }])
  }
  await t.test('initial till and confirmed wallet receipt', async () => {
    await moveFunds(owner, day, 'opening', 'till', 5000, randomUUID())
    await sale('ECOCASH', 6500)
    assert.deepEqual(await snapshot(), [5000, 0, 6500, 0])
  })
  await t.test('deposit retry preserves total and sales', async () => {
    const key = randomUUID()
    const transfer = () => moveFunds(owner, day, 'till', 'bank', 3000, key)
    await Promise.all([transfer(), transfer()])
    assert.deepEqual(await snapshot(), [2000, 3000, 6500, 0])
    assert.equal(Number((await report()).spendable), 11500)
    const sales = await db.journalLine.findMany({ where: { code: 'sales' } })
    assert.deepEqual(sales.map(line => Number(line.cents)), [6500])
    await assert.rejects(moveFunds(owner, day, 'till', 'bank', 3000, randomUUID()), /Insufficient/)
  })
  await t.test('card clearing rolls forward separately', async () => {
    await sale('CARD_CLEARING', 4200)
    assert.equal(Number((await report()).spendable), 11500)
    const tomorrow = await fundsReport(owner, addShopDays(day, 1))
    assert.deepEqual(tomorrow.rows.map(row => Number(row.opening)), [2000, 3000, 6500, 4200])
    await assert.rejects(moveFunds(owner, day, 'cardClearing', 'bank', 1, randomUUID()))
  })
  await t.test('owner only within shop', async () => {
    await assert.rejects(fundsReport({ ...owner, shop: 'other' }, day))
    await assert.rejects(moveFunds({ ...owner, role: 'STAFF' }, day, 'bank', 'wallet', 1, randomUUID()))
  })
})
