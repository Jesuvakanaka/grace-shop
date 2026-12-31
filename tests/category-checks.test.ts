// ZP-1331: checks the owner sets for a category. Pure.
import assert from 'node:assert'
import { describe, it } from 'node:test'
import { missingChecks, missingWords, readChecks } from '@/lib/websites/category-checks'
import { parseCategoryInput } from '@/lib/website/validation'

const full = { description: 'Cotton, lined.', sizes: 'S, M', colours: 'Red', specs: { brand: 'Kite', model: 'Kite 7' } }
const offer = { priceUsd: 35, imageKeys: ['a', 'b'] }
const ALL = ['description', 'sizes', 'colours', 'price', 'twoPhotos', 'brandModel'] as const

describe('category checks', () => {
  it('a product that has everything misses nothing; with no checks nothing is asked', () => {
    assert.deepEqual(missingChecks(ALL, full, offer), [])
    assert.deepEqual(missingChecks([], { description: null, sizes: null, colours: null, specs: null }, { priceUsd: null, imageKeys: [] }), [])
  })
  it('each check looks at its own thing', () => {
    assert.deepEqual(missingChecks(ALL, { ...full, description: '  ' }, offer), ['description'])
    assert.deepEqual(missingChecks(ALL, { ...full, sizes: ' , ' }, offer), ['sizes'])
    assert.deepEqual(missingChecks(ALL, { ...full, colours: null }, offer), ['colours'])
    assert.deepEqual(missingChecks(ALL, { ...full, specs: { brand: 'Kite' } }, offer), ['brandModel'])
    assert.deepEqual(missingChecks(ALL, { ...full, specs: null }, offer), ['brandModel'])
  })
  it('the price and the photos are the ones this website shows', () => {
    // "Ask for the price" on one website, a price on the other: only the first is not ready.
    assert.deepEqual(missingChecks(['price', 'twoPhotos'], full, { priceUsd: null, imageKeys: ['a'] }), ['price', 'twoPhotos'])
    assert.deepEqual(missingChecks(['price', 'twoPhotos'], full, { priceUsd: 40, imageKeys: ['a', 'b', 'c'] }), [])
    assert.deepEqual(missingChecks(['price'], full, { priceUsd: 0, imageKeys: [] }), ['price'])
  })
  it('the owner is told in a plain sentence', () => {
    assert.equal(missingWords('Dresses', ['sizes']), 'Dresses must have sizes before a website shows them. Add them first.')
    assert.equal(missingWords('Dresses', ['description']), 'Dresses must have a description before a website shows them. Add it first.')
    assert.equal(missingWords('Phones', ['description', 'price', 'brandModel']), 'Phones must have a description, a price customers can see and the brand and model before a website shows them. Add them first.')
  })
  it('only known checks are kept, each once, in the order shown; anything else is refused', () => {
    assert.deepEqual(readChecks(['price', 'sizes', 'price', 'nonsense', 3]), ['sizes', 'price'])
    assert.deepEqual(readChecks('sizes'), [])
    const ok = parseCategoryInput({ mustHave: ['price', 'sizes'] }, { create: false }); assert.ok(ok.ok && ok.data.mustHave?.join() === 'sizes,price')
    for (const bad of [['stock'], 'sizes', [1], null]) { const r = parseCategoryInput({ mustHave: bad }, { create: false }); assert.ok(!r.ok && r.field === 'mustHave', JSON.stringify(bad)) }
    const none = parseCategoryInput({ mustHave: [] }, { create: false }); assert.ok(none.ok && none.data.mustHave?.length === 0)
  })
})
