// Multi-store: one database, several stores. A store's records (products, sales, cash, settings, analytics,
// marketing) are never read, changed or counted by another store, whatever path asks: the scoped client
// (src/lib/db.ts), a signed-in API call (src/lib/api-auth.ts), a job (forEachStore) or a raw rollup.
// Against DATABASE_URL. Only touches rows it creates (store "zpms-*", item numbers "ZPMS-*", user "zpms-*").
import { describe, test, before, after } from 'node:test'
import assert from 'node:assert'

process.env.JWT_SECRET = process.env.JWT_SECRET || 'zpms-test-secret-0123456789abcdef0123456789'

import prisma, { SHOP_SCOPED_MODELS } from '../src/lib/db'
import { createToken } from '../src/lib/auth'
import { currentShopKey, resolveShopKey, runAsShop } from '../src/lib/shop-key'
import {
  createStore,
  ensureMemberships,
  forEachStore,
  membershipsOf,
  removeMember,
  setMember,
  storeKeyProblem,
  suggestStoreKey,
  updateStore,
} from '../src/lib/stores'
import { interleave } from '../src/lib/storefront/marketplace-model'
import { rollupDay } from '../src/lib/analytics/rollup'
import * as productsRoute from '../src/app/api/products/route'
import * as storesRoute from '../src/app/api/stores/route'
import * as loginRoute from '../src/app/api/auth/login/route'
import * as switchRoute from '../src/app/api/auth/switch-store/route'
import * as sessionRoute from '../src/app/api/auth/session/route'
import * as salesRoute from '../src/app/api/sales/route'
import * as cashRoute from '../src/app/api/cash/route'

const TAG = `${Date.now().toString(36)}`
const B = `zpms-b-${TAG}`
const C = `zpms-c-${TAG}`
const DAY = '2099-03-04'
const made = { users: [] as number[] }
let ownerA = 0
let ownerB = 0

