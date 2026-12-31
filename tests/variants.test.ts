// ZP-981: stock for each size and colour. Pure.
import assert from 'node:assert'
import { describe, it } from 'node:test'
import { chosenOptions, type ListProduct } from '@/lib/storefront/enquiry-list'
import { toPublicProduct, type PublicProductRow } from '@/lib/storefront/dto'
import { checkNewProduct } from '@/lib/websites/validate'
import { linePriceUsd, listMessage, listTotal } from '@/lib/storefront/enquiry-list'
import { checkCountsShape, chosenDiff, countedTotal, finishedByCount, fitCounts, isCounted, isFinished, priceDiffs, priceSpan, stillFits, variantKeys, variantLabel, VARIANTS_MAX, withDiff, type PriceDiff } from '@/lib/websites/variants'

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
    for (const bad of ['3', [{ size: 'S', colour: '', quantity: -1 }], [{ size: 'S', colour: '', quantity: 1.5 }], [{ size: 'S', colour: '', quantity: '2' }], [{ size: 'S' }], [null]]) assert.equal(checkCountsShape(bad).ok, false, JSON.stringify(bad))
    const named = checkCountsShape([{ size: 'M', colour: 'Red', quantity: -2 }]); assert.ok(!named.ok && /M · Red/.test(named.error))
    // Not counted (the row is there for its price) is a shape of its own.
    assert.deepEqual(checkCountsShape([{ size: 'M', colour: '', quantity: null, priceDiffUsd: 5 }]), { ok: true, value: [{ size: 'M', colour: '', quantity: null, priceDiffUsd: 5 }] })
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

