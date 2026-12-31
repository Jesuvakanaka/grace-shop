// ZP-1673: electronics facts, and search and filters over them. Pure.
import assert from 'node:assert'
import { describe, it } from 'node:test'
import { nameWithSizes, readSpecs, specRows } from '@/lib/storefront-model/specs'
import type { PublicProduct } from '@/lib/storefront/dto'
import { EMPTY_SEARCH, filterCount, parseSearch, search, searchString, shownCount, type SearchQuery } from '@/lib/storefront/search'
import { checkNewProduct } from '@/lib/websites/validate'
import { formatCardPriceUsd } from '@/components/storefront/product'

const p = (slug: string, name: string, priceUsd: number | null, specs?: PublicProduct['specs'], more: Partial<PublicProduct> = {}): PublicProduct => ({
  slug, name, description: null, category: { slug: 'phones', name: 'Phones' }, colours: null, sizes: null, availability: 'IN_STOCK', images: [], isNew: false, featured: false, priceUsd, ...(specs ? { specs } : {}), ...more,
})
const shop = [
  p('nova-256', 'Nova X, 8 GB / 256 GB', 219, { brand: 'Nova', model: 'Nova X', ramGb: 8, storageGb: 256, condition: 'new', warranty: '6 months' }),
  p('nova-128', 'Nova X, 6 GB / 128 GB', 179, { brand: 'nova', model: 'nova x', ramGb: 6, storageGb: 128, condition: 'used' }),
  p('kite-1tb', 'Kite 5, 8 GB / 1 TB', null, { brand: 'Kite', model: 'Kite 5', ramGb: 8, storageGb: 1024, condition: 'new' }),
  p('gone', 'Kite 4', 90, { brand: 'Kite', model: 'Kite 4', ramGb: 4, storageGb: 64 }, { availability: 'SOLD_OUT' }),
  p('charger', '30 W USB-C charger', 12, undefined, { category: { slug: 'chargers', name: 'Chargers' } }),
]
const find = (s: Partial<SearchQuery>) => search(shop, { ...EMPTY_SEARCH, ...s }).products.map((x) => x.slug)
const facet = (s: Partial<SearchQuery>, f: string) => search(shop, { ...EMPTY_SEARCH, ...s }).facets.find((x) => x.facet === f)?.options.map((o) => [o.label, o.count])

describe('electronics facts', () => {
  it('two versions of one phone never look the same, and nothing is said twice', () => {
    const s = { ramGb: 8, storageGb: 256 }
    assert.equal(nameWithSizes('Nova X', s), 'Nova X, 8 GB / 256 GB')
    for (const said of ['Nova X, 8 GB / 256 GB, new', 'Nova X 8GB RAM 256GB', 'Nova X 8/256GB', 'Nova X 8GB+256GB']) assert.equal(nameWithSizes(said, s), said)
    assert.equal(nameWithSizes('Nova X 256GB', s), 'Nova X 256GB, 8 GB')
    assert.equal(nameWithSizes('Nova X 128GB', { ramGb: 8 }), 'Nova X 128GB, 8 GB')
    assert.equal(nameWithSizes('Nova X', { storageGb: 1024 }), 'Nova X, 1 TB')
    assert.equal(nameWithSizes('Wrap dress', null), 'Wrap dress')
  })
  it('anything stored that is not a known fact is left out', () => {
    assert.equal(readSpecs({ ramGb: 7, condition: 'toString', brand: ' ', cost: 4 }), null)
    assert.deepEqual(readSpecs({ ramGb: 8, brand: ' Nova ', cost: 4 }), { ramGb: 8, brand: 'Nova' })
    assert.equal(readSpecs([]), null)
    assert.deepEqual(specRows({ storageGb: 2048, condition: 'refurbished' }), [{ label: 'Storage', value: '2 TB' }, { label: 'Condition', value: 'Refurbished' }])
  })
  it('the form\'s facts are checked field by field', () => {
    const base = { name: 'X', imageKeys: ['products/' + 'a'.repeat(32) + '.webp'], priceUsd: 5, quantity: 1, categoryId: 1, websiteIds: [] }
    const ok = checkNewProduct({ ...base, specs: { brand: ' Nova ', model: '', ramGb: 8, storageGb: '', condition: 'new' } })
    assert.deepEqual(ok.ok && ok.value.specs, { brand: 'Nova', ramGb: 8, condition: 'new' })
    const empty = checkNewProduct({ ...base, specs: { brand: '' } })
    assert.equal(empty.ok && empty.value.specs, null)
    const kept = checkNewProduct(base)
    assert.ok(kept.ok && !('specs' in kept.value))
    const bad = checkNewProduct({ ...base, specs: { ramGb: 7, condition: 'broken', brand: 'x'.repeat(41), secret: 1 } })
    assert.deepEqual(!bad.ok && Object.keys(bad.errors).sort(), ['specs', 'specs.brand', 'specs.condition', 'specs.ramGb'])
  })
})

