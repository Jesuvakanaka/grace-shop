// Cycle 1 UAT defects ZP-1686 to ZP-1691: the server side, through the same routes the screens use.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import db from '../src/lib/db'
import { createToken } from '../src/lib/auth'
import { createExpense } from '../src/lib/expenses'
import { createSale } from '../src/lib/sales'
import { getDashboardData } from '../src/lib/dashboard'
import { createProduct, getAllProducts } from '../src/lib/products'
import { getStockMovements } from '../src/lib/stock'
import { GET as getCash, POST as postCash } from '../src/app/api/cash/route'
import { GET as getClosing, POST as postClosing } from '../src/app/api/closing/route'
import { POST as postClose } from '../src/app/api/closing/[id]/close/route'
import { POST as postSale } from '../src/app/api/sales/route'
import { shopDayDate } from '../src/lib/shop-day'

const actor = 'zp1686-tests'
const days = ['2082-04-11', '2082-04-12', '2082-04-13', '2082-04-14', '2082-04-15']
const at = (day: string) => new Date(day + 'T12:00:00Z')
const ids: number[] = []
let owner: string, staff: string
const post = (token: string, body: unknown) => new Request('http://localhost/api/test', {
  method: 'POST', headers: { cookie: 'auth-token=' + token, 'content-type': 'application/json' }, body: JSON.stringify(body),
})
const get = (path: string) => new Request('http://localhost' + path, { headers: { cookie: 'auth-token=' + owner } })
const closingOf = async (day: string) => (await getClosing(get('/api/closing?date=' + day))).json()
const cashOf = async (day: string) => (await getCash(get('/api/cash?date=' + day))).json()
async function product(data: { sellingPriceUsd?: number; wholesalePriceUsd?: number; wholesaleMinQuantity?: number } = { sellingPriceUsd: 10 }) {
  const row = await db.product.create({ data: { itemNumber: `${actor}-${ids.length}`, productName: actor, currentQuantity: 100, ...data } })
  ids.push(row.id)
  return row.id
}
const line = (productId: number, unitPrice: number, quantity = 1) => ({
  saleDate: at(days[4]), paymentType: 'CASH', cashAmount: Math.round(unitPrice * quantity * 100) / 100, items: [{ productId, quantity, unitPrice }],
})
const sell = (productId: number, day: string) => createSale({ ...line(productId, 10), saleDate: at(day), createdBy: actor })

before(async () => {
  owner = await createToken(919193, actor, 'OWNER')
  staff = await createToken(919194, actor, 'STAFF')
})
after(async () => {
  const sales = (await db.sale.findMany({ where: { createdBy: actor }, select: { id: true } })).map(s => s.id)
  await db.saleItem.deleteMany({ where: { saleId: { in: sales } } })
  await db.sale.deleteMany({ where: { id: { in: sales } } })
  await db.expense.deleteMany({ where: { createdBy: actor } })
  await db.stockMovement.deleteMany({ where: { productId: { in: ids } } })
  await db.product.deleteMany({ where: { id: { in: ids } } })
  await db.dayClosing.deleteMany({ where: { closingDate: { in: days.map(shopDayDate) } } })
  await db.cashPosition.deleteMany({ where: { cashDate: { in: days.map(shopDayDate) } } })
  await db.$disconnect()
})

test('ZP-1686: a count saved before a later cash sale is handed back as "count again", not as the count', async () => {
  const id = await product()
  const day = days[0]
  await sell(id, day)
  const seen = await closingOf(day)
  const draft = { dateStr: day, reviewed: seen.reviewed, actualCountedCash: seen.expectedClosingCash, signOffName: 'Owner' }
  assert.equal((await postClosing(post(owner, draft))).status, 200)
  assert.equal((await closingOf(day)).staleCount, null)

  await sell(id, day)
  assert.equal((await postClosing(post(owner, draft))).status, 409)
  const fresh = await closingOf(day)
  assert.equal(fresh.status, 'DRAFT')
  assert.equal(fresh.staleCount, seen.expectedClosingCash)
  assert.equal(fresh.actualCountedCash, null)
  assert.equal(fresh.cashVariance, null)

  // Counted again: the draft is good, and the day closes with the true variance.
  const again = await (await postClosing(post(owner, { ...draft, reviewed: fresh.reviewed, actualCountedCash: fresh.expectedClosingCash }))).json()
  const closed = await postClose(post(owner, { signOffName: 'Owner', actualCountedCash: fresh.expectedClosingCash, revision: again.updatedAt }), { params: Promise.resolve({ id: String(again.id) }) })
  assert.equal(closed.status, 200)
  assert.equal((await closed.json()).cashVariance, 0)
})

