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
})
