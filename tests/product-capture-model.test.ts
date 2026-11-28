// ZP-1129: prompts 1A and 1B are kept word for word; the 1A input contract, strict reply check, repeat guard and
// answer rules. Pure: no database, no AI.
import { describe, test } from 'node:test'
import assert from 'node:assert'
import { createHash } from 'node:crypto'
import { CAPTURE_PROMPT_VERSION, CAPTURE_SYSTEM_PROMPT } from '../src/lib/ai/prompts/product-capture-1a'
import { PROFILE_PROMPT_VERSION, PROFILE_PROMPT_VERSION_V1, PROFILE_SYSTEM_PROMPT, PROFILE_SYSTEM_PROMPT_V1, PROFILE_V2_RULE } from '../src/lib/ai/prompts/selling-profile-1b'
import {
  CAPTURE_SCHEMA, DONT_KNOW, OTHER, answerProblem, buildCaptureInput, checkCaptureOutput, dropDeferredEvidence, dropRepeats, fieldKey,
  normaliseOptions, outputContext, type CaptureOutput, type CaptureState,
} from '../src/lib/products/capture-model'

const sha = (s: string) => createHash('sha256').update(s).digest('hex')

describe('AC13: exact prompt versions', () => {
  test('1A and 1B are pinned: any change to the wording fails this test', () => {
    assert.strictEqual(CAPTURE_PROMPT_VERSION, 'zp1129-1a-v1')
    assert.strictEqual(sha(CAPTURE_SYSTEM_PROMPT), 'dc4da237e3634d13395c82a3cc0f5f1817a52456792aea50091cd53dfe22f750')
    // 1B v1 is the ticket's text; v2 is v1 plus the one line the owner agreed on 28 Nov 2026, and nothing else.
    assert.strictEqual(PROFILE_PROMPT_VERSION_V1, 'zp1129-1b-v1')
    assert.strictEqual(sha(PROFILE_SYSTEM_PROMPT_V1), 'fffcf96e0597cea4bcc1559b0fec0a17ff39985fc13e105bd1553d4ee913b3a2')
    assert.strictEqual(PROFILE_PROMPT_VERSION, 'zp1129-1b-v2')
    assert.strictEqual(PROFILE_V2_RULE, 'Do not ask for anything listed as deferred.')
    assert.strictEqual(PROFILE_SYSTEM_PROMPT, `${PROFILE_SYSTEM_PROMPT_V1}\n${PROFILE_V2_RULE}`)
    assert.strictEqual(sha(PROFILE_SYSTEM_PROMPT), '34a9ea8dfb173c6552ae58563b542be7f5950db9ad38549e9a37a616aff2d976')
  })
  test('start, end and typographic characters are exactly as in the ticket', () => {
    assert.ok(CAPTURE_SYSTEM_PROMPT.startsWith('You are VYRA’s Product Capture Assistant.\n\nPURPOSE\n'))
    assert.ok(CAPTURE_SYSTEM_PROMPT.endsWith('Use null where the format permits it.\nNever invent source IDs.'))
    assert.ok(CAPTURE_SYSTEM_PROMPT.includes('Always support “Other — please describe” and “I don’t know yet”.'))
    assert.ok(PROFILE_SYSTEM_PROMPT_V1.startsWith('You are VYRA’s Selling Profile Assistant.\n\nPURPOSE\n'))
    assert.ok(PROFILE_SYSTEM_PROMPT_V1.endsWith('Avoid repeating unanswered doubts in questionsForOwner unless a separate clarification is needed.'))
    for (const p of [CAPTURE_SYSTEM_PROMPT, PROFILE_SYSTEM_PROMPT]) assert.doesNotMatch(p, /\$\{|\r|\t/)
  })
  test('the strict schema has exactly the 11 top-level fields of the prompt', () => {
    assert.deepStrictEqual(Object.keys((CAPTURE_SCHEMA as { properties: object }).properties), ['productId', 'visibleSummary', 'observations', 'confirmedFacts', 'proposedUpdates', 'questions', 'evidenceRequests', 'measurementInstructions', 'remainingUnknowns', 'conflicts', 'nextStep'])
    assert.strictEqual((CAPTURE_SCHEMA as { additionalProperties: boolean }).additionalProperties, false)
  })
})

export const pinafore = (over: Partial<CaptureState> = {}): CaptureState => ({
  productId: 7,
  shop: { description: null, market: null, language: null },
  product: { productName: 'Denim pinafore', publicName: null, publicDescription: null, category: null, colours: null, sizes: null, fabric: null, care: null, fitNote: null, listingType: 'IN_STOCK' },
  images: [{ id: 11, source: 'UNKNOWN', view: null, alt: null }],
  facts: [],
  questions: [],
  answers: [],
  deferredFields: [],
  unknownFields: [],
  sizeCharts: [],
  policies: { delivery: null, returns: null, ordering: null },
  stage: 'questions',
  ...over,
})

export const reply = (over: Partial<CaptureOutput> = {}): CaptureOutput => ({
  productId: 'product_7',
  visibleSummary: 'A denim pinafore dress on a model.',
  observations: [{ field: 'pockets', suggestedValue: 'two front patch pockets', imageIds: ['img_11'], status: 'unconfirmed' }],
  confirmedFacts: [],
  proposedUpdates: [],
  questions: [
    { field: 'image_source.img_11', question: 'Is this photo of the actual dress, or an AI-generated image?', answerType: 'single_select', options: [{ value: 'original', label: 'Actual dress', exclusive: false }, { value: 'generated', label: 'AI-generated', exclusive: false }], whyItMatters: 'A generated image cannot confirm construction.' },
  ],
  evidenceRequests: [],
  measurementInstructions: [],
  remainingUnknowns: [{ field: 'fabric', status: 'unknown', claimToAvoid: '100% cotton' }],
  conflicts: [],
  nextStep: 'answer_questions',
  ...over,
})

describe('1A input contract', () => {
  test('missing information is null or empty, never a made-up default; ids are stable references', () => {
    const input = buildCaptureInput(pinafore({ answers: [{ id: 3, questionId: 2, field: 'pockets', values: [DONT_KNOW], otherText: null, dontKnow: true }], questions: [{ id: 2, field: 'pockets', question: 'Are the pockets functional?', answerType: 'single_select', options: [], status: 'ANSWERED' }] }))
    assert.deepStrictEqual(Object.keys(input), ['productId', 'shopContext', 'images', 'productFacts', 'sellerAnswers', 'previousQuestions', 'deferredFields', 'unknownFields', 'availableSizeCharts', 'shopPolicies', 'captureStage'])
    assert.deepStrictEqual(input.shopContext, { description: null, market: null, language: null })
    assert.deepStrictEqual(input.images, [{ imageId: 'img_11', source: 'unknown', view: null, altText: null }])
    assert.deepStrictEqual(input.shopPolicies, [])
    assert.deepStrictEqual(input.sellerAnswers, [{ answerId: 'ans_3', questionId: 'q_2', field: 'pockets', answer: 'I don’t know yet' }])
    assert.deepStrictEqual(input.productFacts.map((f) => [f.factId, f.field]), [['pf_productName', 'productName'], ['pf_listingType', 'listingType']], 'only fields with a value are listed, each with a citable id')
  })
})

describe('AC11: strict reply check', () => {
  const ctx = outputContext(pinafore({ answers: [{ id: 3, questionId: 2, field: 'straps', values: ['fixed'], otherText: null, dontKnow: false }], facts: [{ id: 5, field: 'straps', value: 'fixed', status: 'confirmed', source: 'seller_answer', sourceAnswerId: 3, replacesFactId: null }] }))
  const check = (o: unknown, c = ctx) => checkCaptureOutput(JSON.stringify(o), c)
  test('a well-formed reply passes; a product-form value can be cited by its pf_ id', () => {
    assert.strictEqual(check(reply()).ok, true)
    assert.strictEqual(check(reply({ confirmedFacts: [{ field: 'productName', value: 'Denim pinafore', sourceRefs: ['pf_productName'] }] })).ok, true)
    assert.strictEqual(check(reply({ confirmedFacts: [{ field: 'fabric', value: 'Silk', sourceRefs: ['pf_fabric'] }] })).ok, false, 'no fabric on the form, so no pf_fabric')
  })
  test('malformed JSON, a non-object, missing or extra fields are refused whole', () => {
    assert.deepStrictEqual(checkCaptureOutput('{"productId": "product_7",', ctx), { ok: false, errors: ['The reply is not valid JSON.'] })
    assert.strictEqual(check([]).ok, false)
    const { nextStep: _n, ...missing } = reply()
    void _n
    assert.strictEqual(check(missing).ok, false)
    assert.strictEqual(check({ ...reply(), saveNow: true }).ok, false)
  })
  test('invented ids are refused: image, answer, fact and productId', () => {
    for (const bad of [
      reply({ observations: [{ field: 'x', suggestedValue: 'y', imageIds: ['img_99'], status: 'unconfirmed' }] }),
      reply({ proposedUpdates: [{ field: 'straps', value: 'adjustable', sourceAnswerId: 'ans_404', replacesFactId: null }] }),
      reply({ proposedUpdates: [{ field: 'straps', value: 'adjustable', sourceAnswerId: 'ans_3', replacesFactId: 'fact_77' }] }),
      reply({ confirmedFacts: [{ field: 'straps', value: 'fixed', sourceRefs: ['seller said so'] }] }),
      reply({ conflicts: [{ field: 'straps', sourceRefs: [], explanation: 'x' }] }),
      reply({ productId: 'product_8' }),
    ]) assert.strictEqual(check(bad).ok, false, JSON.stringify(bad).slice(0, 120))
    assert.strictEqual(check(reply({ proposedUpdates: [{ field: 'straps', value: 'adjustable', sourceAnswerId: 'ans_3', replacesFactId: 'fact_5' }] })).ok, true)
  })
  test('enums, limits and shape rules', () => {
    const q = reply().questions[0]
    assert.strictEqual(check(reply({ questions: [q, q, q, q, q, q].map((x, i) => ({ ...x, question: `${x.question} ${i}` })) })).ok, false, 'six questions')
    assert.strictEqual(check(reply({ questions: [{ ...q, answerType: 'yes_no' as never }] })).ok, false)
    assert.strictEqual(check(reply({ questions: [{ ...q, answerType: 'text' }] })).ok, false, 'text with options')
    assert.strictEqual(check(reply({ questions: [{ ...q, options: [] }] })).ok, false, 'choice without options')
    assert.strictEqual(check(reply({ nextStep: 'publish' as never })).ok, false)
    assert.strictEqual(check(reply({ observations: [{ ...reply().observations[0], status: 'confirmed' as never }] })).ok, false)
    assert.strictEqual(check(reply({ evidenceRequests: [{ kind: 'interview' as never, request: 'x', reason: 'y' }] })).ok, false)
  })
  test('measurement instructions only in the measurements step', () => {
    const m = { measurement: 'Bust', unit: 'cm', method: 'flat_width' as const, instructions: 'Lay flat, measure armpit to armpit.' }
    assert.strictEqual(check(reply({ measurementInstructions: [m] })).ok, false)
    assert.strictEqual(check(reply({ measurementInstructions: [m] }), { ...ctx, stage: 'measurements' }).ok, true)
  })
})

describe('application guards after a valid reply', () => {
  test('exclusive choices are enforced and Other / I don’t know yet are always offered', () => {
    const opts = normaliseOptions({ field: 'pockets', question: 'Which pockets?', answerType: 'multi_select', whyItMatters: 'x', options: [{ value: 'front', label: 'Front', exclusive: false }, { value: 'none', label: 'None', exclusive: false }, { value: 'idk', label: 'I don’t know', exclusive: false }] })
    assert.deepStrictEqual(opts.map((o) => [o.value, o.exclusive]), [['front', false], ['none', true], [OTHER, false], [DONT_KNOW, true]])
    assert.deepStrictEqual(normaliseOptions({ field: 'x', question: 'x', answerType: 'text', whyItMatters: 'x', options: [] }), [])
  })
  test('AC03: confirmed, deferred and unknown fields are not asked again unless the reply shows a conflict', () => {
    const q = (field: string, question = `About ${field}?`) => ({ field, question, answerType: 'text' as const, options: [], whyItMatters: 'x' })
    const s = pinafore({
      facts: [{ id: 5, field: 'straps', value: 'fixed', status: 'confirmed', source: 'seller_answer', sourceAnswerId: 3, replacesFactId: null }],
      deferredFields: ['measurements'], unknownFields: ['fabric_composition'],
      questions: [{ id: 2, field: 'zip', question: 'Where is the zip?', answerType: 'text', options: [], status: 'ANSWERED' }],
      answers: [{ id: 3, questionId: 2, field: 'zip', values: [], otherText: 'side', dontKnow: false }],
    })
    const out = reply({ questions: [q('straps'), q('measurements'), q('Fabric composition'), q('zip_side', 'Where is the zip?'), q('lining')] })
    const r = dropRepeats(out, s)
    assert.deepStrictEqual(r.kept.map((x) => x.field), ['lining'])
    assert.deepStrictEqual(r.dropped.map((d) => d.why), ['already confirmed', 'deferred', 'answered I don’t know yet', 'already answered'])
    const withConflict = dropRepeats({ ...out, conflicts: [{ field: 'straps', sourceRefs: ['fact_5'], explanation: 'photo shows buckles' }] }, s)
    assert.ok(withConflict.kept.some((x) => x.field === 'straps'))
  })
  test('AC07: deferred evidence is not requested again', () => {
    const reqs = [{ kind: 'photo', request: 'Original front photo', reason: 'x' }, { kind: 'size_chart', request: 'Chart', reason: 'y' }, { kind: 'video', request: 'Clip', reason: 'z' }]
    assert.deepStrictEqual(dropDeferredEvidence(reqs, ['evidence.photo', 'measurements']).map((r) => r.kind), ['video'])
  })
  test('field names are one key however the model spells them', () => {
    assert.strictEqual(fieldKey('Fabric Composition'), 'fabric_composition')
    assert.strictEqual(fieldKey(' image_source.img_11 '), 'image_source.img_11')
  })
})

describe('answers', () => {
  const choice = { answerType: 'multi_select', options: normaliseOptions({ field: 'p', question: 'q', answerType: 'multi_select', whyItMatters: 'w', options: [{ value: 'front', label: 'Front', exclusive: false }, { value: 'back', label: 'Back', exclusive: false }, { value: 'none', label: 'None', exclusive: true }] }) }
  test('exclusive answers cannot be combined; Other needs words', () => {
    assert.strictEqual(answerProblem(choice, { values: ['front', 'back'], otherText: null }), null)
    assert.match(answerProblem(choice, { values: ['front', 'none'], otherText: null })!, /cannot be combined/)
    assert.match(answerProblem(choice, { values: ['front', DONT_KNOW], otherText: null })!, /cannot be combined/)
    assert.match(answerProblem(choice, { values: [OTHER], otherText: null })!, /Describe/)
    assert.strictEqual(answerProblem(choice, { values: [OTHER], otherText: 'one hidden inside' }), null)
    assert.match(answerProblem(choice, { values: ['sideways'], otherText: null })!, /not one of the choices/)
    assert.match(answerProblem({ ...choice, answerType: 'single_select' }, { values: ['front', 'back'], otherText: null })!, /Choose one/)
  })
  test('text answers, and I don’t know yet on a text question', () => {
    const t = { answerType: 'text', options: [] }
    assert.strictEqual(answerProblem(t, { values: [], otherText: 'Side zip' }), null)
    assert.strictEqual(answerProblem(t, { values: [DONT_KNOW], otherText: null }), null)
    assert.match(answerProblem(t, { values: [], otherText: null })!, /Type an answer/)
  })
})
