// ZP-1673: the Technology design: what its pages are worked out from, and who gets it.
import { describe, test } from 'node:test'
import assert from 'node:assert'
import { hasPages, hasSearch, VYRA_BRAND, type Design } from '@/lib/brand'
import { brandOf } from '@/lib/websites/store'
import { checkWebsitePatch } from '@/lib/websites/validate'
import type { PublicProduct } from '@/lib/storefront/dto'
import { buildSheetExtras } from '@/lib/storefront/feed-sheet'
import { buildMenuModel } from '@/lib/storefront/menu-model'
import { productPageEnquiryHref } from '@/lib/storefront/product-page-enquiry'
import { toPublicSiteSettings } from '@/lib/site-settings/dto'
import { SITE_SETTINGS_DEFAULTS } from '@/lib/site-settings/schema'
import { brandLinks, cardOf, categoryTiles, newestOnSale, similarTo, versionsOf } from '@/lib/storefront/technology'

const image = (n: string) => ({ url: `/i/${n}`, srcSet: '', alt: 'x', width: null, height: null })
const p = (slug: string, o: Partial<PublicProduct> = {}): PublicProduct => ({
  slug, name: slug, description: null, category: { slug: 'phones', name: 'Phones' }, colours: null, sizes: null, availability: 'IN_STOCK', images: [image(slug)], isNew: false, featured: false, priceUsd: 100, ...o })
const category = (slug: string, heroImage: ReturnType<typeof image> | null = null) => ({ slug, name: slug.toUpperCase(), description: null, heroImage })

describe('the front page', () => {
  const list = [p('a', { availability: 'SOLD_OUT', specs: { brand: 'Nova ' } }), p('b', { specs: { brand: 'nova' } }), p('c', { specs: { brand: 'Kite' } }), p('d', { category: { slug: 'cases', name: 'Cases' }, images: [] })]
  test('categories with nothing in them are left out; each has its own picture, else that of a product on sale', () => {
    const tiles = categoryTiles([category('empty'), category('phones'), category('cases')], list)
    assert.deepStrictEqual(tiles.map((t) => [t.slug, t.count, t.image?.src]), [['phones', 3, '/i/b'], ['cases', 1, undefined]])
    assert.strictEqual(categoryTiles([category('phones', image('own'))], list)[0].image?.src, '/i/own')
  })
  test('a brand spelt two ways is one brand, and one brand alone is no choice', () => {
    assert.deepStrictEqual(brandLinks(list).map((b) => [b.count, b.search]), [[2, '?brand=nova'], [1, '?brand=kite']])
    assert.deepStrictEqual(brandLinks(list.slice(0, 2)), [])
  })
  test('sold out comes last', () => assert.deepStrictEqual(newestOnSale(list, 3).map((x) => x.slug), ['b', 'c', 'd']))
})

describe('versions of one model', () => {
  const v = (slug: string, ramGb: number, storageGb: number, o: Partial<PublicProduct> = {}, condition: 'new' | 'used' = 'new') => p(slug, { specs: { brand: 'Kite', model: 'Kite 7', ramGb, storageGb, condition }, ...o })
  test('the same brand and model, smallest first, with the price and what is sold out', () => {
    const all = [v('big', 12, 256, { priceUsd: null, availability: 'SOLD_OUT' }), v('small', 8, 128), p('pro', { specs: { brand: 'Kite', model: 'Kite 7 Pro' } }), p('other', { specs: { brand: 'Nova', model: 'kite 7' } }), p('none')]
    assert.deepStrictEqual(versionsOf(all, all[0]), [
      { slug: 'small', label: '8 GB / 128 GB', price: '$100', soldOut: false, current: false },
      { slug: 'big', label: '12 GB / 256 GB', price: 'Ask for price', soldOut: true, current: true },
    ])
    for (const alone of [all[2], all[3], all[4]]) assert.deepStrictEqual(versionsOf(all, alone), [])
  })
  test('new and used are told apart, and two that look the same by colour, else by name', () => {
    const all = [v('n', 8, 128), v('u', 8, 128, { priceUsd: 60 }, 'used')]
    assert.deepStrictEqual(versionsOf(all, all[0]).map((x) => x.label), ['8 GB / 128 GB, New', '8 GB / 128 GB, Used'])
    assert.deepStrictEqual(versionsOf([v('n', 8, 128, { colours: 'Black' }), v('m', 8, 128)], v('n', 8, 128)).map((x) => x.label), ['8 GB / 128 GB, Black', '8 GB / 128 GB, m'])
  })
  test('similar products: same category, nearest price, never the versions, never sold out', () => {
    const now = v('now', 8, 128)
    const all = [now, v('version', 12, 256), p('far', { priceUsd: 900 }), p('near', { priceUsd: 110 }), p('hidden', { priceUsd: null }), p('gone', { availability: 'SOLD_OUT' }), p('case', { category: { slug: 'cases', name: 'Cases' }, priceUsd: 100 })]
    assert.deepStrictEqual(similarTo(all, now, versionsOf(all, now), 9).map((x) => x.slug), ['near', 'far', 'hidden', 'case'])
  })
})

