// ZP-1331/ZP-981, review of 31 Dec 14:42: a draft that comes back after a reload never brings back a tick for a website
// that changed meanwhile. Pure.
import assert from 'node:assert'
import { describe, it } from 'node:test'
import { seenToKeep, sitesOnRestore } from '@/lib/websites/draft-sites'

describe('the websites of a draft that comes back', () => {
  const was = { a1: 'one', a2: 'two' }
  it('the reviewer\u2019s case: A1 ticked, A1 withdrawn elsewhere, the tab reloaded: the tick does not come back', () => {
    const r = sitesOnRestore({ websiteIds: ['a1', 'a2'], offersWas: was }, { websiteIds: ['a2'], offersWas: { a1: 'withdrawn', a2: 'two' } })
    assert.deepEqual(r, { websiteIds: ['a2'], moved: ['a1'] })
  })
  it('a waiting price or another photo on a website: that website is named, and its tick is as it is now', () => {
    const r = sitesOnRestore({ websiteIds: ['a2'], offersWas: was }, { websiteIds: ['a1', 'a2'], offersWas: { a1: 'waiting-65', a2: 'two' } })
    assert.deepEqual(r, { websiteIds: ['a2', 'a1'], moved: ['a1'] })
  })
  it('nothing changed: the draft\u2019s own ticks come back, also one made on purpose', () => {
    assert.deepEqual(sitesOnRestore({ websiteIds: ['a1'], offersWas: was }, { websiteIds: ['a1', 'a2'], offersWas: was }), { websiteIds: ['a1'], moved: [] })
    assert.deepEqual(sitesOnRestore({ websiteIds: ['a1', 'a2'], offersWas: was }, { websiteIds: [], offersWas: was }), { websiteIds: ['a1', 'a2'], moved: [] })
  })
  it('a draft that does not say what it saw: every website is as it is now', () => {
    assert.deepEqual(sitesOnRestore({ websiteIds: ['a1', 'a2'] }, { websiteIds: ['a2'], offersWas: was }), { websiteIds: ['a2'], moved: ['a1', 'a2'] })
  })
  it('a website that shows the whole catalogue has no offer of its own: the draft\u2019s tick stays', () => {
    assert.deepEqual(sitesOnRestore({ websiteIds: ['main', 'a1'], offersWas: { a1: 'one' } }, { websiteIds: ['main'], offersWas: { a1: 'gone' } }), { websiteIds: ['main'], moved: ['a1'] })
  })
})

// Review of 1 Jan 2027: reload, do not say "I have looked", type, reload again. The question must come back.
describe('what a draft writes down as seen, when it is kept again', () => {
  const first = { a1: 'one', a2: 'two' }, now = { a1: 'waiting-65', a2: 'two' }
  const reloadTwice = (looked: boolean) => {
    const one = sitesOnRestore({ websiteIds: ['a1', 'a2'], offersWas: first }, { websiteIds: ['a1', 'a2'], offersWas: now })
    const keptAgain = { websiteIds: one.websiteIds, offersWas: seenToKeep(first, now, one.moved.length > 0, looked) }
    return sitesOnRestore(keptAgain, { websiteIds: ['a1', 'a2'], offersWas: now })
  }
  it('not looked, typed, reloaded again: the website is still named as changed', () => assert.deepEqual(reloadTwice(false).moved, ['a1']))
  it('looked, typed, reloaded again: not asked a second time about the same state', () => assert.deepEqual(reloadTwice(true).moved, []))
  it('a draft that never said what it saw stays that way until the owner looked', () => {
    assert.equal(seenToKeep(undefined, now, true, false), undefined)
    assert.deepEqual(sitesOnRestore({ websiteIds: ['a1'], offersWas: seenToKeep(undefined, now, true, false) }, { websiteIds: [], offersWas: now }).moved, ['a1', 'a2'])
  })
  it('nothing moved: today\u2019s state is the seen one', () => assert.equal(seenToKeep(first, first, false, false), first))
  it('it changes once more after the owner looked: asked again', () => {
    const later = { a1: 'waiting-70', a2: 'two' }
    assert.deepEqual(sitesOnRestore({ websiteIds: ['a1'], offersWas: seenToKeep(first, now, true, true) }, { websiteIds: ['a1'], offersWas: later }).moved, ['a1'])
  })
  it('ticked, typed, tick taken back, reloaded: asked again, about the revision seen at first', () => {
    const one = sitesOnRestore({ websiteIds: ['a1', 'a2'], offersWas: first }, { websiteIds: ['a1', 'a2'], offersWas: now })
    const whileTicked = seenToKeep(first, now, one.moved.length > 0, true), afterTakingBack = seenToKeep(first, now, one.moved.length > 0, false)
    assert.deepEqual(whileTicked, now); assert.deepEqual(afterTakingBack, first)
    assert.deepEqual(sitesOnRestore({ websiteIds: one.websiteIds, offersWas: afterTakingBack }, { websiteIds: ['a1', 'a2'], offersWas: now }).moved, ['a1'])
  })
})