const req = (method: string, url: string, token?: string, body?: unknown) =>
  new Request(`http://admin.test${url}`, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { cookie: `auth-token=${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })

before(async () => {
  const hash = '$2a$10$abcdefghijklmnopqrstuuSkYQ2r0x3kKj9b1wq0e2l6nW8D0Cq6u' // never a real password
  const a = await prisma.user.create({ data: { username: `zpms-a-${TAG}`, password: hash, fullName: 'ZPMS Owner A', role: 'STAFF', platformAdmin: true } })
  const b = await prisma.user.create({ data: { username: `zpms-b-${TAG}`, password: hash, fullName: 'ZPMS Owner B', role: 'STAFF' } })
  made.users.push(a.id, b.id)
  ownerA = a.id
  ownerB = b.id
  await prisma.store.upsert({ where: { key: 'vyra' }, create: { key: 'vyra', name: 'VYRA', status: 'LIVE' }, update: {} })
  await setMember('vyra', a.id, 'OWNER')
  await createStore({ key: B, name: 'ZPMS Store B', ownerUserId: b.id }, 'zpms')
})

after(async () => {
  for (const shop of [B, C]) {
    for (const table of ['SaleItem', 'Sale', 'Product', 'Category', 'CashPosition', 'SiteSettings', 'AnalyticsEvent', 'AnalyticsDailyVisits', 'AnalyticsDailyPiece', 'AnalyticsDailySource', 'MarketingContent']) {
      await prisma.$executeRawUnsafe(`DELETE FROM "${table}" WHERE "shopKey" = $1`, shop)
    }
  }
  await prisma.$executeRawUnsafe(`DELETE FROM "SaleItem" WHERE "productId" IN (SELECT id FROM "Product" WHERE "itemNumber" LIKE 'ZPMS-%')`)
  await prisma.$executeRawUnsafe(`DELETE FROM "Sale" WHERE notes LIKE 'ZPMS%'`)
  await prisma.$executeRawUnsafe(`DELETE FROM "Product" WHERE "itemNumber" LIKE 'ZPMS-%'`)
  await prisma.$executeRawUnsafe(`DELETE FROM "AnalyticsEvent" WHERE day = $1::date`, DAY)
  await prisma.$executeRawUnsafe(`DELETE FROM "AnalyticsDailyVisits" WHERE day = $1::date`, DAY)
  await prisma.$executeRawUnsafe(`DELETE FROM "Store" WHERE key IN ($1, $2)`, B, C)
  await prisma.$executeRawUnsafe(`DELETE FROM "StoreMember" WHERE "userId" = ANY($1::int[])`, made.users)
  await prisma.$executeRawUnsafe(`DELETE FROM "User" WHERE id = ANY($1::int[])`, made.users)
  await prisma.$disconnect()
})

describe('the database client keeps each store to its own records', () => {
  test('every business table is scoped; only sign-in and store tables are shared', () => {
    for (const m of ['Product', 'Category', 'Sale', 'SaleItem', 'SaleRefund', 'Expense', 'CashPosition', 'DayClosing', 'Debtor', 'Creditor', 'StockMovement', 'SiteSettings', 'BusinessCalendar', 'AnalyticsEvent', 'AnalyticsDailyVisits', 'Review', 'MarketingSettings', 'MarketingContact']) {
      assert.ok(SHOP_SCOPED_MODELS.has(m), m)
    }
    for (const m of ['User', 'Store', 'StoreMember']) assert.ok(!SHOP_SCOPED_MODELS.has(m), m)
  })

  test('a product of another store: not found, not listed, not counted, not changed, not deleted', async () => {
    const theirs = await runAsShop(B, () => prisma.product.create({ data: { itemNumber: `ZPMS-1-${TAG}`, productName: 'ZPMS theirs', sellingPriceUsd: 10, currentQuantity: 2 } }))
    assert.strictEqual(theirs.shopKey, B)
    // From the default store (vyra).
    assert.strictEqual(await prisma.product.findUnique({ where: { id: theirs.id } }), null)
    assert.ok(!(await prisma.product.findMany({ where: { itemNumber: { startsWith: 'ZPMS-' } } })).some((p) => p.id === theirs.id))
    assert.strictEqual(await prisma.product.count({ where: { id: theirs.id } }), 0)
    assert.strictEqual((await prisma.product.updateMany({ where: { id: theirs.id }, data: { productName: 'taken over' } })).count, 0)
    assert.strictEqual((await prisma.product.deleteMany({ where: { id: theirs.id } })).count, 0)
    const raw = await prisma.$queryRawUnsafe<{ productName: string }[]>(`SELECT "productName" FROM "Product" WHERE id = $1`, theirs.id)
    assert.strictEqual(raw[0].productName, 'ZPMS theirs')
    // From its own store it is all there.
    assert.strictEqual((await runAsShop(B, () => prisma.product.findUnique({ where: { id: theirs.id } })))?.productName, 'ZPMS theirs')
  })

  test('item numbers, links and cash days are unique inside a store, not across stores', async () => {
    const itemNumber = `ZPMS-SAME-${TAG}`
    const slug = `zpms-same-${TAG}`
    const a = await prisma.product.create({ data: { itemNumber, slug, productName: 'ZPMS A', sellingPriceUsd: 5 } })
    const b = await runAsShop(B, () => prisma.product.create({ data: { itemNumber, slug, productName: 'ZPMS B', sellingPriceUsd: 5 } }))
    assert.notStrictEqual(a.id, b.id)
    await assert.rejects(() => prisma.product.create({ data: { itemNumber, productName: 'ZPMS A again', sellingPriceUsd: 5 } }))
    const cashDate = new Date(`${DAY}T00:00:00Z`)
    await runAsShop(B, () => prisma.cashPosition.create({ data: { cashDate } }))
    await runAsShop(C, () => prisma.cashPosition.create({ data: { cashDate } }))
    assert.strictEqual(await runAsShop(B, () => prisma.cashPosition.count({ where: { cashDate } })), 1)
  })

  test('nested creates are stamped with the store (a sale and its lines)', async () => {
    const p = await runAsShop(B, () => prisma.product.create({ data: { itemNumber: `ZPMS-N-${TAG}`, productName: 'ZPMS nested', sellingPriceUsd: 7 } }))
    const sale = await runAsShop(B, () =>
      prisma.sale.create({
        data: { saleDate: new Date(), paymentType: 'CASH', totalAmount: 7, cashAmount: 7, notes: 'ZPMS nested', items: { create: [{ productId: p.id, quantity: 1, unitPrice: 7, totalAmount: 7 }] } },
      }),
    )
    const lines = await prisma.$queryRawUnsafe<{ shopKey: string }[]>(`SELECT "shopKey" FROM "SaleItem" WHERE "saleId" = $1`, sale.id)
    assert.deepStrictEqual(lines.map((l) => l.shopKey), [B])
    assert.strictEqual(await prisma.saleItem.count({ where: { saleId: sale.id } }), 0, 'not visible from another store')
  })

  test('a record cannot be made for, or moved to, another store', async () => {
    await assert.rejects(() => prisma.category.create({ data: { name: 'x', slug: `zpms-x-${TAG}`, shopKey: B } }), /only be created for this shop/)
    await assert.rejects(() => prisma.product.updateMany({ where: { id: -1 }, data: { shopKey: B } }), /cannot be moved/)
  })

  test('each store has its own website settings row', async () => {
    const b = await runAsShop(B, () => prisma.siteSettings.findUnique({ where: { shopKey: B } }))
    assert.strictEqual(b?.seoTitle, 'ZPMS Store B', 'a new store starts with its own name')
    assert.match(b?.enquiryTemplate ?? '', /^Hi ZPMS Store B,/)
  })
})

describe('the store a piece of work is for', () => {
  test('outside the Next server it defaults to GRACE_SHOP_KEY or vyra; runAsShop binds one', async () => {
    assert.strictEqual(currentShopKey(), 'vyra')
    assert.strictEqual(await resolveShopKey(), 'vyra')
    assert.strictEqual(await runAsShop(B, () => resolveShopKey()), B)
    await assert.rejects(() => runAsShop('Not A Store', () => 1), /Not a store key/)
  })

  test('inside the Next server, a request without a store fails instead of guessing', async () => {
    const saved = process.env.NEXT_RUNTIME
    process.env.NEXT_RUNTIME = 'nodejs'
    try {
      await assert.rejects(() => resolveShopKey())
      assert.strictEqual(await runAsShop(B, () => resolveShopKey()), B, 'a bound store still wins')
    } finally {
      if (saved === undefined) delete process.env.NEXT_RUNTIME
      else process.env.NEXT_RUNTIME = saved
    }
  })
})

describe('a sign-in is for one store', () => {
  test('an API call lists only the signed-in store\'s products', async () => {
    const mine = await runAsShop(B, () => prisma.product.create({ data: { itemNumber: `ZPMS-API-${TAG}`, productName: 'ZPMS api B', sellingPriceUsd: 3 } }))
    const tokenB = await createToken(ownerB, `zpms-b-${TAG}`, 'OWNER', B)
    const tokenA = await createToken(ownerA, `zpms-a-${TAG}`, 'OWNER', 'vyra')
    const listB = (await (await productsRoute.GET(req('GET', '/api/products', tokenB))).json()) as { id: number }[]
    const listA = (await (await productsRoute.GET(req('GET', '/api/products', tokenA))).json()) as { id: number }[]
    assert.ok(listB.some((p) => p.id === mine.id))
    assert.ok(!listA.some((p) => p.id === mine.id))
  })

  test('a token without a store must sign in again', async () => {
    const { SignJWT } = await import('jose')
    const { getJwtSecret } = await import('../src/lib/auth')
    const old = await new SignJWT({ userId: ownerA, username: 'x', role: 'OWNER' }).setProtectedHeader({ alg: 'HS256' }).setExpirationTime('1h').sign(getJwtSecret())
    const res = await productsRoute.GET(req('GET', '/api/products', old))
    assert.strictEqual(res.status, 401)
  })

  test('sign-in picks a store the person works in; switching to a store they are not in is refused', async () => {
    const { hashPassword } = await import('../src/lib/auth')
    await prisma.user.update({ where: { id: ownerB }, data: { password: await hashPassword('zpms-password-123') } })
    const bad = await loginRoute.POST(req('POST', '/api/auth/login', undefined, { username: `zpms-b-${TAG}`, password: 'zpms-password-123', store: 'vyra' }))
    assert.strictEqual(bad.status, 403)
    const ok = await loginRoute.POST(req('POST', '/api/auth/login', undefined, { username: `zpms-b-${TAG}`, password: 'zpms-password-123' }))
    assert.strictEqual(ok.status, 200)
    assert.strictEqual(((await ok.json()) as { user: { store: string } }).user.store, B)
    const cookie = ok.headers.get('set-cookie')?.match(/auth-token=([^;]+)/)?.[1]
    const session = (await (await sessionRoute.GET(req('GET', '/api/auth/session', cookie))).json()) as { user: { role: string; store: { key: string }; stores: unknown[] } }
    assert.strictEqual(session.user.store.key, B)
    assert.strictEqual(session.user.role, 'OWNER')
    assert.strictEqual((await switchRoute.POST(req('POST', '/api/auth/switch-store', cookie, { store: 'vyra' }))).status, 403)
  })

  test('someone made before stores existed joins the default store with their old role', async () => {
    const hash = '$2a$10$abcdefghijklmnopqrstuuSkYQ2r0x3kKj9b1wq0e2l6nW8D0Cq6u'
    const u = await prisma.user.create({ data: { username: `zpms-old-${TAG}`, password: hash, fullName: 'ZPMS old', role: 'STAFF' } })
    made.users.push(u.id)
    const m = await ensureMemberships(u, 'vyra')
    assert.deepStrictEqual(m.map((x) => [x.storeKey, x.role]), [['vyra', 'STAFF']])
  })
})

describe('the Stores screen', () => {
  test('only people who run VYRA may manage stores', async () => {
    const tokenB = await createToken(ownerB, `zpms-b-${TAG}`, 'OWNER', B)
    assert.strictEqual((await storesRoute.GET(req('GET', '/api/stores', tokenB))).status, 403)
    const tokenA = await createToken(ownerA, `zpms-a-${TAG}`, 'OWNER', 'vyra')
    const res = await storesRoute.GET(req('GET', '/api/stores', tokenA))
    assert.strictEqual(res.status, 200)
    const body = (await res.json()) as { stores: { key: string; status: string; members: { userId: number; role: string }[] }[] }
    const b = body.stores.find((s) => s.key === B)
    assert.strictEqual(b?.status, 'DRAFT', 'a new store starts as a draft')
    assert.deepStrictEqual(b?.members.map((m) => [m.userId, m.role]), [[ownerB, 'OWNER']])
  })

  test('a store address must be free, well formed and not a page of the site', async () => {
    assert.match(storeKeyProblem('shop') ?? '', /already a page/)
    assert.match(storeKeyProblem('products') ?? '', /already a page/)
    assert.match(storeKeyProblem('Grace!') ?? '', /lowercase/)
    assert.strictEqual(storeKeyProblem('grace'), null)
    assert.strictEqual(suggestStoreKey('Grace & Co. Boutique'), 'grace-co-boutique')
    const tokenA = await createToken(ownerA, `zpms-a-${TAG}`, 'OWNER', 'vyra')
    assert.strictEqual((await storesRoute.POST(req('POST', '/api/stores', tokenA, { key: 'shop', name: 'x', ownerUserId: ownerA }))).status, 400)
    assert.strictEqual((await storesRoute.POST(req('POST', '/api/stores', tokenA, { key: B, name: 'x', ownerUserId: ownerA }))).status, 409)
  })

  test('a store always keeps an owner', async () => {
    await assert.rejects(() => removeMember(B, ownerB), /at least one owner/)
  })

  test('jobs run once per store, each in its own store', async () => {
    await createStore({ key: C, name: 'ZPMS Store C', ownerUserId: ownerA }, 'zpms')
    await updateStore(C, { status: 'LIVE' })
    const seen = await forEachStore(async (s) => ({ key: s.key, bound: currentShopKey() }), { status: ['LIVE'] })
    const c = seen.find((x) => x.store === C)
    assert.ok(c && c.ok && c.result.bound === C)
    assert.ok(!seen.some((x) => x.store === B), 'a draft store is not run by live-only jobs')
    assert.ok((await membershipsOf(ownerA)).some((m) => m.storeKey === C))
  })
})

describe('analytics are rolled up per store', () => {
  test('one store\'s visits never count for another', async () => {
    const at = new Date(`${DAY}T09:00:00Z`)
    const ev = (shop: string, n: number) => ({
      eventId: crypto.randomUUID(), shopKey: shop, type: 'visit_start', day: new Date(`${DAY}T00:00:00Z`), occurredAt: at, receivedAt: at,
      visitId: crypto.randomUUID(), deviceId: crypto.randomUUID(), page: `/zpms-${n}`, props: { ref: 'direct', device: 'phone' },
    })
    await prisma.analyticsEvent.createMany({ data: [ev('vyra', 1)] })
    await runAsShop(B, () => prisma.analyticsEvent.createMany({ data: [ev(B, 1), ev(B, 2)] }))
    await rollupDay(prisma, DAY, { now: new Date(`${DAY}T12:00:00Z`), shop: B })
    await rollupDay(prisma, DAY, { now: new Date(`${DAY}T12:00:00Z`), shop: 'vyra' })
    const b = await runAsShop(B, () => prisma.analyticsDailyVisits.findFirst({ where: { day: new Date(`${DAY}T00:00:00Z`) } }))
    const a = await prisma.analyticsDailyVisits.findFirst({ where: { day: new Date(`${DAY}T00:00:00Z`) } })
    assert.strictEqual(b?.visits, 2)
    assert.ok(a && a.visits >= 1 && a.visits < 3, 'vyra counts only its own visits')
  })
})

describe('the VYRA main page', () => {
  test('mixes stores in turn, so one big store never fills the page', () => {
    assert.deepStrictEqual(interleave<number | string>([[1, 2, 3, 4], ['a'], ['x', 'y']], 6), [1, 'a', 'x', 2, 'y', 3])
    assert.deepStrictEqual(interleave([[1, 2], []], 10), [1, 2])
    assert.deepStrictEqual(interleave([], 3), [])
  })
})

describe('an added store is catalogue-only', () => {
  test('its sign-in is refused on sales and cash, and still reaches products', async () => {
    const tokenB = await createToken(ownerB, `zpms-b-${TAG}`, 'OWNER', B)
    assert.strictEqual((await salesRoute.GET(req('GET', '/api/sales', tokenB))).status, 403)
    assert.strictEqual((await cashRoute.GET(req('GET', '/api/cash', tokenB))).status, 403)
    assert.strictEqual((await productsRoute.GET(req('GET', '/api/products', tokenB))).status, 200)
  })

  test('the main store keeps sales and cash', async () => {
    const tokenA = await createToken(ownerA, `zpms-a-${TAG}`, 'OWNER', 'vyra')
    assert.notStrictEqual((await salesRoute.GET(req('GET', '/api/sales', tokenA))).status, 403)
    assert.notStrictEqual((await cashRoute.GET(req('GET', '/api/cash', tokenA))).status, 403)
  })

  test('the session tells the back office which store is catalogue-only', async () => {
    const tokenB = await createToken(ownerB, `zpms-b-${TAG}`, 'OWNER', B)
    const tokenA = await createToken(ownerA, `zpms-a-${TAG}`, 'OWNER', 'vyra')
    const sb = (await (await sessionRoute.GET(req('GET', '/api/auth/session', tokenB))).json()) as { user: { store: { catalogOnly: boolean } } }
    const sa = (await (await sessionRoute.GET(req('GET', '/api/auth/session', tokenA))).json()) as { user: { store: { catalogOnly: boolean } } }
    assert.strictEqual(sb.user.store.catalogOnly, true)
    assert.strictEqual(sa.user.store.catalogOnly, false)
  })
})