test('a card carries only what it shows', () => {
  const c = cardOf(p('a', { isNew: true, specs: { condition: 'used', warranty: '3 months' } }), '', { sells: 'other' })
  assert.deepStrictEqual(c, { slug: 'a', name: 'a', href: '/p/a', price: '$100', badge: 'Just in', facts: 'Used · Warranty: 3 months', image: { src: '/i/a', srcSet: '', alt: '' } })
})

describe('who has which design', () => {
  test('VYRA keeps the feed and has no search page', () => { assert.strictEqual(hasPages(VYRA_BRAND), false); assert.strictEqual(hasSearch(VYRA_BRAND), false) })
  test('the design is separate from what is sold', () => {
    for (const design of ['technology', 'classic'] as const) assert.ok(hasSearch({ design, sells: 'fashion', name: 'Shop' })); assert.ok(hasSearch({ design: 'immersive', sells: 'other', name: 'Shop' }))
    // ZP-982: a customer's fashion website that shows one product at a time has search too; VYRA's own does not.
    assert.ok(hasSearch({ design: 'immersive', sells: 'fashion', name: 'Moyo Style' })); assert.ok(!hasSearch({ design: 'immersive', sells: 'fashion', name: VYRA_BRAND.name })); assert.ok(!hasSearch(null))
  })
  test('only a known design is accepted', () => {
    assert.deepStrictEqual(checkWebsitePatch({ design: 'technology' }), { ok: true, value: { design: 'technology' } })
    assert.deepStrictEqual(checkWebsitePatch({ design: 'classic' }), { ok: true, value: { design: 'classic' } })
    for (const design of ['modern', 'TECHNOLOGY', null, 1]) assert.strictEqual(checkWebsitePatch({ design }).ok, false)
  })
  test('its menu leads to pages, and has no guide to the feed', () => {
    const site = { id: 'x', host: 'x', name: 'Shop', tagline: '', logoKey: null, whatsappNumber: null, sells: 'other', design: 'technology', mainColour: '#111111', background: 'white', wholeCatalogue: false, open: true, terms: '', own: {} } as const
    const tabs = [{ id: 'new', label: 'New in', count: 3 }, { id: 'phones', label: 'Phones', count: 3 }]
    const menu = (design: Design) => buildMenuModel({ settings: toPublicSiteSettings(SITE_SETTINGS_DEFAULTS, brandOf({ ...site, design })), tabs, base: '' })
    assert.deepStrictEqual(menu('technology').collections.map((c) => [c.label, c.href]), [['All products', '/shop'], ['Phones', '/collections/phones']]); assert.strictEqual(menu('technology').guideHref, null)
    assert.deepStrictEqual(menu('classic'), menu('technology'))
    assert.deepStrictEqual(menu('immersive').collections.map((c) => c.href), ['/', '/?c=phones']); assert.ok(menu('immersive').guideHref)
  })
})

test('a sold-out product\'s message greets the shop it is in, not VYRA', () => {
  const contacts = { whatsappNumber: '+263770000001', enquiryTemplate: 'Hi', generalEnquiryMessage: 'Hi', shopName: 'Msasa Tech' }
  const extras = buildSheetExtras(p('a', { availability: 'SOLD_OUT' }), { contacts, reviews: null, shop: null, visit: null, now: new Date() })
  assert.match(decodeURIComponent(productPageEnquiryHref(extras.contacts, 'SOLD_OUT', { name: 'a', url: null })!), /Hi Msasa Tech,/)
  const vyra = buildSheetExtras(p('a'), { contacts: { ...contacts, shopName: undefined }, reviews: null, shop: null, visit: null, now: new Date() })
  assert.ok(!('shopName' in vyra.contacts))
})