describe('a size or colour that costs more or less', () => {
  const p = (size: string, colour: string, quantity: number | null, priceDiffUsd?: number) => ({ size, colour, quantity, ...(priceDiffUsd ? { priceDiffUsd } : {}) })
  it('the shape: a difference with at most two decimals; nothing odd', () => {
    assert.deepEqual(checkCountsShape([p('XL', '', null, 5), p('S', '', null, -2.5)]), { ok: true, value: [p('XL', '', null, 5), p('S', '', null, -2.5)] })
    for (const bad of ['5', NaN, 1.234, 100_000, Infinity]) { const r = checkCountsShape([{ size: 'XL', colour: '', quantity: null, priceDiffUsd: bad }]); assert.ok(!r.ok && /XL costs/.test(r.error), String(bad)) }
  })
  it('counted or not is for all of them together; rows are kept only when they say something', () => {
    // Prices only: no count is asked, and the product keeps its one number.
    const priced = fitCounts([p('S', '', null), p('XL', '', null, 5)], 'S, XL', null)
    assert.deepEqual(priced, { ok: true, value: [p('S', '', null), p('XL', '', null, 5)] }); assert.equal(priced.ok && isCounted(priced.value), false)
    // A mix of counted and not counted names the missing one.
    const mixed = fitCounts([p('S', '', 2), p('XL', '', null, 5)], 'S, XL', null); assert.ok(!mixed.ok && mixed.error === 'Say how many you have of XL.')
    // Neither counted nor priced differently: nothing to keep.
    assert.deepEqual(fitCounts([p('S', '', null), p('XL', '', null)], 'S, XL', null), { ok: true, value: [] })
    const both = fitCounts([p('S', '', 2), p('XL', '', 1, 5)], 'S, XL', null); assert.ok(both.ok && isCounted(both.value) && countedTotal(both.value) === 3)
  })
  const diffs: PriceDiff[] = [['XL', 'Red', 5], ['XL', 'Navy', 5], ['S', 'Navy', -2.5]]
  it('the price follows the choice once it names one size and colour', () => {
    assert.deepEqual(priceDiffs([p('S', 'Red', 1), p('XL', 'Red', 0, 5)]), [['XL', 'Red', 5]])
    assert.deepEqual([chosenDiff(diffs, 'XL', 'Red'), chosenDiff(diffs, 'S', 'Navy'), chosenDiff(diffs, 'S', 'Red'), chosenDiff(diffs, 'XL', null), chosenDiff(diffs, null, 'Navy'), chosenDiff(undefined, 'XL', 'Red')], [5, -2.5, 0, 0, 0, 0])
    // Sizes only: the size is enough.
    assert.equal(chosenDiff([['XL', '', 5]], 'XL', null), 5)
    assert.equal(withDiff(19.99, 0.02), 20.01); assert.equal(withDiff(25, -2.5), 22.5)
    assert.deepEqual(priceSpan({ priceUsd: 25, priceDiffs: diffs }), { from: 22.5, to: 30 }); assert.deepEqual(priceSpan({ priceUsd: 25, priceDiffs: [] }), { from: 25, to: 25 }); assert.equal(priceSpan({ priceUsd: null, priceDiffs: diffs }), null)
  })
  it('the list, its total and the message use the price of what was chosen', () => {
    const product = { slug: 'shirt', name: 'Shirt', href: '/p/shirt', url: null, priceUsd: 25, image: null, colours: ['Red', 'Navy'], sizes: ['S', 'XL'], availability: 'IN_STOCK', preOrder: null, ref: null, priceDiffs: diffs } as ListProduct
    const line = (size: string | null, colour: string | null, quantity = 1) => ({ slug: 'shirt', size, colour, quantity })
    assert.deepEqual([linePriceUsd(line('XL', 'Red'), product), linePriceUsd(line('S', 'Navy'), product), linePriceUsd(line('XL', null), product), linePriceUsd(line(null, null), { ...product, priceUsd: null })], [30, 22.5, 30, null], 'XL costs $30 in every colour, so it is certain without one')
    const lines = [{ line: line('XL', 'Red', 2), product }, { line: line('S', 'Navy'), product }]
    assert.equal(listTotal(lines), 82.5)
    const message = listMessage('Moyo Style', lines); assert.match(message, /Size: XL, Colour: Red, Quantity: 2, \$30 each/); assert.match(message, /Size: S, Colour: Navy, \$22\.50/); assert.match(message, /Total: \$82\.50/)
  })
  it('the public product carries the differences only while its price is shown', () => {
    const row = (priceDisplay: string) => ({ id: 1, itemNumber: 'V-1', productName: 'Shirt', publicName: null, slug: 'shirt', publicDescription: null, colours: null, sizes: 'S, XL', sizesOut: null, coloursOut: null, variants: [{ size: 'S', colour: '', quantity: null, priceDiffUsd: '0' }, { size: 'XL', colour: '', quantity: null, priceDiffUsd: '5.00' }], featured: false, sortOrder: 0, published: true, publishedAt: null, priceDisplay, sellingPriceUsd: 25, currentQuantity: 4, listingType: 'IN_STOCK', preorderShipFrom: null, preorderShipTo: null, loveCount: 0, specs: null, category: { slug: 'tops', name: 'Tops' }, images: [] }) as unknown as PublicProductRow
    assert.deepEqual(toPublicProduct(row('SHOW_PRICE'), { now: new Date() }).priceDiffs, [['XL', '', 5]])
    assert.equal(toPublicProduct(row('ASK_FOR_PRICE'), { now: new Date() }).priceDiffs, undefined)
    // Kept for its price alone, a row says nothing about stock.
    assert.equal(toPublicProduct(row('SHOW_PRICE'), { now: new Date() }).sizesOut, undefined)
  })
  it('every size finished: the product is sold out by itself, while one size left keeps it on sale', () => {
    const row = (sizesOut: string | null, coloursOut: string | null = null) => ({ id: 1, itemNumber: 'V-1', productName: 'Shirt', publicName: null, slug: 'shirt', publicDescription: null, colours: 'Red, Navy', sizes: 'S, M', sizesOut, coloursOut, variants: [], featured: false, sortOrder: 0, published: true, publishedAt: null, priceDisplay: 'SHOW_PRICE', sellingPriceUsd: 25, currentQuantity: 40, listingType: 'IN_STOCK', preorderShipFrom: null, preorderShipTo: null, loveCount: 0, specs: null, category: { slug: 'tops', name: 'Tops' }, images: [] }) as unknown as PublicProductRow
    const now = { now: new Date() }
    assert.equal(toPublicProduct(row('S, M'), now).availability, 'SOLD_OUT')
    assert.equal(toPublicProduct(row(null, 'Red, Navy'), now).availability, 'SOLD_OUT')
    assert.equal(toPublicProduct(row('S'), now).availability, 'IN_STOCK')
    assert.equal(toPublicProduct(row(null), now).availability, 'IN_STOCK')
    // No sizes and no colours: only the number counts.
    assert.equal(toPublicProduct({ ...row(null), sizes: null, colours: null } as PublicProductRow, now).availability, 'IN_STOCK')
    // A product still to arrive is never sold out.
    assert.equal(toPublicProduct({ ...row('S, M'), listingType: 'PRE_ORDER', currentQuantity: 0 } as unknown as PublicProductRow, now).availability, 'IN_STOCK')
  })

})