describe('search on an electronics website', () => {
  it('finds by name, brand, size and unit, however it is typed', () => {
    assert.deepEqual(find({ q: 'nova' }), ['nova-256', 'nova-128'])
    for (const q of ['novax 8gb', 'NOVA 8 GB', 'x nova 256', 'phones 256gb']) assert.deepEqual(find({ q }), ['nova-256'], q)
    assert.deepEqual(find({ q: '30w' }), ['charger'])
    assert.deepEqual(find({ q: 'usb-c charger' }), ['charger'])
    assert.deepEqual(find({ q: '8gb' }), ['nova-256', 'kite-1tb'], '128 GB is not 8 GB')
    assert.deepEqual(find({ q: 'zzz' }), [])
    assert.deepEqual(find({ q: ' ,. ' }).length, 5)
  })
  it('filters together: any of one list, all of the lists; one brand spelt two ways is one brand', () => {
    assert.deepEqual(find({ brand: ['nova'] }), ['nova-256', 'nova-128'])
    assert.deepEqual(find({ ram: [8, 6], storage: [128] }), ['nova-128'])
    assert.deepEqual(find({ model: ['nova x'], ram: [8] }), ['nova-256'])
    assert.deepEqual(find({ condition: ['used'], brand: ['kite'] }), [])
    assert.deepEqual(find({ warranty: true }), ['nova-256'])
    assert.ok(!find({ available: true }).includes('gone'))
  })
  it('a hidden price never hints at itself', () => {
    assert.ok(!find({ min: 0 }).includes('kite-1tb'))
    assert.ok(!find({ max: 1_000_000 }).includes('kite-1tb'))
    assert.deepEqual(find({ sort: 'price-asc' }), ['charger', 'nova-128', 'nova-256', 'kite-1tb', 'gone'])
    assert.deepEqual(find({ sort: 'price-desc' }), ['nova-256', 'nova-128', 'charger', 'kite-1tb', 'gone'])
    assert.deepEqual(find({ min: 200, max: 100 }), ['nova-128'], 'from and up to the wrong way round')
  })
  it('the counts say what a tick would give, and a tick can always be taken off', () => {
    assert.deepEqual(facet({}, 'ram'), [['4 GB', 1], ['6 GB', 1], ['8 GB', 2]])
    assert.deepEqual(facet({ brand: ['nova'] }, 'ram'), [['6 GB', 1], ['8 GB', 1]])
    assert.deepEqual(facet({ brand: ['nova'] }, 'brand'), [['Kite', 2], ['Nova', 2]])
    assert.deepEqual(facet({ ram: [4], storage: [128] }, 'ram'), [['6 GB', 1], ['4 GB', 0]].sort((a, b) => parseInt(a[0] as string) - parseInt(b[0] as string)))
    assert.deepEqual(facet({}, 'storage'), [['64 GB', 1], ['128 GB', 1], ['256 GB', 1], ['1 TB', 1]])
  })
  it('a shared address gives the same search, and a strange one is harmless', () => {
    const s: SearchQuery = { ...EMPTY_SEARCH, q: 'nova x', brand: ['nova'], model: ['nova x'], ram: [6, 8], storage: [1024], condition: ['new'], category: ['phones'], min: 10, max: 99.5, warranty: true, available: true, sort: 'price-asc' }
    const back = Object.fromEntries([...new URLSearchParams(searchString(s))].reduce((m, [k, v]) => m.set(k, [...(m.get(k) ?? []), v]), new Map<string, string[]>()))
    assert.deepEqual(parseSearch(back), s)
    assert.equal(filterCount(s), 10)
    assert.equal(searchString(EMPTY_SEARCH), '')
    assert.deepEqual(parseSearch({ ram: ['7', 'x', '-1'], condition: '__proto__', sort: 'constructor', min: '-5', max: 'DROP', brand: ['', ' '], shown: '9999999' }), EMPTY_SEARCH)
    assert.equal(shownCount({ shown: '9999999' }), 960)
    assert.equal(shownCount({ shown: '48' }), 48)
  })
})

