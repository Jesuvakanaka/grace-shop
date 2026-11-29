// ZP-1125: Marketing Results counts credited sales and lists them (with their cost) over the same shop days, so a
// sale between 22:00 and 24:00 UTC at the edge of a period after S is in both or in neither.
import { describe, test, before, after } from 'node:test'
import assert from 'node:assert'
import prisma from '../src/lib/db'
import type { ShopCalendar } from '../src/lib/shop-day'
import { setShopCalendarForTests } from '../src/lib/shop-day-db'
import { loadTruth } from '../src/lib/marketing/results-truth-db'

const CAL: ShopCalendar = { harareFrom: '2035-03-10' }
const range = { from: '2035-03-12', to: '2035-03-14' }
const OWNER = 'zp1125-results'
const tag = Date.now().toString(36)
const ids = { campaign: 0, product: 0, sales: {} as Record<string, number> }

before(async () => {
  setShopCalendarForTests(CAL)
  ids.campaign = (await prisma.marketingCampaign.create({ data: { name: `ZP1125 results ${tag}`, status: 'ACTIVE', startsAt: new Date('2035-03-01T00:00:00Z') } })).id
  ids.product = (await prisma.product.create({ data: { itemNumber: `ZP1125-R-${tag}`, productName: 'ZP1125 results piece', unitCostUsd: 10, sellingPriceUsd: 30, currentQuantity: 10 } })).id
  const at: Record<string, string> = {
    lastDayIn: '2035-03-13T22:30:00Z', // 00:30 on the 14th in Harare: the period's last day
    afterLastDay: '2035-03-14T22:30:00Z', // 00:30 on the 15th: outside
    firstDayIn: '2035-03-11T22:30:00Z', // 00:30 on the 12th: the period's first day
    beforeFirstDay: '2035-03-11T21:30:00Z', // 23:30 on the 11th: outside
  }
  for (const [k, iso] of Object.entries(at)) {
    const s = await prisma.sale.create({ data: { saleDate: new Date(iso), paymentType: 'CASH', totalAmount: 30, cashAmount: 30, createdBy: OWNER, items: { create: [{ productId: ids.product, quantity: 1, unitPrice: 30, totalAmount: 30 }] } } })
    ids.sales[k] = s.id
    await prisma.marketingSaleAttribution.create({ data: { saleId: s.id, source: 'CUSTOMER_REPORTED', campaignId: ids.campaign, evidence: 'Demo', createdBy: OWNER, updatedBy: OWNER } })
  }
})

after(async () => {
  const saleIds = Object.values(ids.sales)
  await prisma.marketingSaleAttribution.deleteMany({ where: { saleId: { in: saleIds } } })
  await prisma.saleItem.deleteMany({ where: { saleId: { in: saleIds } } })
  await prisma.sale.deleteMany({ where: { id: { in: saleIds } } })
  await prisma.product.deleteMany({ where: { id: ids.product } })
  await prisma.marketingCampaign.deleteMany({ where: { id: ids.campaign } })
  setShopCalendarForTests(null)
  await prisma.$disconnect()
})

describe('Marketing Results over shop days', () => {
  test('a credited sale at 22:30 UTC on the last day of a period after S: count, list and money agree', async () => {
    const t = await loadTruth(prisma, range, { campaignId: ids.campaign })
    const want = [ids.sales.firstDayIn, ids.sales.lastDayIn].sort((a, b) => a - b)
    assert.deepStrictEqual(t.records.creditedSaleIds, want)
    assert.strictEqual(t.report.sales.creditedCount.value, 2)
    assert.strictEqual(t.report.sales.creditedNet.value, 60)
    assert.strictEqual(t.records.creditedSales.reduce((a, s) => a + s.total, 0), t.report.sales.creditedNet.value)
  })
})
