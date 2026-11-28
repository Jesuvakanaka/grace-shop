// ZP-1129: the selling profile from prompt 1B. Pure reply checks, then the database flow with a fake model:
// confirmed facts only, hypotheses labelled, review flag on fact changes, owner edits kept, gaps link to the product.
// Only touches rows it creates: products ZP1129P-*.
import { describe, test, before, after } from 'node:test'
import assert from 'node:assert'
import prisma from '../src/lib/db'
import type { AiCall } from '../src/lib/marketing/ai/call'
import { buildProfileInput, changedFields, checkProfileOutput, toPlainProfile, type ProfileCtx, type ProfileOutput } from '../src/lib/marketing/profile-1b'
import { confirmProfile, generateProfile, getProfile, listProfileVersions, loadProfileInput, saveProfile } from '../src/lib/marketing/selling-profile'
import { saveOwnerFact, setDeferred } from '../src/lib/products/capture'
import { WebsiteError } from '../src/lib/website/http'

const ctx: ProfileCtx = { productId: 5, factIds: new Set(['fact_1', 'fact_2', 'pf_colours']), policyIds: new Set(['policy_delivery']), evidenceIds: new Set(['enq_9']), otherIds: new Set(['market']) }
const good = (o: Partial<ProfileOutput> = {}): ProfileOutput => ({
  productId: 'product_5',
  buyers: [{ who: 'Someone who needs a dress for a church service', moment: 'Sunday is coming', whyRelevant: 'It is a knee-length dress with straps over a top.', evidenceStatus: 'hypothesis', sourceRefs: ['market'] }],
  reasons: [{ reason: 'Keep small essentials in the dress’s pockets.', factIds: ['fact_1'] }],
  doubts: [{ doubt: 'Will it fit me?', answer: null, sourceRefs: [], needsOwnerAnswer: true }, { doubt: 'Do you deliver?', answer: 'Delivery in Harare in two days.', sourceRefs: ['policy_delivery'], needsOwnerAnswer: false }],
  occasions: [{ occasion: 'Church', whyRelevant: 'Knee length with a top underneath.', condition: 'where knee length is acceptable', evidenceStatus: 'hypothesis', sourceRefs: [] }],
  positioning: { angle: 'A practical dress with real pockets for busy Sundays', evidenceStatus: 'hypothesis', factIds: ['fact_1'] },
  questionsForOwner: [{ field: 'fabric', question: 'What is the fabric?', whyItMatters: 'Comfort cannot be described without it.' }],
  limitations: ['Fabric, stretch and lining are unknown.'],
  ...o,
})
const check = (o: unknown) => checkProfileOutput(JSON.stringify(o), ctx)

