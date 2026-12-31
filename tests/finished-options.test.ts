// ZP-981: sizes and colours that are finished for now. Pure.
import assert from 'node:assert'
import { describe, it } from 'node:test'
import { chosenOptions, type ListProduct } from '@/lib/storefront/enquiry-list'
import { finishedOptions, finishedText } from '@/lib/storefront/product-enquiry'
import { checkNewProduct } from '@/lib/websites/validate'

describe('finished sizes and colours', () => {
  it('only what the product really has counts, in its own spelling', () => {
    assert.deepEqual(finishedOptions(['S', 'M', 'L'], 'm, XXL'), ['M'])
    assert.deepEqual(finishedOptions(['S', 'M'], null), [])
    assert.equal(finishedText('S, M, L', 'l; s'), 'S, L')
    // A size the owner took away cannot stay finished; nothing finished is kept as nothing.
    assert.equal(finishedText('S, M', 'L'), null)
    assert.equal(finishedText('', 'L'), null)
  })
  it('a customer cannot keep a finished size or colour on their list', () => {
    const p = { colours: ['Red', 'Navy'], sizes: ['S', 'M'], sizesOut: ['M'], coloursOut: ['Navy'] } as ListProduct
    const line = (size: string | null, colour: string | null) => chosenOptions({ slug: 'x', quantity: 1, size, colour }, p)
    assert.deepEqual(line('M', 'Navy'), { colour: null, size: null })
    assert.deepEqual(line('S', 'Red'), { colour: 'Red', size: 'S' })
    // One colour is named by itself, but not when it is finished.
    assert.deepEqual(chosenOptions({ slug: 'x', quantity: 1, size: null, colour: null }, { ...p, colours: ['Red'], coloursOut: [] }).colour, 'Red')
    assert.deepEqual(chosenOptions({ slug: 'x', quantity: 1, size: null, colour: null }, { ...p, colours: ['Red'], coloursOut: ['Red'] }).colour, null)
  })
  it('the form may send them as a list or as words; anything else is refused', () => {
    const base = { name: 'Shirt', imageKeys: [], websiteIds: [], sizes: 'S, M', quantity: 1 }
    const ok = (o: object) => { const r = checkNewProduct({ ...base, ...o }, true); return r.ok ? [r.value.sizesOut, r.value.coloursOut] : r.errors }
    assert.deepEqual(ok({ sizesOut: ['M'], coloursOut: 'Navy, Red' }), ['M', 'Navy, Red'])
    assert.deepEqual(ok({}), [undefined, undefined])
    assert.ok((ok({ sizesOut: [1, 2] }) as Record<string, string>).sizesOut)
    assert.ok((ok({ coloursOut: 'x'.repeat(500) }) as Record<string, string>).coloursOut)
  })
})
