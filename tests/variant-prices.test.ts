// ZP-981, ZP-982, review of 31 Dec 12:08: a starting price comes from what a customer can really choose, and a list never
// quotes a price for a size that can no longer be had.
//   npx tsx --test tests/variant-prices.test.ts
import assert from 'node:assert'
import { describe, it } from 'node:test'
import { formatCardPriceUsd } from '@/components/storefront/product'
import type { PublicProduct } from '@/lib/storefront/dto'
import { listHref, listMessage, listTotal, type ListLine, type ListProduct } from '@/lib/storefront/enquiry-list'
import { EMPTY_SEARCH, search, type SearchQuery } from '@/lib/storefront/search'
import { previewOf, type PreviewInput } from '@/lib/websites/preview'
import type { PriceDiff } from '@/lib/websites/variants'

const tee = (more: Partial<PublicProduct> = {}): PublicProduct => ({
  slug: 'tee', name: 'Tee', description: null, category: { slug: 'tops', name: 'Tops' }, colours: null, sizes: 'S, M', availability: 'IN_STOCK', preOrder: null, images: [], video: null,
  isNew: false, featured: false, priceUsd: 20, ref: null, priceDiffs: [['S', '', 5], ['M', '', 10]], ...more,
} as unknown as PublicProduct)
const inList = (more: Partial<ListProduct> = {}): ListProduct => ({ slug: 'tee', name: 'Tee', href: '/p/tee', url: 'https://style.example/p/tee', priceUsd: 20, image: null, colours: [], sizes: ['S', 'M'], priceDiffs: [['S', '', 5], ['M', '', 10]], availability: 'IN_STOCK', preOrder: null, ref: 'P-0007', ...more })
const line = (more: Partial<ListLine> = {}): ListLine => ({ slug: 'tee', colour: null, size: 'S', quantity: 2, ...more })
const CONTACT = { whatsappNumber: '+263 77 555 0101', shopName: 'Moyo Style', enquiryTemplate: '', generalEnquiryMessage: '' }
const text = (href: string | null) => decodeURIComponent((href ?? '').split('?text=')[1] ?? '')

describe('the starting price comes from what can be chosen', () => {
  it('base $20, Small $25, Medium $30: the card says From $25, never $20', () => {
    assert.equal(formatCardPriceUsd(tee()), 'From $25')
  })
  it('a cheaper size that is sold out does not set the starting price', () => {
    assert.equal(formatCardPriceUsd(tee({ sizesOut: ['S'] })), '$30')
    // Sizes and colours: S in Blue is the cheap one and is finished; S in White and M are not.
    const two = tee({ colours: 'Blue, White', priceDiffs: [['S', 'Blue', -5], ['M', 'Blue', 10], ['M', 'White', 10]] as PriceDiff[], pairsOut: [['S', 'Blue']] })
    assert.equal(formatCardPriceUsd(two), 'From $20')
    assert.equal(formatCardPriceUsd({ ...two, pairsOut: [] }), 'From $15')
  })
  it('more and less, every size the same, another price on another website, a hidden price', () => {
    assert.equal(formatCardPriceUsd(tee({ priceDiffs: [['S', '', -2]] })), 'From $18')
    assert.equal(formatCardPriceUsd(tee({ priceDiffs: [['S', '', 5], ['M', '', 5]] })), '$25', 'one price for all: no "From"')
    assert.equal(formatCardPriceUsd(tee({ priceUsd: 40 })), 'From $45', 'the website with its own price of $40')
    assert.equal(formatCardPriceUsd(tee({ priceUsd: null })), null)
    assert.equal(formatCardPriceUsd(tee({ priceDiffs: undefined })), '$20')
  })
  it('a size that would cost nothing or less on a cheaper website is never a price', () => {
    // This website sells it for $4; Small is $5 less.
    assert.equal(formatCardPriceUsd(tee({ priceUsd: 4, priceDiffs: [['S', '', -5], ['M', '', 0]] })), '$4')
    assert.equal(formatCardPriceUsd(tee({ priceUsd: 4, priceDiffs: [['S', '', -5], ['M', '', -4]] })), null)
  })
  it('the price filter and the order use the same prices', () => {
    const plain = { ...tee({ priceDiffs: undefined, sizes: null }), slug: 'plain', name: 'Plain', priceUsd: 22 }
    const found = (q: Partial<SearchQuery>, all = [tee(), plain]) => search(all, { ...EMPTY_SEARCH, ...q }).products.map((x) => x.slug)
    assert.deepEqual(found({ max: 22 }), ['plain'], 'nothing of the tee costs $22 or less')
    assert.deepEqual(found({ min: 26 }), ['tee'])
    assert.deepEqual(found({ sort: 'price-asc' }), ['plain', 'tee'])
    assert.deepEqual(found({ max: 26 }, [tee({ sizesOut: ['S'] }), plain]), ['plain'], 'the $25 size is sold out')
  })
  it('the owner preview says the same as the card', () => {
    const typed: PreviewInput = { name: 'Tee', imageKeys: [], priceUsd: 20, hidePrice: false, quantity: 5, category: 'Tops', description: '', sizes: 'S, M', colours: '', specs: null, isNew: false, variants: [{ size: 'S', colour: '', quantity: null, priceDiffUsd: 5 }, { size: 'M', colour: '', quantity: null, priceDiffUsd: 10 }] }
    const p = previewOf(typed, 'fashion'); assert.deepEqual([p.priceUsd, p.priceFrom], [25, true])
    const out = previewOf({ ...typed, sizesOut: ['S'] }, 'fashion'); assert.deepEqual([out.priceUsd, out.priceFrom], [30, false])
    const own = previewOf(typed, 'fashion', { title: null, price: { usd: 40 }, imageKeys: null }); assert.deepEqual([own.priceUsd, own.priceFrom], [45, true])
    assert.equal(previewOf({ ...typed, hidePrice: true }, 'fashion').priceUsd, null)
  })
})

