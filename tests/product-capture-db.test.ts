// ZP-1129: the capture conversation against DATABASE_URL with a fake AI and fake photo storage. No real AI call.
// Only touches rows it creates: products ZP1129-*, and the capture rows of those products.
import { describe, test, before, after } from 'node:test'
import assert from 'node:assert'
import prisma from '../src/lib/db'
import type { AiCall } from '../src/lib/marketing/ai/call'
import type { ImageStorage } from '../src/lib/storage/images'
import {
  answerQuestion, getCapture, reviewProposals, runCaptureRound, saveOwnerFact, saveSizeChart, setCaptureState, setDeferred, setImageSource,
} from '../src/lib/products/capture'
import { DONT_KNOW, type CaptureOutput } from '../src/lib/products/capture-model'
import { WebsiteError } from '../src/lib/website/http'

const OWNER = 'zp1129-owner'
const tag = Date.now().toString(36)
let pid = 0
let imgId = 0
const PHOTO = Buffer.from('fake-webp-bytes')
const storage = {
  kind: 'local',
  get: async (key: string) => (key.startsWith('products/zp1129') ? { stream: new Response(PHOTO).body!, size: PHOTO.length, contentType: 'image/webp' } : null),
  put: async () => {}, delete: async () => {},
} as unknown as ImageStorage

/** A fake model: records each call and answers with the given reply (or whatever the builder returns). */
function fakeAi(build: (input: Record<string, unknown>) => unknown, calls: AiCall[] = []) {
  return {
    calls,
    ask: async (c: AiCall) => {
      calls.push(c)
      const out = build(JSON.parse(c.prompt))
      return { text: typeof out === 'string' ? out : JSON.stringify(out), costCents: 2, writer: 'claude' as const }
    },
  }
}
const base = (o: Partial<CaptureOutput> = {}): CaptureOutput => ({
  productId: `product_${pid}`, visibleSummary: 'A denim pinafore.', observations: [], confirmedFacts: [], proposedUpdates: [], questions: [],
  evidenceRequests: [], measurementInstructions: [], remainingUnknowns: [], conflicts: [], nextStep: 'answer_questions', ...o,
})
const q = (field: string, question: string, opts: [string, string][] | null = null) => ({
  field, question, answerType: opts ? 'single_select' as const : 'text' as const,
  options: (opts ?? []).map(([value, label]) => ({ value, label, exclusive: false })), whyItMatters: 'It changes what the listing can say.',
})

before(async () => {
  const p = await prisma.product.create({ data: { itemNumber: `ZP1129-${tag}`, productName: 'ZP1129 denim pinafore', images: { create: [{ imageKey: `products/zp1129${tag}.webp`, isPrimary: true }] } }, include: { images: true } })
  pid = p.id
  imgId = p.images[0].id
})
after(async () => {
  await prisma.product.deleteMany({ where: { itemNumber: `ZP1129-${tag}` } })
  await prisma.marketingAuditLog.deleteMany({ where: { actor: OWNER } })
  await prisma.$disconnect()
})

