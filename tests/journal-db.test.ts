import assert from 'node:assert/strict'
import { test } from 'node:test'
import { randomUUID } from 'node:crypto'
import db from '../src/lib/db'
import { openPeriod, lockPeriod, postBatch } from '../src/lib/accounting/journal'
import { propose } from '../src/lib/accounting/postings'

test('journal on an isolated synthetic shop', async t => {
  const previous = process.env.GRACE_SHOP_KEY
  const shopKey = 'j-' + randomUUID()
  process.env.GRACE_SHOP_KEY = shopKey
  t.after(() => {
    if (previous === undefined) delete process.env.GRACE_SHOP_KEY
    else process.env.GRACE_SHOP_KEY = previous
  })
  const owner = { shop: shopKey, userId: 12, username: 'synthetic', role: 'OWNER' as const }
  const staff = { ...owner, userId: 13, role: 'STAFF' as const }
  const day = '2026-02-28'
  const proposal = propose({ kind: 'capital', cents: 500, to: 'bank' })
  const post = { sourceEvent: 'capital:1', day, proposal }
  const bad = { ...post, sourceEvent: 'bad', proposal: { ...proposal,
    lines: [proposal.lines[0], { ...proposal.lines[1], cents: 499 }] } }
  await openPeriod(owner, day)
  await t.test('one cent difference rolls back the whole batch', async () => {
    await assert.rejects(postBatch(owner, [post, bad]), /Unbalanced/)
    assert.equal(await db.journalEntry.count(), 0)
    assert.equal(await db.journalLine.count(), 0)
  })
  const [first, second] = await Promise.all([1, 2].map(() => postBatch(owner, [post, { ...post, sourceEvent: 'capital:2' }])))
  await t.test('balanced concurrent replay and conflicting retry', async () => {
    assert.deepEqual(first, second)
    assert.equal(await db.journalEntry.count(), 2)
    assert.equal(await db.journalLine.count(), 4)
    await assert.rejects(postBatch(owner, [{ ...post, proposal: propose({ kind: 'capital', cents: 501, to: 'bank' }) }]), /Conflicting/)
  })
  await t.test('database rejects invalid lines and incomplete or unbalanced headers', async () => {
    for (const credit of [0, 499, 500]) {
      await assert.rejects(db.$transaction(async tx => {
        const entry = await tx.journalEntry.create({ data: {
          shopKey, businessDay: new Date(day), month: new Date('2026-02-01'), sourceEvent: 'invalid',
          actorId: 12, currency: 'USD', flow: 'financing', lineCount: 2,
        } })
        const base = { shopKey, entryId: entry.id, lineCount: 2 }
        await tx.journalLine.create({ data: { ...base, position: 1, code: 'bank', cents: 500, side: 'debit' } })
        if (credit) await tx.journalLine.create({ data: { ...base, position: 2, code: credit === 500 ? 'missing' : 'capital', cents: credit, side: 'credit' } })
      }), credit === 500 ? /foreign key/i : /unbalanced/i)
    }
    assert.equal(await db.journalLine.count(), 4)
  })
  await t.test('owner lock blocks new postings, permits identical replay, preserves history', async () => {
    await assert.rejects(lockPeriod(staff, day), /denied/)
    await lockPeriod(owner, day)
    await assert.rejects(postBatch(owner, [{ ...post, sourceEvent: 'late' }]), /locked accounting period/)
    assert.deepEqual(await postBatch(owner, [post]), [first[0]])
    await assert.rejects(db.journalLine.deleteMany({ where: { entryId: first[0] } }), /Immutable/)
    await assert.rejects(db.journalEntry.update({ where: { id: first[0] }, data: { actorId: 42 } }), /Immutable/)
  })
  await t.test('owner reverses once in next open period', async () => {
    const reversal = { sourceEvent: 'correction:1', day: '2026-03-01', reversalOf: first[0] }
    await openPeriod(owner, reversal.day)
    await assert.rejects(postBatch(staff, [reversal]), /denied/)
    await assert.rejects(postBatch({ ...owner, shop: 'other' }, [reversal]), /denied/)
    const [id] = await postBatch(owner, [reversal])
    assert.deepEqual(await postBatch(owner, [reversal]), [id])
    const lines = await db.journalLine.findMany({ where: { entryId: id }, orderBy: { position: 'asc' } })
    assert.deepEqual(lines.map(l => [l.code, l.side, Number(l.cents)]), [['bank', 'credit', 500], ['capital', 'debit', 500]])
    await assert.rejects(postBatch(owner, [{ ...reversal, sourceEvent: 'correction:2' }]), /unique/i)
  })
})
