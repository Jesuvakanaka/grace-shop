// ZP-982, review of 31 Dec 13:55: size, colour, price and "can be had" must all be true of ONE thing the customer can choose.
// A product whose Small costs $25 and whose Medium costs $30 has no Medium for $26. Pure.
import assert from 'node:assert'
import { describe, it } from 'node:test'
import type { PublicProduct } from '@/lib/storefront/dto'
import { EMPTY_SEARCH, search, type SearchQuery } from '@/lib/storefront/search'
import { formatCardPriceUsd } from '@/components/storefront/product'

const p = (slug: string, priceUsd: number | null, more: Partial<PublicProduct> = {}): PublicProduct => ({
  slug, name: slug, description: null, category: { slug: 'tops', name: 'Tops' }, colours: null, sizes: null, availability: 'IN_STOCK', images: [], isNew: false, featured: false, priceUsd, ...more,
})
// Base $20, Small +5 = $25, Medium +10 = $30.
const tee = p('tee', 20, { sizes: 'S, M', priceDiffs: [['S', '', 5], ['M', '', 10]] })
// Red and Blue, S and M. Red M and Blue S are finished: only Red S and Blue M can be had.
const shirt = p('shirt', 40, { sizes: 'S, M', colours: 'Red, Blue', pairsOut: [['M', 'Red'], ['S', 'Blue']] })
const run = (all: PublicProduct[], s: Partial<SearchQuery>) => search(all, { ...EMPTY_SEARCH, ...s })
const found = (all: PublicProduct[], s: Partial<SearchQuery>) => run(all, s).products.map((x) => x.slug)
const counts = (all: PublicProduct[], s: Partial<SearchQuery>, f: string) => Object.fromEntries(run(all, s).facets.find((x) => x.facet === f)?.options.map((o) => [o.label, o.count]) ?? [])

describe('one choice must fit everything that is asked', () => {
  it('failure 1 of the review: Medium up to $26 finds nothing (Medium costs $30)', () => {
    assert.deepEqual(found([tee], { size: ['m'], max: 26 }), [])
  })
  it('failure 2 of the review: from $26 to $29 finds nothing (it costs $25 or $30, never between)', () => {
    assert.deepEqual(found([tee], { min: 26, max: 29 }), [])
  })
  it('failure 3 of the review: Red in Medium finds nothing when only Red Small and Blue Medium can be had', () => {
    assert.deepEqual(found([shirt], { colour: ['red'], size: ['m'], available: true }), [])
    assert.deepEqual(found([shirt], { colour: ['red'], size: ['m'] }), [])
  })
  it('what does fit is found: Small up to $26, Medium at $30, Red Small, Blue Medium', () => {
    assert.deepEqual(found([tee], { size: ['s'], max: 26 }), ['tee'])
    assert.deepEqual(found([tee], { size: ['m'], min: 30, max: 30 }), ['tee'])
    assert.deepEqual(found([tee], { min: 25, max: 25 }), ['tee'])
    assert.deepEqual(found([shirt], { colour: ['red'], size: ['s'] }), ['shirt'])
    assert.deepEqual(found([shirt], { colour: ['blue'], size: ['m'], available: true }), ['shirt'])
    assert.deepEqual(found([shirt], { colour: ['red', 'blue'], size: ['m'] }), ['shirt'])
  })
  it('the numbers beside each size and colour say what ticking it would really give', () => {
    const tank = p('tank', 28, { sizes: 'M, L' })
    assert.deepEqual(counts([tee, tank], { max: 26, size: ['m'] }, 'size'), { S: 1, M: 0 }, 'up to $26 only the Small tee is left; Medium stays on the list with 0 so it can be unticked')
    assert.deepEqual(counts([tee, tank], { max: 29 }, 'size'), { S: 1, M: 1, L: 1 })
    assert.deepEqual(counts([shirt, tee], { colour: ['red'], size: ['m'] }, 'size'), { S: 1, M: 0 }, 'in Red there is only Small')
    assert.deepEqual(counts([shirt], { colour: ['red'], size: ['m'] }, 'colour'), { Red: 0, Blue: 1 }, 'in Medium there is only Blue')
    assert.deepEqual(counts([shirt], {}, 'colour'), { Red: 1, Blue: 1 })
  })
  it('a hidden price, a sold-out product and a plain product keep their rules', () => {
    const ask = p('ask', null, { sizes: 'S, M' }), gone = p('gone', 30, { sizes: 'S', availability: 'SOLD_OUT' }), bag = p('bag', 15)
    assert.deepEqual(found([ask, gone, bag], { max: 100 }), ['bag', 'gone'])
    assert.deepEqual(found([ask, gone, bag], { size: ['s'] }), ['ask', 'gone'])
    assert.deepEqual(found([ask, gone, bag], { size: ['s'], available: true }), ['ask'])
    assert.deepEqual(found([ask, gone, bag], { min: 15, max: 15 }), ['bag'])
    // A size that would cost nothing or less has no price: it is never found by a price.
    assert.deepEqual(found([p('odd', 5, { sizes: 'S, M', priceDiffs: [['S', '', -5]] })], { max: 4 }), [])
  })
})

describe('the price on a card that was found by a size, colour or price', () => {
  const card = (all: PublicProduct[], q: Partial<SearchQuery>, slug: string) => { const r = run(all, q); return formatCardPriceUsd(r.products.find((x) => x.slug === slug)!, r.asked.get(slug)) }
  it('says what the asked-for choice costs, not where the whole product begins', () => {
    assert.equal(card([tee], {}, 'tee'), 'From $25')
    assert.equal(card([tee], { size: ['m'] }, 'tee'), '$30')
    assert.equal(card([tee], { max: 26 }, 'tee'), '$25')
    assert.equal(card([tee], { size: ['s', 'm'] }, 'tee'), 'From $25')
    assert.equal(card([p('ask', null, { sizes: 'S, M' })], { size: ['s'] }, 'ask'), null)
  })
})
