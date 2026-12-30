// ZP-975: one server, several businesses. The full check with real databases is experiments/vs11-isolation.
import { AsyncLocalStorage } from 'node:async_hooks'
import { after, describe, test } from 'node:test'
import assert from 'node:assert'
import { brandInitial, brandTitle, VYRA_BRAND, shopWords } from '../src/lib/brand'
import { BUSINESS_STORE, businessScope, currentBrand, currentBusiness, siteScope, type Business, type SiteOffer } from '../src/lib/business-context'
import { getJwtSecret } from '../src/lib/auth'
import { hostRoutingConfigFromEnv } from '../src/lib/host-routing'
import { legacyMarketingKeyMaterial, marketingKeyMaterial } from '../src/lib/marketing/keys'
import { getShopCalendar } from '../src/lib/shop-day-db'
import { getImageStorage } from '../src/lib/storage/images'
import { readSiteSettings } from '../src/lib/site-settings/db'
import { toPublicSiteSettings } from '../src/lib/site-settings/dto'
import { SITE_SETTINGS_DEFAULTS } from '../src/lib/site-settings/schema'
import { buildShellModel } from '../src/lib/storefront/shell-model'
import { onThisSite, withOffer } from '../src/lib/storefront/site-offers'
import { isImageKeyReferenced } from '../src/lib/reviews/photos'
import { listWebsites, hasWebsites } from '../src/lib/websites/service'
import { checkNewProduct, checkOffer, checkWebsitePatch, countFromText, priceFromText } from '../src/lib/websites/validate'
import { LocalImageStorage } from '../src/lib/storage/local'

const store = new AsyncLocalStorage<Business>()
const g = globalThis as Record<symbol, unknown>
const saved = { flag: process.env.GRACE_MULTI_BUSINESS, store: g[BUSINESS_STORE] }
const business = (id: string): Business => ({ id, brand: { name: `Shop ${id}`, tagline: '' }, databaseUrl: `postgresql://localhost/${id}`, imageDir: `/tmp/photos-${id}`, storefrontHosts: [`${id}.example`], adminHosts: [`admin.${id}.example`] })
const noRow = { siteSettings: { findUnique: async () => null } } as never
const as = <T>(id: string, fn: () => T): T => store.run(business(id), fn)
const env = { JWT_SECRET: 'test-only-session-secret-0123456789abcdef', MARKETING_TOKEN_KEY: 'test-only-marketing-key-0123456789abcdef', NODE_ENV: 'production' } as const
const hex = (v: string | Uint8Array) => Buffer.from(v as Uint8Array).toString('hex')

describe('one shop on the server (the default)', () => {
  test('no business, and keys, hosts and memory keys are what they always were', () => {
    delete process.env.GRACE_MULTI_BUSINESS
    assert.strictEqual(currentBusiness(), null)
    assert.strictEqual(businessScope(), '')
    assert.strictEqual(hex(getJwtSecret(env)), Buffer.from(env.JWT_SECRET).toString('hex'))
    assert.strictEqual(marketingKeyMaterial(env), env.MARKETING_TOKEN_KEY)
    assert.strictEqual(legacyMarketingKeyMaterial(env), env.JWT_SECRET)
    assert.deepStrictEqual(hostRoutingConfigFromEnv({ GRACE_STOREFRONT_HOSTS: 'x.example' }), { storefrontHosts: ['x.example'], adminHosts: [] })
  })
  test('name, texts and products are VYRA\'s own, as always', async () => {
    delete process.env.GRACE_MULTI_BUSINESS
    assert.strictEqual(currentBrand(), VYRA_BRAND)
    assert.strictEqual(brandTitle(currentBrand()), 'VYRA – Wear Different.')
    assert.deepStrictEqual(await readSiteSettings(noRow), { ...SITE_SETTINGS_DEFAULTS })
    const settings = toPublicSiteSettings(SITE_SETTINGS_DEFAULTS)
    assert.ok(!('brand' in settings) && !('shopName' in settings.contacts))
    assert.strictEqual(buildShellModel({ settings, categories: [], base: '' }).tagline, 'WEAR DIFFERENT.')
    const where = { published: true }
    assert.strictEqual(await onThisSite(where), where)
  })
})