describe('the WhatsApp list never quotes a price for a size that is gone', () => {
  it('two of Small at $25 each: quantities, total, the shop number, the size and the link', () => {
    const lines = [{ line: line(), product: inList() }]
    assert.equal(listTotal(lines), 50)
    const href = listHref(CONTACT, lines)!; assert.match(href, /^https:\/\/wa\.me\/263775550101\?text=/)
    assert.equal(text(href), 'Hi Moyo Style, I\'m interested in this:\n\n1. Tee (ref P-0007)\nSize: S, Quantity: 2, $25 each\nhttps://style.example/p/tee\n\nTotal: $50\n\nCan you help me with it?')
  })
  it('Small has become unavailable: no $40, no total, and it must be chosen again before sending', () => {
    const lines = [{ line: line(), product: inList({ sizesOut: ['S'] }) }]
    const said = listMessage('Moyo Style', lines)
    assert.doesNotMatch(said, /\$40|\$20|\$25|Total/, said)
    assert.equal(listTotal(lines), null)
    assert.equal(listHref(CONTACT, lines), null, 'Medium can still be had: the customer chooses again first')
  })
  it('the size is not offered any more at all: the same', () => {
    const lines = [{ line: line({ size: 'XS' }), product: inList() }]
    assert.equal(listTotal(lines), null); assert.equal(listHref(CONTACT, lines), null); assert.doesNotMatch(listMessage('Moyo Style', lines), /\$20 each|Total/)
  })
  it('nothing of it can be had any more: the message asks to be told, with no price and no total', () => {
    const lines = [{ line: line(), product: inList({ sizesOut: ['S', 'M'], availability: 'SOLD_OUT' }) }, { line: { slug: 'cap', colour: null, size: null, quantity: 1 }, product: inList({ slug: 'cap', name: 'Cap', url: 'https://style.example/p/cap', sizes: [], priceDiffs: undefined, priceUsd: 8, ref: null }) }]
    const href = listHref(CONTACT, lines); assert.ok(href); const said = text(href)
    assert.match(said, /1\. Tee \(ref P-0007\)\nQuantity: 2\nSold out now\. Please tell me when it is back\./); assert.match(said, /2\. Cap\n\$8\n/); assert.doesNotMatch(said, /Total|\$25|\$20|\$40|null/)
  })
  it('no size chosen yet where sizes cost differently: "from", and no total', () => {
    const lines = [{ line: line({ size: null }), product: inList() }]
    const said = listMessage('Moyo Style', lines); assert.match(said, /Quantity: 2, from \$25 each/); assert.doesNotMatch(said, /Total/); assert.equal(listTotal(lines), null); assert.ok(listHref(CONTACT, lines))
  })
  it('a size that would cost nothing or less, and a hidden price: asked, never a number; the message never says "null"', () => {
    for (const product of [inList({ priceUsd: 4, priceDiffs: [['S', '', -5]] }), inList({ priceUsd: null })]) {
      const lines = [{ line: line(), product }, { line: { slug: 'cap', colour: null, size: null, quantity: 1 }, product: inList({ slug: 'cap', name: 'Cap', sizes: [], priceDiffs: undefined, priceUsd: 8 }) }]
      const said = listMessage('Moyo Style', lines); assert.equal(listTotal(lines), null); assert.doesNotMatch(said, /null|Total|\$-|\$0|\$4 each/, said); assert.match(said, /Size: S, Quantity: 2\n/)
    }
  })
  it('sizes and colours: Medium in White is finished, Medium in Blue costs $4 more', () => {
    const shirt = inList({ priceUsd: 26, colours: ['Blue', 'White'], priceDiffs: [['M', 'Blue', 4]], pairsOut: [['M', 'White']] })
    assert.equal(listTotal([{ line: line({ size: 'M', colour: 'Blue', quantity: 3 }), product: shirt }]), 90)
    const gone = [{ line: line({ size: 'M', colour: 'White', quantity: 3 }), product: shirt }]
    assert.equal(listTotal(gone), null); assert.equal(listHref(CONTACT, gone), null); assert.doesNotMatch(listMessage('Moyo Style', gone), /\$78|\$26 each|Total/)
  })
})