describe('AC09 and AC11: prompt 1B reply checks', () => {
  test('a supported reply passes and keeps its hypothesis labels', () => {
    const r = check(good())
    assert.ok(r.ok)
    assert.strictEqual(r.ok && r.value.buyers[0].evidenceStatus, 'hypothesis')
  })
  test('every reason cites a confirmed fact; a policy or an invented id is not a product fact', () => {
    assert.strictEqual(check(good({ reasons: [{ reason: 'Soft all day', factIds: [] }] })).ok, false)
    assert.strictEqual(check(good({ reasons: [{ reason: 'Fast delivery', factIds: ['policy_delivery'] }] })).ok, false)
    assert.strictEqual(check(good({ reasons: [{ reason: 'Breathable cotton', factIds: ['fact_77'] }] })).ok, false)
    assert.strictEqual(check(good({ positioning: { angle: 'x', evidenceStatus: 'hypothesis', factIds: [] } })).ok, false)
  })
  test('"observed" needs supplied customer evidence; positioning is always a hypothesis', () => {
    const b = good().buyers[0]
    assert.strictEqual(check(good({ buyers: [{ ...b, evidenceStatus: 'observed_in_supplied_customer_evidence', sourceRefs: ['market'] }] })).ok, false)
    assert.strictEqual(check(good({ buyers: [{ ...b, evidenceStatus: 'observed_in_supplied_customer_evidence', sourceRefs: ['enq_9'] }] })).ok, true)
    assert.strictEqual(check({ ...good(), positioning: { angle: 'x', evidenceStatus: 'proven', factIds: ['fact_1'] } }).ok, false)
    assert.strictEqual(check(good({ positioning: null })).ok, true)
  })
  test('doubts: no ASK THE OWNER text, a missing answer needs the owner, an answer cites its source', () => {
    assert.strictEqual(check(good({ doubts: [{ doubt: 'Fit?', answer: 'ASK THE OWNER', sourceRefs: ['fact_1'], needsOwnerAnswer: false }] })).ok, false)
    assert.strictEqual(check(good({ doubts: [{ doubt: 'Fit?', answer: null, sourceRefs: [], needsOwnerAnswer: false }] })).ok, false)
    assert.strictEqual(check(good({ doubts: [{ doubt: 'Fit?', answer: 'It fits everyone.', sourceRefs: [], needsOwnerAnswer: false }] })).ok, false)
  })
  test('limits, prices, stock and extra fields', () => {
    const b = good().buyers[0]
    assert.strictEqual(check(good({ buyers: [b, b, b, b] })).ok, false)
    assert.strictEqual(check(good({ reasons: [{ reason: 'Only $25 this week', factIds: ['fact_1'] }] })).ok, false)
    assert.strictEqual(check(good({ limitations: ['Only 3 left'] })).ok, false)
    assert.strictEqual(check({ ...good(), publish: true }).ok, false)
    assert.strictEqual(checkProfileOutput('not json', ctx).ok, false)
    assert.strictEqual(check(good({ productId: 'product_6' })).ok, false)
  })
  test('the writers’ plain profile takes reason facts from confirmed values only', () => {
    const plain = toPlainProfile(good(), [{ id: 'fact_1', field: 'pockets', value: 'Two functional front pockets', source: 'seller answer, reviewed' }])
    assert.deepStrictEqual(plain.reasons, [{ reason: 'Keep small essentials in the dress’s pockets.', fact: 'Two functional front pockets' }])
    assert.deepStrictEqual(plain.doubts[0], { doubt: 'Will it fit me?', answer: null })
  })
  test('AC14: changed fields are named', () => {
    assert.deepStrictEqual(changedFields({ straps: 'Fixed', pockets: '2' }, { straps: 'Adjustable', pockets: '2', fabric: 'Denim' }), ['fabric', 'straps'])
    assert.deepStrictEqual(changedFields(null, { a: '1' }), [])
  })
  test('the input contract has exactly the fields prompt 1B names', () => {
    const input = buildProfileInput({ productId: 5, shop: { description: null, market: null, language: null, voice: null }, facts: [], observations: [], unknowns: [], policies: [], customerEvidence: [], marketContext: [], ownerPositioning: [], previousProfile: null })
    assert.deepStrictEqual(Object.keys(input), ['productId', 'shopContext', 'confirmedProductFacts', 'unconfirmedObservations', 'knownUnknowns', 'shopPolicies', 'customerEvidence', 'marketContext', 'ownerPositioning', 'previousProfile'])
  })
})

const OWNER = 'zp1129p-owner'
const tag = Date.now().toString(36)
let pid = 0
let aiListed = 0
/** A fake 1B model that cites the first confirmed fact, and records what it was given. */
function fake(calls: Record<string, unknown>[] = [], mutate?: (o: ProfileOutput, input: Record<string, unknown>) => ProfileOutput) {
  return async (c: AiCall) => {
    const input = JSON.parse(c.prompt)
    calls.push(input)
    const fact = (input.confirmedProductFacts as { factId: string }[])[0]?.factId
    let o: ProfileOutput = { ...good(), productId: input.productId, buyers: good().buyers.map((b) => ({ ...b, sourceRefs: [] })), reasons: fact ? [{ reason: 'Keep small essentials in the pockets.', factIds: [fact] }] : [], positioning: fact ? { angle: 'Real pockets for busy days', evidenceStatus: 'hypothesis', factIds: [fact] } : null, doubts: [good().doubts[0]] }
    if (mutate) o = mutate(o, input)
    return { text: JSON.stringify(o), costCents: 2, writer: 'claude' as const }
  }
}

before(async () => {
  pid = (await prisma.product.create({ data: { itemNumber: `ZP1129P-1-${tag}`, productName: 'ZP1129P pinafore', colours: 'Dark blue' } })).id
  const listed = await prisma.product.create({ data: { itemNumber: `ZP1129P-2-${tag}`, productName: 'ZP1129P AI listed', fabric: 'Soft breathable cotton', publicDescription: 'A dreamy dress that flows beautifully.' } })
  aiListed = listed.id
  await prisma.captureDraft.create({ data: { imageMode: 'AI', status: 'APPROVED', productId: listed.id, createdBy: OWNER } })
})
after(async () => {
  await prisma.captureDraft.deleteMany({ where: { createdBy: OWNER } })
  await prisma.marketingSellingProfileVersion.deleteMany({ where: { productId: { in: [pid, aiListed] } } })
  await prisma.product.deleteMany({ where: { itemNumber: { startsWith: 'ZP1129P-' } } })
  await prisma.marketingAuditLog.deleteMany({ where: { actor: OWNER } })
  await prisma.$disconnect()
})

