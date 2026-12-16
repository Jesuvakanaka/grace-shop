// ZP-1159: the feed's paging and keyboard rules, split out of FlipFeed (src/lib/storefront/feed-paging.ts).
import { describe, test } from 'node:test'
import assert from 'node:assert'
import { feedKeyTarget, mergeFeedItems } from '../src/lib/storefront/feed-paging'
import type { FeedItem } from '../src/lib/storefront/feed'

const look = (slug: string) => ({ slug }) as FeedItem

describe('mergeFeedItems', () => {
  test('a new tab replaces the looks', () => {
    assert.deepStrictEqual(mergeFeedItems([look('a'), look('b')], [look('c')], 'replace').map((p) => p.slug), ['c'])
  })
  test('more of the same tab is appended, and a look already shown is not shown twice', () => {
    assert.deepStrictEqual(mergeFeedItems([look('a'), look('b')], [look('b'), look('c')], 'append').map((p) => p.slug), ['a', 'b', 'c'])
  })
})

describe('feedKeyTarget', () => {
  const at = (active: number, extra: Partial<{ shiftKey: boolean; onFeed: boolean }> = {}) => ({ shiftKey: false, onFeed: true, active, slideCount: 4, ...extra })
  test('down and up move one look, and stop at the ends', () => {
    assert.strictEqual(feedKeyTarget('ArrowDown', at(1)), 2)
    assert.strictEqual(feedKeyTarget('PageDown', at(3)), 3)
    assert.strictEqual(feedKeyTarget('ArrowUp', at(1)), 0)
    assert.strictEqual(feedKeyTarget('PageUp', at(0)), 0)
  })
  test('Home and End go to the first look and the end slide', () => {
    assert.strictEqual(feedKeyTarget('Home', at(2)), 0)
    assert.strictEqual(feedKeyTarget('End', at(0)), 3)
  })
  test('Space moves on the feed (Shift+Space back) but presses a button inside it', () => {
    assert.strictEqual(feedKeyTarget(' ', at(1)), 2)
    assert.strictEqual(feedKeyTarget(' ', at(1, { shiftKey: true })), 0)
    assert.strictEqual(feedKeyTarget(' ', at(1, { onFeed: false })), null)
  })
  test('other keys are left to the browser', () => {
    assert.strictEqual(feedKeyTarget('Enter', at(1)), null)
    assert.strictEqual(feedKeyTarget('a', at(1)), null)
  })
})
