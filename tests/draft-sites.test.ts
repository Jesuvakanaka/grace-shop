// ZP-1331/ZP-981, review of 31 Dec 14:42: a draft that comes back after a reload never brings back a tick for a website
// that changed meanwhile. Pure.
import assert from 'node:assert'
import { describe, it } from 'node:test'
import { sitesOnRestore } from '@/lib/websites/draft-sites'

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