test('ZP-1686: a credit sale leaves the counted cash standing, because the till did not change', async () => {
  const id = await product()
  const day = days[1]
  await sell(id, day)
  const seen = await closingOf(day)
  await postClosing(post(owner, { dateStr: day, reviewed: seen.reviewed, actualCountedCash: seen.expectedClosingCash }))
  await createSale({ saleDate: at(day), paymentType: 'CREDIT', newDebtor: true, customerName: actor, creditAmount: 10, items: [{ productId: id, quantity: 1, unitPrice: 10 }], createdBy: actor })
  const fresh = await closingOf(day)
  assert.equal(fresh.staleCount, null)
  assert.equal(fresh.actualCountedCash, seen.expectedClosingCash)
  await db.debtorTransaction.deleteMany({ where: { debtor: { customerName: actor } } })
  await db.debtor.deleteMany({ where: { customerName: actor } })
})

test('ZP-1687: the variance is counted minus expected after later sales and expenses, on Cash Position and the dashboard', async () => {
  const id = await product()
  const day = days[2]
  const save = (fields: unknown) => postCash(post(owner, { date: day, fields }))
  await save({ openingCash: 0.9 })
  assert.equal((await (await save({ actualCountedCash: 0.9 })).json()).variance, 0)
  await sell(id, day)
  await createExpense({ expenseDate: at(day), category: 'Other', description: actor, amount: 2, createdBy: actor })
  const till = await cashOf(day)
  assert.deepEqual([till.expectedClosingCash, till.actualCountedCash, till.variance], [8.9, 0.9, -8])
  const dash = await getDashboardData(at(day))
  assert.deepEqual([dash.expectedCash, dash.cashVariance], [8.9, -8])
})

test('ZP-1689: opening cash saves without a count, and a count can go back to "not counted"', async () => {
  const day = days[3]
  const save = async (fields: unknown) => (await postCash(post(owner, { date: day, fields }))).json()
  const opened = await save({ openingCash: 100 })
  assert.deepEqual([opened.openingCash, opened.actualCountedCash, opened.variance], [100, null, null])
  assert.equal((await save({ actualCountedCash: 0 })).variance, -100)
  const cleared = await save({ actualCountedCash: null })
  assert.deepEqual([cleared.expectedClosingCash, cleared.actualCountedCash, cleared.variance], [100, null, null])
  assert.equal((await postCash(post(owner, { date: day, fields: { openingCash: null } }))).status, 400)
})

test('ZP-1688: a sale is only recorded at the retail price, or the wholesale price from its minimum quantity', async () => {
  const id = await product({ sellingPriceUsd: 10, wholesalePriceUsd: 7, wholesaleMinQuantity: 6 })
  for (const [token, price, quantity] of [[staff, 0.01, 1], [owner, 0.01, 1], [staff, 9.99, 1], [staff, 0, 1], [staff, 7, 5], [staff, 20, 1]] as const) {
    const res = await postSale(post(token, line(id, price, quantity)))
    assert.equal(res.status, 409, `${quantity} at ${price}`)
    assert.match((await res.json()).error, /sells for \$10\.00\. Nothing was recorded/)
  }
  // Two lines of one sale: a wrong price on either is refused.
  const mixed = { ...line(id, 10), cashAmount: 10.01, items: [{ productId: id, quantity: 1, unitPrice: 10 }, { productId: id, quantity: 1, unitPrice: 0.01 }] }
  assert.equal((await postSale(post(staff, mixed))).status, 409)
  assert.equal((await db.product.findUniqueOrThrow({ where: { id } })).currentQuantity, 100)
  assert.equal((await postSale(post(staff, line(id, 10)))).status, 201)
  assert.equal((await postSale(post(staff, line(id, 7, 6)))).status, 201)
})

test('ZP-1688: a product without a retail price cannot be sold for nothing; an imported price is taken in whole cents', async () => {
  const none = await postSale(post(staff, line(await product({}), 0)))
  assert.equal(none.status, 409)
  assert.match((await none.json()).error, /has no retail price yet/)
  assert.equal((await postSale(post(staff, line(await product({ sellingPriceUsd: 11.8242 }), 11.82)))).status, 201)
})

test('ZP-1691: a stock movement names its sale and receipt; a new product takes a retail price; items sort as numbers', async () => {
  const id = await product()
  const { id: saleId } = await createSale({ ...line(id, 10), receiptRef: `${actor} 0042`, createdBy: actor })
  const [move] = await getStockMovements(id)
  assert.deepEqual([move.saleId, move.receipt], [saleId, `${actor} 0042`])

  const make = async (n: string, sellingPriceUsd?: number) => {
    const p = await createProduct({ itemNumber: `${actor}-S${n}`, productName: actor, unitCostRmb: 0, unitCostUsd: 5, sellingPriceUsd })
    ids.push(p.id)
    return p.sellingPriceUsd
  }
  assert.deepEqual([await make('10', 12.5), await make('2')], [12.5, 10])
  await assert.rejects(make('3', -1), /Retail price/)
  const order = (await getAllProducts()).map(p => p.itemNumber).filter(n => n.startsWith(`${actor}-S`))
  assert.deepEqual(order, [`${actor}-S2`, `${actor}-S10`])
})
