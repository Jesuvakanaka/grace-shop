// ZP-982: a customer's own list and the one WhatsApp message about it. Pure.
import assert from 'node:assert'
import { describe, it } from 'node:test'
import { addLine, changeLine, chosenOptions, goneWords, LIST_MAX, listHref, listMessage, listTotal, readList, removeLine, type FullLine, type ListLine, type ListProduct } from '@/lib/storefront/enquiry-list'

const line = (slug: string, more: Partial<ListLine> = {}): ListLine => ({ slug, colour: null, size: null, quantity: 1, ...more })
const product = (slug: string, more: Partial<ListProduct> = {}): ListProduct => ({
  slug, name: slug, href: `/p/${slug}`, url: `https://shop.example/p/${slug}`, priceUsd: 10, image: null, colours: [], sizes: [], availability: 'IN_STOCK', preOrder: null, ref: null, ...more,
})
const full = (l: ListLine, p: Partial<ListProduct> = {}): FullLine => ({ line: l, product: product(l.slug, p) })

describe('the list kept on the device', () => {
  it('reads anything strange as nothing, and never more than it should', () => {
    for (const bad of [null, '', '{', '5', '{}', 'null', '[null,4,{"slug":"../x"},{"slug":7}]']) assert.deepEqual(readList(bad), [])
    assert.deepEqual(readList(JSON.stringify([{ slug: 'a', size: ' M ', colour: 'x'.repeat(61), quantity: 1e9, extra: 1 }])), [line('a', { size: 'M', quantity: 99 })])
    assert.deepEqual(readList(JSON.stringify([{ slug: 'a', quantity: -3 }, { slug: 'b', quantity: 'two' }])), [line('a'), line('b')])
    assert.equal(readList(JSON.stringify(Array.from({ length: 40 }, (_, i) => line(`p${i}`)))).length, LIST_MAX)
  })
  it('adds a choice once, keeps two sizes apart, and joins lines that become the same', () => {
    const two = [line('dress', { size: 'S' }), line('dress', { size: 'M', quantity: 2 })]
    let l = addLine(addLine([], { slug: 'dress', colour: null, size: 'S' }), { slug: 'dress', colour: null, size: 'M' })
    assert.equal(addLine(l, { slug: 'dress', colour: null, size: 'M' }), l)
    l = changeLine(l, l[1], { quantity: 2 }); assert.deepEqual(l, two)
    assert.deepEqual(changeLine(l, l[1], { size: 'S' }), [line('dress', { size: 'S', quantity: 3 })])
    assert.deepEqual(removeLine(l, l[0]), [two[1]])
  })
})

