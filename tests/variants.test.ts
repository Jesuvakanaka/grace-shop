// ZP-981: stock for each size and colour. Pure.
import assert from 'node:assert'
import { describe, it } from 'node:test'
import { chosenOptions, type ListProduct } from '@/lib/storefront/enquiry-list'
import { toPublicProduct, type PublicProductRow } from '@/lib/storefront/dto'
import { checkNewProduct } from '@/lib/websites/validate'
import { checkCountsShape, countedTotal, finishedByCount, fitCounts, isFinished, stillFits, variantKeys, variantLabel, VARIANTS_MAX } from '@/lib/websites/variants'

const v = (size: string, colour: string, quantity: number) => ({ size, colour, quantity })

describe('what there is to count', () => {
  it('every size in every colour; only sizes, or only colours, when the other is not given', () => {
    assert.deepEqual(variantKeys('S, M', 'Red; Navy').map(variantLabel), ['S · Red', 'S · Navy', 'M · Red', 'M · Navy'])
    assert.deepEqual(variantKeys('S, M', null).map(variantLabel), ['S', 'M'])
    assert.deepEqual(variantKeys('', 'Red').map(variantLabel), ['Red'])
    assert.deepEqual(variantKeys(null, ' , '), [])
  })
  it('the shape: whole numbers of 0 or more, not too many rows', () => {
    assert.deepEqual(checkCountsShape([v(' S ', '', 3)]), { ok: true, value: [v('S', '', 3)] })
    assert.deepEqual(checkCountsShape(null), { ok: true, value: [] })
    for (const bad of ['3', [{ size: 'S', colour: '', quantity: -1 }], [{ size: 'S', colour: '', quantity: 1.5 }], [{ size: 'S', colour: '', quantity: null }], [{ size: 'S' }], [null]]) assert.equal(checkCountsShape(bad).ok, false, JSON.stringify(bad))
    const named = checkCountsShape([{ size: 'M', colour: 'Red', quantity: null }]); assert.ok(!named.ok && /M · Red/.test(named.error))
    assert.equal(checkCountsShape(Array.from({ length: VARIANTS_MAX + 1 }, (_, i) => v(String(i), '', 1))).ok, false)
    const form = checkNewProduct({ name: 'Shirt', imageKeys: [], websiteIds: [], sizes: 'S', quantity: 1, variants: [v('S', '', 2)] }, true); assert.ok(form.ok && form.value.variants?.length === 1)
    const wrong = checkNewProduct({ name: 'Shirt', imageKeys: [], websiteIds: [], sizes: 'S', quantity: 1, variants: 'two' }, true); assert.ok(!wrong.ok && wrong.errors.variants)
  })
  it('the counts must be there for exactly what the product has; its own spelling and order win', () => {
    const r = fitCounts([v('m', 'RED', 2), v('S', 'Red', 1), v('XL', 'Red', 9)], 'S, M', 'Red')
    assert.deepEqual(r, { ok: true, value: [v('S', 'Red', 1), v('M', 'Red', 2)] }); assert.equal(r.ok && countedTotal(r.value), 3)
    const missing = fitCounts([v('S', 'Red', 1)], 'S, M, L', 'Red'); assert.ok(!missing.ok && missing.error === 'Say how many you have of M · Red and 1 more.')
    assert.equal(fitCounts([v('S', '', 1)], '', '').ok, false)
    assert.deepEqual(fitCounts([], 'S, M', 'Red'), { ok: true, value: [] })
    assert.equal(stillFits([v('S', '', 1), v('M', '', 0)], 'S, M', null), true)
    assert.equal(stillFits([v('S', '', 1), v('M', '', 0)], 'S, M, L', null), false)
    assert.equal(stillFits([], null, null), true)
  })
})

describe('what a customer learns', () => {
  const rows = [v('S', 'Red', 0), v('S', 'Navy', 2), v('M', 'Red', 0), v('M', 'Navy', 0), v('L', 'Red', 1), v('L', 'Navy', 1)]
  it('a size is finished when it is at 0 in every colour; a pair when only that one is', () => {
    assert.deepEqual(finishedByCount(rows), { sizes: ['M'], colours: [], pairs: [['S', 'Red']] })
    assert.deepEqual(finishedByCount([v('S', '', 0), v('M', '', 4)]), { sizes: ['S'], colours: [], pairs: [] })
    assert.deepEqual(finishedByCount([]), { sizes: [], colours: [], pairs: [] })
  })
  it('S is finished once Red is chosen, and Red once S is chosen; not before', () => {
    const out = { sizesOut: ['M'], pairsOut: [['S', 'Red']] as [string, string][] }
    assert.deepEqual([isFinished('size', 'M', null, out), isFinished('size', 'S', null, out), isFinished('size', 'S', 'Red', out), isFinished('size', 'S', 'Navy', out), isFinished('colour', 'Red', 'S', out), isFinished('colour', 'Red', 'L', out)], [true, false, true, false, true, false])
  })
  it('the public product says what is finished and never how many there are', () => {
    const row = { id: 1, itemNumber: 'V-1', productName: 'Shirt', publicName: null, slug: 'shirt', publicDescription: null, colours: 'Red, Navy', sizes: 'S, M, L', sizesOut: 'L', coloursOut: null, variants: rows, featured: false, sortOrder: 0, published: true, publishedAt: null, priceDisplay: 'SHOW_PRICE', sellingPriceUsd: 10, currentQuantity: 4, listingType: 'IN_STOCK', preorderShipFrom: null, preorderShipTo: null, loveCount: 0, specs: null, category: { slug: 'tops', name: 'Tops' }, images: [] } as unknown as PublicProductRow
    const p = toPublicProduct(row, { now: new Date() })
    assert.deepEqual([p.sizesOut, p.coloursOut, p.pairsOut], [['M', 'L'], undefined, [['S', 'Red']]])
    assert.doesNotMatch(JSON.stringify(p), /quantity|variants|"2"/)
  })
  it('a list keeps the colour and drops a size that is finished in it', () => {
    const p = { colours: ['Red', 'Navy'], sizes: ['S', 'M', 'L'], sizesOut: ['M'], pairsOut: [['S', 'Red']] } as ListProduct
    const line = (size: string | null, colour: string | null) => chosenOptions({ slug: 'x', quantity: 1, size, colour }, p)
    assert.deepEqual([line('S', 'Red'), line('S', 'Navy'), line('S', null), line('M', 'Navy')], [{ colour: 'Red', size: null }, { colour: 'Navy', size: 'S' }, { colour: null, size: 'S' }, { colour: 'Navy', size: null }])
  })
})