describe('ZP-1129 selling profile against the database', () => {
  test('AC05 and AC08: 1B gets confirmed facts; AI-written listing text is only an unconfirmed observation', async () => {
    const own = await loadProfileInput(prisma, pid)
    assert.deepStrictEqual(own.facts.map((f) => [f.id, f.value]), [['pf_colours', 'Dark blue']])
    const listed = await loadProfileInput(prisma, aiListed)
    assert.deepStrictEqual(listed.facts, [])
    assert.deepStrictEqual(listed.observations.map((o) => o.field).sort(), ['description', 'fabric'])
  })

  test('AC09: the reply is saved with its labels; writers get the plain profile; the run is logged with the prompt version', async () => {
    await saveOwnerFact(prisma, pid, { field: 'pockets', value: 'Two functional front pockets' }, OWNER)
    const calls: Record<string, unknown>[] = []
    const p = await generateProfile(prisma, pid, OWNER, { ask: fake(calls) })
    const facts = (calls[0].confirmedProductFacts as { factId: string; field: string }[]).map((f) => f.field)
    assert.deepStrictEqual(facts.sort(), ['colours', 'pockets'])
    assert.strictEqual(p.details?.buyers[0].evidenceStatus, 'hypothesis')
    assert.strictEqual(p.details?.positioning?.evidenceStatus, 'hypothesis')
    assert.match(p.reasons[0].fact, /Two functional front pockets|Dark blue/)
    assert.strictEqual(p.promptVersion, 'zp1129-1b-v2')
    assert.deepStrictEqual(p.review, { needed: false, changedFields: [] })
    const run = await prisma.productCaptureRun.findFirstOrThrow({ where: { productId: pid, prompt: '1B' }, orderBy: { id: 'desc' } })
    assert.deepStrictEqual([run.valid, run.promptVersion], [true, 'zp1129-1b-v2'])
  })

  test('AC10: questions for the owner and unknowns link to that field on Edit Product', async () => {
    const p = (await getProfile(prisma, pid))!
    assert.deepStrictEqual(p.gaps.map((g) => g.href), [`/products?edit=${pid}&field=fabric`])
  })

  test('AC07 and AC10: a photo the owner deferred is not asked for again in the profile’s gaps', async () => {
    await setDeferred(prisma, pid, { field: 'evidence.photo' }, OWNER)
    await generateProfile(prisma, pid, OWNER, { ask: fake([], (o) => ({ ...o, questionsForOwner: [...o.questionsForOwner, { field: 'evidence.photo', question: 'Can you add photos of the actual dress?', whyItMatters: 'x' }] })) })
    const p = (await getProfile(prisma, pid))!
    assert.deepStrictEqual(p.gaps.map((g) => g.field), ['fabric'])
  })

  test('AC14 and AC04: a fact change flags the profile for review without changing it; owner edits are kept as versions', async () => {
    const edited = await saveProfile(prisma, pid, { buyers: [{ who: 'A mother of two', moment: 'school run' }], reasons: [{ reason: 'Pockets for keys', fact: 'Two functional front pockets' }], doubts: [], occasions: ['Everyday'] }, OWNER)
    assert.strictEqual(edited.review.needed, false)
    await saveOwnerFact(prisma, pid, { field: 'pockets', value: 'One functional pocket, one decorative', replace: true }, OWNER)
    const flagged = (await getProfile(prisma, pid))!
    assert.deepStrictEqual(flagged.review, { needed: true, changedFields: ['pockets'] })
    assert.deepStrictEqual(flagged.buyers, [{ who: 'A mother of two', moment: 'school run' }], 'the owner’s edit is untouched')
    const confirmed = await confirmProfile(prisma, pid, OWNER)
    assert.strictEqual(confirmed.review.needed, false)
    // Writing again keeps the owner's edit in the history, and the model is given the previous AI profile.
    const calls: Record<string, unknown>[] = []
    await generateProfile(prisma, pid, OWNER, { ask: fake(calls) })
    assert.ok(calls[0].previousProfile, 'the previous profile is supplied')
    const kinds = (await listProfileVersions(prisma, pid)).map((v) => v.kind)
    assert.deepStrictEqual(kinds, ['AI', 'OWNER_CONFIRM', 'OWNER_EDIT', 'AI', 'AI'])
  })

  test('AC11: an invalid or failed 1B reply changes nothing', async () => {
    const before = await prisma.marketingSellingProfile.findUniqueOrThrow({ where: { productId: pid } })
    for (const ask of [
      fake([], (o) => ({ ...o, reasons: [{ reason: 'Breathable', factIds: ['fact_999999'] }] })),
      async () => ({ text: '{"productId":', costCents: 1, writer: 'claude' as const }),
      async () => { throw new Error('overloaded') },
    ]) {
      await assert.rejects(() => generateProfile(prisma, pid, OWNER, { ask }), (e: unknown) => e instanceof WebsiteError && e.status === 502)
    }
    const after = await prisma.marketingSellingProfile.findUniqueOrThrow({ where: { productId: pid } })
    assert.deepStrictEqual({ ...after, aiCostCents: 0 }, { ...before, aiCostCents: 0 })
  })
})