const KEY = `products/${'a'.repeat(32)}.webp`
describe('what an owner types about a website', () => {
  test('details: only sent fields, cleaned; bad ones are refused', () => {
    assert.deepStrictEqual(checkWebsitePatch({ name: '  Msasa  ', whatsappNumber: '+263 77 000 0001', logoKey: null }), { ok: true, value: { name: 'Msasa', whatsappNumber: '+263770000001', logoKey: null } })
    for (const typed of ['0770000001', '077 000 0001', '263770000001', '+263 77 000 0001']) assert.deepStrictEqual(checkWebsitePatch({ whatsappNumber: typed }), { ok: true, value: { whatsappNumber: '+263770000001' } }, typed)
    for (const bad of [{ name: ' ' }, { name: 'Vyra' }, { name: 'x'.repeat(41) }, { name: 'a\nb' }, { name: 5 }, { tagline: 'x'.repeat(81) }, { logoKey: '../secret' }, { whatsappNumber: '' }, { whatsappNumber: '077 1' }, { host: 'other.example' }, null, []]) assert.strictEqual(checkWebsitePatch(bad).ok, false, JSON.stringify(bad))
  })
  test('a product: price, name and photos are checked', () => {
    const good = { title: 'Pouch', priceUsd: 9.5, imageKeys: [KEY, KEY], live: true }
    assert.deepStrictEqual(checkOffer(good), { ok: true, value: { ...good, imageKeys: [KEY] } })
    for (const priceUsd of [null, 0.01, 19.99, 1_000_000]) assert.ok(checkOffer({ ...good, priceUsd }).ok, String(priceUsd))
    for (const bad of [{ priceUsd: 0 }, { priceUsd: -1 }, { priceUsd: 1.005 }, { priceUsd: NaN }, { priceUsd: '5' }, { priceUsd: 1e9 }, { title: '' }, { imageKeys: [] }, { imageKeys: ['x'] }, { live: 'yes' }, { currentQuantity: 3 }]) assert.strictEqual(checkOffer({ ...good, ...bad }).ok, false, JSON.stringify(bad))
    assert.deepStrictEqual(['12.50', '$ 7', '1,200', '12,50', '', 'abc', '-3', '1.234'].map(priceFromText), [12.5, 7, 1200, null, null, null, null, null])
  })
  test('a new product: what is wrong is said field by field, and nothing unknown is let in', () => {
    const good = { name: 'Blue dress', imageKeys: [KEY], priceUsd: 25, hidePrice: false, quantity: 3, categoryId: 1, websiteIds: ['a1'] }
    const errors = (o: object) => { const r = checkNewProduct({ ...good, ...o }); return r.ok ? [] : Object.keys(r.errors) }
    const ok = checkNewProduct(good)
    assert.deepStrictEqual(ok, { ok: true, value: { ...good, newCategory: '', description: '', sizes: '', itemNumber: '', costUsd: null } })
    assert.deepStrictEqual(errors({ name: ' ', imageKeys: [], priceUsd: null, quantity: null, categoryId: null }), ['name', 'imageKeys', 'priceUsd', 'quantity', 'categoryId'])
    assert.deepStrictEqual([errors({ hidePrice: true, priceUsd: null }), errors({ categoryId: null, websiteIds: [] }), errors({ categoryId: null, newCategory: 'Hats' }), errors({ costUsd: 0 })], [[], [], [], []])
    assert.deepStrictEqual([errors({ quantity: 1.5 }), errors({ quantity: -1 }), errors({ costUsd: -1 }), errors({ published: true }), errors({ priceUsd: 0, hidePrice: true })], [['quantity'], ['quantity'], ['costUsd'], ['published'], ['priceUsd']])
    assert.deepStrictEqual(['5', ' 12 ', '', '1.5', '-1', 'ten'].map(countFromText), [5, 12, null, null, null, null])
  })
  test('a shop that is not a fashion shop speaks of products; VYRA and fashion shops keep every word', () => {
    const tech = { name: 'Tech', tagline: '', sells: 'other' as const }
    const texts = ['Look 1 of 3', '3 looks', 'All pieces', 'Take a look', 'Try it on:', 'See sizes, fabric, how to buy and reviews.']
    assert.deepStrictEqual(texts.map((t) => shopWords(tech, t)), ['Product 1 of 3', '3 products', 'All products', 'Take a look', 'See it in store:', 'See the details, how to buy and reviews.'])
    for (const b of [VYRA_BRAND, { name: 'Style', tagline: '', sells: 'fashion' as const }]) assert.deepStrictEqual(texts.map((t) => shopWords(b, t)), texts)
    assert.deepStrictEqual([checkWebsitePatch({ sells: 'other' }).ok, checkWebsitePatch({ sells: 'cars' }).ok], [true, false])
  })
  test('one shop on the server has no websites screens', async () => {
    delete process.env.GRACE_MULTI_BUSINESS
    assert.strictEqual(await hasWebsites(), false)
    await assert.rejects(listWebsites({} as never), { status: 404 })
  })
})

