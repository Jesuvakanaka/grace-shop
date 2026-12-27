// ZP-975: one server, several businesses. The full check with real databases is experiments/vs11-isolation.
import { AsyncLocalStorage } from 'node:async_hooks'
import { after, describe, test } from 'node:test'
import assert from 'node:assert'
import { BUSINESS_STORE, businessScope, currentBusiness, type Business } from '../src/lib/business-context'
import { getJwtSecret } from '../src/lib/auth'
import { hostRoutingConfigFromEnv } from '../src/lib/host-routing'
import { legacyMarketingKeyMaterial, marketingKeyMaterial } from '../src/lib/marketing/keys'
import { getShopCalendar } from '../src/lib/shop-day-db'
import { getImageStorage } from '../src/lib/storage/images'
import { LocalImageStorage } from '../src/lib/storage/local'

const store = new AsyncLocalStorage<Business>()
const g = globalThis as Record<symbol, unknown>
const saved = { flag: process.env.GRACE_MULTI_BUSINESS, store: g[BUSINESS_STORE] }
const business = (id: string): Business => ({ id, databaseUrl: `postgresql://localhost/${id}`, imageDir: `/tmp/photos-${id}`, storefrontHosts: [`${id}.example`], adminHosts: [`admin.${id}.example`] })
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
})