// ZP-982: a fashion website has search too, with the sizes and colours the owner typed.
describe('sizes and colours', () => {
  const dress = { slug: 'dresses', name: 'Dresses' }
  const wear = [
    p('wrap', 'Wrap dress', 45, undefined, { category: dress, sizes: 'S, M, L', colours: 'Navy, Black' }),
    p('shirt', 'Linen shirt', 30, undefined, { category: { slug: 'tops', name: 'Tops' }, sizes: 'M; XL', colours: 'navy;  White' }),
    p('skirt', 'Green skirt', 25, undefined, { category: dress, sizes: '38, 40, 10', colours: 'Green' }),
    p('scarf', 'Scarf', 9, undefined, { category: dress, sizes: 'One size' }),
    // ZP-981: L and Olive are finished for now.
    p('coat', 'Coat', 60, undefined, { category: dress, sizes: 'L, S/M', colours: 'Olive, Black', sizesOut: ['L'], coloursOut: ['Olive'] }),
  ]
  const ask = (s: Partial<SearchQuery>) => search(wear, { ...EMPTY_SEARCH, ...s })
  const list = (s: Partial<SearchQuery>, f: string) => ask(s).facets.find((x) => x.facet === f)?.options.map((o) => [o.label, o.count])

  it('every size and colour is one choice, however the owner wrote them', () => {
    assert.deepEqual(list({}, 'size'), [['S', 1], ['M', 2], ['L', 1], ['XL', 1], ['10', 1], ['38', 1], ['40', 1], ['One size', 1], ['S/M', 1]])
    assert.deepEqual(list({}, 'colour'), [['Black', 2], ['Green', 1], ['Navy', 2], ['White', 1]])
  })
  it('a product with any of the ticked sizes is found; lists work together', () => {
    assert.deepEqual(ask({ size: ['m'] }).products.map((x) => x.slug), ['wrap', 'shirt'])
    assert.deepEqual(ask({ size: ['s', 'xl'] }).products.map((x) => x.slug), ['wrap', 'shirt'])
    assert.deepEqual(ask({ size: ['m'], colour: ['white'] }).products.map((x) => x.slug), ['shirt'])
    assert.deepEqual(ask({ colour: ['navy'], category: ['dresses'] }).products.map((x) => x.slug), ['wrap'])
    // The other lists count what a tick would give now.
    assert.deepEqual(list({ colour: ['white'] }, 'size'), [['M', 1], ['XL', 1]])
    // A ticked size that gives nothing stays, with 0, so it can be taken off; only that size, not its neighbours.
    assert.deepEqual(list({ colour: ['green'], size: ['xl'] }, 'size'), [['XL', 0], ['10', 1], ['38', 1], ['40', 1]])
  })
  it('a size or colour that is finished for now is not offered, and "S/M" is one size as on the product', () => {
    assert.deepEqual(ask({ size: ['l'] }).products.map((x) => x.slug), ['wrap'])
    assert.deepEqual(ask({ colour: ['olive'] }).products.map((x) => x.slug), [])
    assert.deepEqual(ask({ size: ['s/m'] }).products.map((x) => x.slug), ['coat'])
    assert.deepEqual(ask({ colour: ['black'] }).products.map((x) => x.slug).sort(), ['coat', 'wrap'])
  })
  it('they are kept in the address, and typed words find a colour', () => {
    const q = parseSearch({ size: ['M', ' xl '], colour: 'Navy' })
    assert.deepEqual([q.size, q.colour], [['m', 'xl'], ['navy']])
    assert.equal(searchString(q), '?size=m&size=xl&colour=navy')
    assert.equal(filterCount(q), 3)
    assert.deepEqual(ask({ q: 'navy' }).products.map((x) => x.slug), ['wrap', 'shirt'])
  })
  it('an electronics website shows no size or colour list when nothing has one', () => {
    assert.deepEqual(search(shop, EMPTY_SEARCH).facets.map((f) => f.facet).filter((f) => f === 'size' || f === 'colour'), [])
  })
  it('a size that costs more: the price filter and the order use the lowest and highest price, and the card says where it begins', () => {
    const shirt = p('shirt', 'Shirt', 26, undefined, { priceDiffs: [['M', 'Blue', 4]] }), plain = p('plain', 'Plain', 28)
    const found = (q: Partial<SearchQuery>) => search([shirt, plain], { ...EMPTY_SEARCH, ...q }).products.map((x) => x.slug)
    assert.deepEqual(found({ min: 29 }), ['shirt'])
    assert.deepEqual(found({ max: 27 }), ['shirt'])
    // The shirt costs $26 or $30, never something between: $27 to $29 finds only the plain one (ZP-982, review of 31 Dec).
    assert.deepEqual(found({ min: 27, max: 29 }), ['plain'])
    assert.deepEqual(found({ min: 31 }), [])
    assert.deepEqual(found({ sort: 'price-asc' }), ['shirt', 'plain'])
    assert.equal(formatCardPriceUsd(shirt), 'From $26')
    assert.equal(formatCardPriceUsd({ priceUsd: 26, priceDiffs: [['S', '', -2]] }), 'From $24')
    assert.equal(formatCardPriceUsd(plain), '$28')
    assert.equal(formatCardPriceUsd({ priceUsd: null, priceDiffs: [['M', '', 4]] }), null)
  })

})