describe('several businesses on the server', () => {
  const on = () => { process.env.GRACE_MULTI_BUSINESS = 'true'; g[BUSINESS_STORE] = store }
  after(() => {
    if (saved.flag === undefined) delete process.env.GRACE_MULTI_BUSINESS
    else process.env.GRACE_MULTI_BUSINESS = saved.flag
    g[BUSINESS_STORE] = saved.store
  })
  test('work with no business stops instead of using a default shop', () => {
    on()
    for (const fn of [currentBusiness, businessScope, () => getJwtSecret(env), () => marketingKeyMaterial(env), () => getImageStorage({}), () => hostRoutingConfigFromEnv({})]) assert.throws(fn, /No business is set/)
  })
  test('each business has its own keys, addresses and photo folder', () => {
    on()
    assert.notStrictEqual(as('a', () => hex(getJwtSecret(env))), as('b', () => hex(getJwtSecret(env))))
    assert.notStrictEqual(as('a', () => hex(marketingKeyMaterial(env))), as('b', () => hex(marketingKeyMaterial(env))))
    assert.strictEqual(as('a', () => legacyMarketingKeyMaterial(env)), null)
    assert.deepStrictEqual(as('b', () => hostRoutingConfigFromEnv({ GRACE_STOREFRONT_HOSTS: 'a.example' }).storefrontHosts), ['b.example'])
    assert.strictEqual((as('b', () => getImageStorage({ GRACE_IMAGE_DIR: '/tmp/shared' })) as LocalImageStorage).root, '/tmp/photos-b')
    assert.throws(() => store.run({ ...business('c'), imageDir: undefined }, () => getImageStorage({ GRACE_IMAGE_DIR: '/tmp/shared' })), /no photo storage/)
  })
  test('the day the shop moved to Harare days is remembered per business', async () => {
    on()
    const db = (day: string) => ({ businessCalendar: { findUnique: async () => ({ harareDaysFrom: new Date(`${day}T00:00:00Z`) }) } }) as never
    const a = await as('a', () => getShopCalendar(db('2026-12-01')))
    const b = await as('b', () => getShopCalendar(db('2026-12-20')))
    assert.notDeepStrictEqual(a, b)
    assert.deepStrictEqual(await as('a', () => getShopCalendar(db('2026-12-25'))), a)
  })
  test('texts nobody has changed use the shop\'s name; changed ones and a website\'s own settings are kept', async () => {
    on()
    const a = await as('a', () => readSiteSettings(noRow))
    assert.strictEqual(a.enquiryTemplate, "Hi Shop a, I'm interested in {product} ({url})")
    assert.strictEqual(a.seoTitle, 'Shop a')
    const edited = { siteSettings: { findUnique: async () => ({ ...SITE_SETTINGS_DEFAULTS, generalEnquiryMessage: 'Good day', phone: '+1' }) } } as never
    const site = { id: 's1', brand: { name: 'Site one', tagline: 'Phones' }, settings: { phone: '+2' } }
    const one = await store.run({ ...business('a'), site }, () => readSiteSettings(edited))
    assert.deepStrictEqual([one.generalEnquiryMessage, one.phone, one.seoTitle], ['Good day', '+2', 'Site one'])
    assert.deepStrictEqual(store.run({ ...business('a'), site }, () => [currentBrand().name, businessScope(), siteScope()]), ['Site one', 'a|', 'a|s1|'])
  })
  test('a website shows a product with its own title, price and photos', () => {
    on()
    const offer = (productId: number, live: boolean, priceUsd: number | null = 5): SiteOffer => ({ productId, title: `Offer ${productId}`, priceUsd, imageKeys: ['k1', 'k2'], live })
    const row = { id: 1, publicName: 'Base', priceDisplay: 'SHOW_PRICE', sellingPriceUsd: 9, currentQuantity: 3, images: [] } as never
    const shown = withOffer(row, offer(1, true))
    assert.deepStrictEqual([shown.publicName, shown.sellingPriceUsd, shown.currentQuantity, shown.images.map((i) => i.imageKey)], ['Offer 1', 5, 3, ['k1', 'k2']])
    assert.strictEqual(withOffer(row, offer(1, true, null)).priceDisplay, 'ASK_FOR_PRICE')
    assert.strictEqual(withOffer(row, undefined), row)
  })
  test('a picture a website uses is never cleaned up', async () => {
    on()
    const none = { findFirst: async () => null, findUnique: async () => null }
    const db = { productImage: none, product: none, category: none, review: none, reviewInvite: none, siteSettings: none, website: none,
      websiteOffer: { findFirst: async (q: { where: { imageKeys: { has: string } } }) => (q.where.imageKeys.has === KEY ? { productId: 1 } : null) } } as never
    const websites = { s1: 's1.example' }
    const asA = (key: string) => store.run({ ...business('a'), websites }, () => isImageKeyReferenced(db, key))
    assert.deepStrictEqual([await asA(KEY), await asA(KEY.replace('a', 'b'))], [true, false])
  })
  test('a shop with no logo uses the first letter of its name', () => {
    assert.strictEqual(brandInitial({ name: ' msasa', tagline: '' }), 'M')
  })
})
