// ZP-975: the owner's preview says what the website will say.
import assert from 'node:assert'
import { describe, it } from 'node:test'
import { previewOf, type PreviewInput } from '@/lib/websites/preview'

const typed: PreviewInput = { name: ' Kite 7 ', imageKeys: ['a', 'b'], priceUsd: 140, hidePrice: false, quantity: 6, category: 'Phones', description: ' Good ', sizes: 'S, M,,s', specs: { brand: 'Kite', ramGb: 8, storageGb: 256, condition: 'used' }, isNew: true }
describe('product preview', () => {
  it('uses the website\'s own rules for the name, tag, sizes and details', () => {
    const p = previewOf(typed, 'other')
    assert.equal(p.name, 'Kite 7, 8 GB / 256 GB'); assert.deepEqual(p.badge, { kind: 'new', label: 'Just in' }); assert.deepEqual(p.sizes, ['S', 'M']); assert.deepEqual(p.colours, []); assert.deepEqual(previewOf({ ...typed, colours: 'Black, navy,, black' }, 'fashion').colours, ['Black', 'navy'])
    assert.ok(p.details.some((d) => d.label === 'Condition' && d.value === 'Used')); assert.equal(p.priceUsd, 140); assert.equal(p.description, 'Good')
    assert.equal(previewOf(typed, 'fashion').badge?.label, 'New')
    assert.equal(previewOf({ ...typed, quantity: 0 }, 'other').badge?.label, 'Sold out'); assert.equal(previewOf({ ...typed, quantity: null, isNew: false }, 'other').badge, null)
  })
  it('a website\'s own name, price and photos win; a hidden price is never shown', () => {
    const own = { title: 'Kite seven', price: { usd: 99 }, imageKeys: ['c'] }
    const p = previewOf({ ...typed, specs: null }, 'other', own); assert.equal(p.name, 'Kite seven'); assert.equal(p.priceUsd, 99); assert.deepEqual(p.imageKeys, ['c'])
    for (const q of [previewOf({ ...typed, hidePrice: true }, 'other'), previewOf(typed, 'other', { title: null, price: { usd: null }, imageKeys: null })]) { assert.equal(q.priceUsd, null); assert.equal(q.askForPrice, true) }
    assert.deepEqual(previewOf(typed, 'other', { title: null, price: null, imageKeys: null }).imageKeys, ['a', 'b'])
  })
  it('a website with its own price keeps showing it when the product\'s price is hidden, as saving does', () => {
    assert.equal(previewOf({ ...typed, hidePrice: true }, 'other', { title: null, price: { usd: 99 }, imageKeys: null }).priceUsd, 99)
  })
  it('an empty form is not an error', () => {
    const p = previewOf({ ...typed, name: '', imageKeys: [], priceUsd: null, specs: { ramGb: 8 }, category: '' }, 'other'); assert.equal(p.name, ''); assert.equal(p.askForPrice, false)
  })
  it('finished sizes and a size that costs more show in the preview as on the website', () => {
    const shirt: PreviewInput = { name: 'Shirt', imageKeys: [], priceUsd: 26, hidePrice: false, quantity: 6, category: 'Tops', description: '', sizes: 'S, M', colours: 'Blue, White', specs: null, isNew: false }
    const plain = previewOf(shirt, 'fashion'); assert.deepEqual([plain.sizesOut, plain.coloursOut, plain.pairsOut, plain.priceFrom, plain.soldOut], [[], [], [], false, false])
    const marked = previewOf({ ...shirt, sizesOut: ['M'] }, 'fashion'); assert.deepEqual(marked.sizesOut, ['M']); assert.equal(marked.soldOut, false)
    const counted = previewOf({ ...shirt, variants: [{ size: 'S', colour: 'Blue', quantity: 2 }, { size: 'S', colour: 'White', quantity: 1 }, { size: 'M', colour: 'Blue', quantity: 3, priceDiffUsd: 4 }, { size: 'M', colour: 'White', quantity: 0 }] }, 'fashion')
    assert.deepEqual(counted.pairsOut, [['M', 'White']]); assert.equal(counted.priceFrom, true); assert.equal(counted.priceUsd, 26); assert.equal(counted.soldOut, false)
    assert.equal(previewOf({ ...shirt, variants: [{ size: 'S', colour: '', quantity: null, priceDiffUsd: -2 }] }, 'fashion').priceUsd, 24)
    // A hidden price stays hidden, and a website with its own price begins from that one.
    assert.equal(previewOf({ ...shirt, hidePrice: true, variants: [{ size: 'M', colour: 'Blue', quantity: null, priceDiffUsd: 4 }] }, 'fashion').priceFrom, false)
    assert.equal(previewOf({ ...shirt, variants: [{ size: 'M', colour: 'Blue', quantity: null, priceDiffUsd: -4 }] }, 'fashion', { title: null, price: { usd: 40 }, imageKeys: null }).priceUsd, 36)
    const none = previewOf({ ...shirt, sizesOut: ['S', 'M'] }, 'fashion'); assert.equal(none.soldOut, true); assert.equal(none.badge?.kind, 'sold-out')
  })

})