describe('the message', () => {
  it('names each product with its choice, number, price and address, and the total', () => {
    const text = listMessage('Msasa Tech', [full(line('nova', { quantity: 2 }), { name: 'Nova X, 8 GB / 256 GB', priceUsd: 219, ref: 'NX-1' }), full(line('case', { size: 'M' }), { sizes: ['S', 'M'], colours: ['Black'], priceUsd: 7.5 })])
    assert.equal(text, `Hi Msasa Tech, I'm interested in these 2:

1. Nova X, 8 GB / 256 GB (ref NX-1)
Quantity: 2, $219 each
https://shop.example/p/nova

2. case
Size: M, Colour: Black, $7.50
https://shop.example/p/case

Total: $445.50

Can you help me with them?`)
  })
  it('a hidden price or a sold-out product leaves the total out instead of a wrong one', () => {
    assert.equal(listTotal([full(line('a')), full(line('b'), { priceUsd: null })]), null)
    assert.equal(listTotal([full(line('a')), full(line('b'), { availability: 'SOLD_OUT' })]), null)
    assert.equal(listTotal([]), null)
    assert.equal(listTotal([full(line('a', { quantity: 3 }), { priceUsd: 0.1 })]), 0.3)
    const text = listMessage('S', [full(line('a')), full(line('b'), { priceUsd: null, availability: 'SOLD_OUT' })])
    assert.doesNotMatch(text, /Total|null/); assert.match(text, /Sold out now\. Please tell me when it is back\./)
  })
  it('one product reads as one, and a size the shop dropped is not asked for', () => {
    const one = full(line('a', { size: 'XL', colour: 'Red' }), { sizes: ['S'], colours: ['Blue', 'Green'] })
    assert.deepEqual(chosenOptions(one.line, one.product), { size: null, colour: null })
    const text = listMessage('S', [one]); assert.match(text, /interested in this:/); assert.match(text, /help me with it\?$/); assert.doesNotMatch(text, /XL|Red|Total/)
  })
  it('makes a link only with a usable number and something to ask; a full list stays short enough to open', () => {
    const c = { whatsappNumber: '+263 77 000 0002', enquiryTemplate: '', generalEnquiryMessage: '', shopName: 'Tech & Co' } as Parameters<typeof listHref>[0]
    assert.equal(listHref(c, []), null); assert.equal(listHref({ ...c, whatsappNumber: '123' }, [full(line('a'))]), null)
    const href = listHref(c, [full(line('a'), { name: 'Cable #2 & plug' })])!
    assert.ok(href.startsWith('https://wa.me/263770000002?text=')); assert.match(new URL(href).searchParams.get('text')!, /Tech & Co[\s\S]*Cable #2 & plug/)
    const most = Array.from({ length: LIST_MAX }, (_, i) => full(line(`kite-7-pro-16-gb-512-gb-${i}`, { quantity: 12 }), { name: 'Kite 7 Pro, 16 GB / 512 GB, used', url: `https://www.a-long-shop-name.co.zw/p/kite-7-pro-16-gb-512-gb-${i}` }))
    assert.ok(listHref(c, most)!.length < 4096, String(listHref(c, most)!.length))
  })
})

describe('asking without choosing (ZP-982)', () => {
  it('tells the seller plainly what has not been chosen, with a "from" price and no total', () => {
    const p = { sizes: ['S', 'M'], colours: ['Black', 'Blue'], priceUsd: 20, priceDiffs: [['S', 'Black', 5], ['S', 'Blue', 5], ['M', 'Black', 10], ['M', 'Blue', 10]] } satisfies Partial<ListProduct>
    const text = listMessage('Moyo Style', [full(line('shirt', { quantity: 2 }), p)])
    assert.match(text, /Size: not chosen yet, Colour: not chosen yet, Quantity: 2, from \$25 each/)
    assert.doesNotMatch(text, /Total/)
    const half = listMessage('Moyo Style', [full(line('shirt', { size: 'M' }), p)])
    assert.match(half, /Size: M, Colour: not chosen yet, \$30/)
  })
  it('says nothing of the kind for a product with no sizes, one colour, or none left', () => {
    assert.doesNotMatch(listMessage('S', [full(line('a'), { colours: ['Black'] })]), /not chosen/)
    assert.doesNotMatch(listMessage('S', [full(line('a'), { sizes: ['S', 'M'], availability: 'SOLD_OUT' })]), /not chosen/)
  })
})

describe('a product that left the website while it was on a list (ZP-1673)', () => {
  it('the list remembers what it was called, so the customer is told which one went', () => {
    const kept = readList(JSON.stringify([{ slug: 'kite-7-12-256', name: 'Kite 7 phone, 12 GB / 256 GB', quantity: 1 }, { slug: 'old', quantity: 1 }, { slug: 'odd', name: 'x'.repeat(200) }]))
    assert.deepEqual(kept.map((l) => l.name), ['Kite 7 phone, 12 GB / 256 GB', undefined, undefined])
    assert.equal(goneWords(['Kite 7 phone, 12 GB / 256 GB']), 'Kite 7 phone, 12 GB / 256 GB is not on this website any more, so we took it off your list.')
    assert.equal(goneWords(['Kite 7 phone', undefined]), 'Kite 7 phone and one other product are not on this website any more, so we took them off your list.')
    assert.equal(goneWords([undefined]), 'One product is not on this website any more, so we took it off your list.')
    // The name is only for this notice: two lines of the same choice are still one, and the message reads names from the website.
    assert.equal(addLine(kept, { slug: 'old', colour: null, size: null, name: 'Old' }), kept)
    assert.doesNotMatch(listMessage('S', [full({ ...line('a'), name: 'Kept name' }, { name: 'Name on the website' })]), /Kept name/)
  })
})