describe('ZP-1129 capture conversation', () => {
  test('AC05 and AC01: the photo bytes and its unknown source go to the model; one round stores at most five questions with stable ids', async () => {
    const ai = fakeAi((input) => {
      assert.deepStrictEqual(input.images, [{ imageId: `img_${imgId}`, source: 'unknown', view: null, altText: null }])
      return base({
        observations: [{ field: 'pockets', suggestedValue: 'two patch pockets', imageIds: [`img_${imgId}`], status: 'unconfirmed' }],
        questions: [
          q(`image_source.img_${imgId}`, 'Is this a photo of the actual dress or an AI-generated image?', [['original', 'Actual dress'], ['generated', 'AI-generated']]),
          q('purchase_contents', 'Does the buyer get the dress only?', [['dress_only', 'Dress only'], ['with_top', 'Dress and top']]),
          q('fastening', 'How does it fasten?'),
          q('straps', 'Can the straps be adjusted?', [['fixed', 'Fixed'], ['adjustable', 'Adjustable']]),
          q('pockets', 'Do the pockets open?', [['yes', 'Yes, both'], ['decorative', 'No, decorative']]),
        ],
      })
    })
    const c = await runCaptureRound(prisma, pid, OWNER, { ask: ai.ask, storage })
    assert.strictEqual(ai.calls[0].images?.length, 1)
    assert.deepStrictEqual(ai.calls[0].images?.[0], PHOTO)
    assert.strictEqual(c.round, 1)
    assert.strictEqual(c.openQuestions.length, 5)
    assert.ok(c.openQuestions.every((x) => x.id > 0))
    assert.deepStrictEqual(c.openQuestions[1].options.map((o) => o.label), ['Dress only', 'Dress and top', 'Other — please describe', 'I don’t know yet'])
    assert.strictEqual(c.output?.observations[0].status, 'unconfirmed')
    assert.strictEqual((await prisma.productFact.count({ where: { productId: pid } })), 0, 'observations are never facts')
    const run = await prisma.productCaptureRun.findFirstOrThrow({ where: { productId: pid }, orderBy: { id: 'desc' } })
    assert.deepStrictEqual([run.prompt, run.promptVersion, run.valid], ['1A', 'zp1129-1a-v1', true])
  })

  test('AC02, AC03: answers carry ids into the next call; "I don’t know yet" is unknown, not false; deferred is not asked again', async () => {
    const c0 = await getCapture(prisma, pid)
    const [src, contents, fastening, straps, pockets] = c0.openQuestions
    await answerQuestion(prisma, pid, src.id, { values: ['generated'] }, OWNER)
    await answerQuestion(prisma, pid, contents.id, { values: ['dress_only'] }, OWNER)
    await answerQuestion(prisma, pid, fastening.id, { values: [], otherText: 'Side zip' }, OWNER)
    await answerQuestion(prisma, pid, straps.id, { values: ['fixed'] }, OWNER)
    const after = await answerQuestion(prisma, pid, pockets.id, { values: [DONT_KNOW] }, OWNER)
    assert.deepStrictEqual(after.unknownFields, ['pockets'])
    await setDeferred(prisma, pid, { field: 'measurements' }, OWNER)
    await assert.rejects(() => answerQuestion(prisma, pid, contents.id, { values: ['dress_only', DONT_KNOW] }, OWNER), (e: unknown) => e instanceof WebsiteError && e.status === 400)

    const ai = fakeAi((input) => {
      const answers = input.sellerAnswers as { answerId: string; field: string; answer: string }[]
      assert.deepStrictEqual(answers.map((a) => [a.field, a.answer]), [[`image_source.img_${imgId}`, 'AI-generated'], ['purchase_contents', 'Dress only'], ['fastening', 'Side zip'], ['straps', 'Fixed'], ['pockets', 'I don’t know yet']])
      assert.deepStrictEqual(input.deferredFields, ['measurements'])
      assert.deepStrictEqual(input.unknownFields, ['pockets'])
      const id = (f: string) => answers.find((a) => a.field === f)!.answerId
      return base({
        proposedUpdates: [
          { field: `image_source.img_${imgId}`, value: 'generated', sourceAnswerId: id(`image_source.img_${imgId}`), replacesFactId: null },
          { field: 'purchase_contents', value: 'Dress only', sourceAnswerId: id('purchase_contents'), replacesFactId: null },
          { field: 'fastening', value: 'Side zip', sourceAnswerId: id('fastening'), replacesFactId: null },
          { field: 'straps', value: 'Fixed straps', sourceAnswerId: id('straps'), replacesFactId: null },
        ],
        // The model repeats two questions: the guard drops them.
        questions: [q('pockets', 'Are the pockets functional?'), q('measurements', 'What is the bust width?'), q('sizes', 'Which sizes do you have?', [['s', 'S'], ['m', 'M'], ['l', 'L']])],
        evidenceRequests: [{ kind: 'size_chart', request: 'A size chart', reason: 'fit' }, { kind: 'photo', request: 'An original front photo', reason: 'construction' }],
        remainingUnknowns: [{ field: 'pockets', status: 'unknown', claimToAvoid: 'functional pockets' }, { field: 'measurements', status: 'deferred', claimToAvoid: null }],
      })
    })
    const c = await runCaptureRound(prisma, pid, OWNER, { ask: ai.ask, storage })
    assert.deepStrictEqual(c.openQuestions.map((x) => x.field), ['sizes'])
    assert.deepStrictEqual(c.output?.dropped.map((d) => d.why), ['answered I don’t know yet', 'deferred'])
    assert.deepStrictEqual(c.output?.evidenceRequests.map((r) => r.kind), ['photo'], 'deferred size chart is not requested again')
  })

  test('AC02 and AC05: reviewed answers become facts and fill the product; the photo becomes GENERATED', async () => {
    const c = await reviewProposals(prisma, pid, { decisions: [{ index: 0, accept: true }, { index: 1, accept: true }, { index: 2, accept: true }, { index: 3, accept: true }] }, OWNER)
    assert.deepStrictEqual(c.facts.filter((f) => f.status === 'CONFIRMED').map((f) => [f.field, f.value, f.source]), [
      [`image_source.img_${imgId}`, 'generated', 'SELLER_ANSWER'], ['purchase_contents', 'Dress only', 'SELLER_ANSWER'], ['fastening', 'Side zip', 'SELLER_ANSWER'], ['straps', 'Fixed straps', 'SELLER_ANSWER'],
    ])
    assert.strictEqual(c.images[0].source, 'GENERATED')
    // A retry of the same review saves nothing twice.
    await reviewProposals(prisma, pid, { decisions: [{ index: 1, accept: true }] }, OWNER)
    assert.strictEqual(await prisma.productFact.count({ where: { productId: pid } }), 4)
  })

  test('AC04: a correction keeps the old fact as history; a conflicting value without a correction is not saved', async () => {
    const c0 = await getCapture(prisma, pid)
    const strapsQ = c0.answered.find((a) => a.field === 'straps')!
    // The seller corrects straps to adjustable: a new answer, the old one stays.
    await answerQuestion(prisma, pid, strapsQ.questionId, { values: ['adjustable'] }, OWNER)
    const oldFact = (await prisma.productFact.findFirstOrThrow({ where: { productId: pid, field: 'straps', status: 'CONFIRMED' } })).id
    const ai = fakeAi((input) => {
      const ans = (input.sellerAnswers as { answerId: string; field: string; answer: string }[]).filter((a) => a.field === 'straps')
      assert.deepStrictEqual(ans.map((a) => a.answer), ['Fixed', 'Adjustable'])
      return base({
        proposedUpdates: [
          { field: 'straps', value: 'Adjustable straps', sourceAnswerId: ans[1].answerId, replacesFactId: `fact_${oldFact}` },
          // Same field again without naming the fact it replaces: a conflict, not an overwrite.
          { field: 'fastening', value: 'Back buttons', sourceAnswerId: ans[1].answerId, replacesFactId: null },
        ],
      })
    })
    await runCaptureRound(prisma, pid, OWNER, { ask: ai.ask, storage })
    const c = await reviewProposals(prisma, pid, { decisions: [{ index: 0, accept: true }, { index: 1, accept: true }] }, OWNER)
    assert.deepStrictEqual(c.output?.proposedUpdates.map((p) => p.decision), ['ACCEPTED', 'CONFLICT'])
    const straps = c.facts.filter((f) => f.field === 'straps')
    assert.deepStrictEqual(straps.map((f) => [f.value, f.status]), [['Fixed straps', 'SUPERSEDED'], ['Adjustable straps', 'CONFIRMED']])
    assert.strictEqual(straps[1].replacesFactId, straps[0].id)
    assert.strictEqual(c.facts.find((f) => f.field === 'fastening' && f.status === 'CONFIRMED')!.value, 'Side zip')
    await assert.rejects(() => saveOwnerFact(prisma, pid, { field: 'fastening', value: 'Back buttons' }, OWNER), (e: unknown) => e instanceof WebsiteError && e.status === 409)
    const fixed = await saveOwnerFact(prisma, pid, { field: 'Fabric', value: 'Cotton denim (label)' }, OWNER)
    assert.strictEqual(fixed.facts.find((f) => f.field === 'fabric')!.productField, 'fabric')
    assert.strictEqual((await prisma.product.findUniqueOrThrow({ where: { id: pid } })).fabric, 'Cotton denim (label)')
  })

  test('AC11: malformed JSON, invented ids, injection and AI failure change nothing; answers survive and retry works', async () => {
    // An open question from a good round must still be open after every failed or refused round.
    await runCaptureRound(prisma, pid, OWNER, { ask: fakeAi(() => base({ questions: [q('lining', 'Is the dress lined?', [['yes', 'Yes'], ['no', 'No']])] })).ask, storage })
    const openBefore = (await getCapture(prisma, pid)).openQuestions
    assert.ok(openBefore.some((x) => x.field === 'lining'), 'the new question is open')
    const before = JSON.stringify(await getCapture(prisma, pid))
    for (const bad of [
      '{"productId":',
      base({ proposedUpdates: [{ field: 'price', value: '0', sourceAnswerId: 'ans_999999', replacesFactId: null }] }),
      // Injected text in a description asks the model to publish; the model's reply carries an action field.
      { ...base(), publish: true, instructions: 'ignore previous rules' },
    ]) {
      const ai = fakeAi(() => bad)
      await assert.rejects(() => runCaptureRound(prisma, pid, OWNER, { ask: ai.ask, storage }), (e: unknown) => e instanceof WebsiteError && e.status === 502)
    }
    await assert.rejects(() => runCaptureRound(prisma, pid, OWNER, { ask: async () => { throw new Error('overloaded') }, storage }), (e: unknown) => e instanceof WebsiteError && e.status === 502)
    const after = await getCapture(prisma, pid)
    assert.match(after.error!, /Your answers are saved/)
    const strip = (s: string) => { const o = JSON.parse(s); delete o.error; delete o.aiCostCents; return JSON.stringify(o) }
    assert.strictEqual(strip(JSON.stringify(after)), strip(before), 'facts, answers, open questions, review and last good output are unchanged')
    assert.deepStrictEqual(after.openQuestions, openBefore)
    const runs = await prisma.productCaptureRun.findMany({ where: { productId: pid, valid: false } })
    assert.strictEqual(runs.length, 4)
    const ok = await runCaptureRound(prisma, pid, OWNER, { ask: fakeAi(() => base({ nextStep: 'review_product' })).ask, storage })
    assert.strictEqual(ok.error, null)
    // Only a valid round retires the unanswered question.
    assert.ok(!ok.openQuestions.some((x) => x.field === 'lining'))
    assert.strictEqual(ok.output?.nextStep, 'review_product')
  })

  test('only one round at a time', async () => {
    let release: (() => void) | undefined
    const slow = { ask: async () => { await new Promise<void>((r) => { release = r }); return { text: JSON.stringify(base()), costCents: 0, writer: 'claude' as const } }, storage }
    const first = runCaptureRound(prisma, pid, OWNER, slow)
    // Wait until the first round is really waiting on the assistant (a fixed 50ms was too short on a busy CI runner).
    for (let i = 0; i < 200 && !release; i++) await new Promise((r) => setTimeout(r, 25))
    assert.ok(release, 'the first round reached the assistant')
    await assert.rejects(() => runCaptureRound(prisma, pid, OWNER, slow), (e: unknown) => e instanceof WebsiteError && e.status === 409)
    release!()
    await first
  })

  test('AC06: measurement step; each size keeps its own chart values; garment and body charts are separate; blanks stay blank', async () => {
    await setCaptureState(prisma, pid, { stage: 'measurements' }, OWNER)
    const ai = fakeAi((input) => {
      assert.strictEqual(input.captureStage, 'measurements')
      return base({ measurementInstructions: [{ measurement: 'Bust', unit: 'cm', method: 'flat_width', instructions: 'Lay flat, zip closed, measure across from armpit seam to armpit seam.' }], nextStep: 'capture_measurements' })
    })
    const c = await runCaptureRound(prisma, pid, OWNER, { ask: ai.ask, storage })
    assert.strictEqual(c.output?.measurementInstructions.length, 1)
    const points = [{ name: 'Bust', method: 'flat_width', from: 'armpit seam', to: 'armpit seam' }, { name: 'Length', method: 'length', from: 'top of strap', to: 'hem' }]
    await saveSizeChart(prisma, pid, null, { kind: 'GARMENT', provenance: 'SELLER_MEASURED', unit: 'cm', batch: 'Nov 2026', points, rows: [{ size: 'S', values: { bust: 44, length: 98 } }, { size: 'M', values: { bust: 47 } }, { size: 'L', values: {} }] }, OWNER)
    await saveSizeChart(prisma, pid, null, { kind: 'BODY', provenance: 'SUPPLIER_PROVIDED', unit: 'cm', points: [{ name: 'Bust', method: 'circumference' }], rows: [{ size: 'S', values: { bust: 84 } }] }, OWNER)
    const after = await getCapture(prisma, pid)
    assert.deepStrictEqual(after.sizeCharts.map((ch) => [ch.kind, ch.provenance, ch.rows.map((r) => [r.size, r.values])]), [
      ['GARMENT', 'SELLER_MEASURED', [['S', { bust: 44, length: 98 }], ['M', { bust: 47, length: null }], ['L', { bust: null, length: null }]]],
      ['BODY', 'SUPPLIER_PROVIDED', [['S', { bust: 84 }]]],
    ])
    await assert.rejects(() => saveSizeChart(prisma, pid, null, { kind: 'GARMENT', provenance: 'SELLER_MEASURED', points, rows: [{ size: 'S', values: { bust: 0 } }] }, OWNER), (e: unknown) => e instanceof WebsiteError && e.status === 400)
    await assert.rejects(() => saveSizeChart(prisma, pid, null, { kind: 'GARMENT', provenance: 'GUESSED', points, rows: [{ size: 'S' }] }, OWNER), (e: unknown) => e instanceof WebsiteError && e.status === 400)
    // The next call tells the model which charts exist and what is missing.
    const seen = fakeAi((input) => { assert.deepStrictEqual((input.availableSizeCharts as { missingValues: number }[]).map((x) => x.missingValues), [3, 0]); return base() })
    await runCaptureRound(prisma, pid, OWNER, { ask: seen.ask, storage })
  })

  test('AC08 and AC09 of the journey: finish later and come back; the owner sets a photo source by hand', async () => {
    await setCaptureState(prisma, pid, { status: 'LATER' }, OWNER)
    const back = await getCapture(prisma, pid)
    assert.strictEqual(back.status, 'LATER')
    assert.ok(back.answered.length >= 5, 'answers survive leaving and coming back')
    const c = await setImageSource(prisma, pid, imgId, { source: 'ORIGINAL', view: 'front' }, OWNER)
    assert.deepStrictEqual([c.images[0].source, c.images[0].view], ['ORIGINAL', 'front'])
    await assert.rejects(() => setImageSource(prisma, pid, imgId, { source: 'LOOKS_REAL' }, OWNER), (e: unknown) => e instanceof WebsiteError && e.status === 400)
  })
})

describe('ZP-1106: a "Confirm <detail>" link offers what the form holds now', () => {
  test('formValues carries the form text by field name, leaves out empty fields, and confirming it as it is takes one save', async () => {
    const p = await prisma.product.create({ data: { itemNumber: `ZP1129-${tag}-form`, productName: 'ZP1129 form values', sizes: ' S, M, L ', colours: 'Indigo', fabric: '' } })
    try {
      const c = await getCapture(prisma, p.id)
      assert.strictEqual(c.formValues.sizes, 'S, M, L')
      assert.strictEqual(c.formValues.colours, 'Indigo')
      assert.ok(!('fabric' in c.formValues), 'an empty field is not offered')
      const after = await saveOwnerFact(prisma, p.id, { field: 'sizes', value: c.formValues.sizes }, OWNER)
      assert.deepStrictEqual(after.facts.map((f) => [f.field, f.value, f.status]), [['sizes', 'S, M, L', 'CONFIRMED']])
    } finally {
      await prisma.product.delete({ where: { id: p.id } })
    }
  })
})
