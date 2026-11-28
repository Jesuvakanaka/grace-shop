// ZP-1129: the product capture conversation (prompt 1A) inside Add and Edit Product. Server only.
// The AI only proposes. Questions and answers keep stable ids; a confirmed fact exists only after the owner reviews
// it, and a replaced fact stays as history. An AI reply that fails any check changes nothing but the error line.
import type { Prisma, PrismaClient, ProductCapture } from '@prisma/client'
import { CAPTURE_PROMPT_VERSION, CAPTURE_SYSTEM_PROMPT } from '@/lib/ai/prompts/product-capture-1a'
import { getImageStorage, imageUrlForKey, isValidImageKey, type ImageStorage } from '@/lib/storage/images'
import { WebsiteError } from '@/lib/website/http'
import { writeAudit } from '@/lib/marketing/audit'
import { getSettings } from '@/lib/marketing/settings'
import { readConfirmations } from '@/lib/marketing/shop-truth'
import { asObject, onlyKeys, oneOf } from '@/lib/marketing/validate'
import type { AiAnswer, AiCall } from '@/lib/marketing/ai/call'
import {
  CAPTURE_SCHEMA, CAPTURE_STAGES, DONT_KNOW, IMAGE_SOURCES, LIMITS, METHODS, PRODUCT_COLUMNS, answerProblem, answerRef, buildCaptureInput,
  checkCaptureOutput, dropDeferredEvidence, dropRepeats, factRef, fieldKey, imageRef, normaliseOptions, outputContext,
  type CaptureOption, type CaptureOutput, type CaptureStage, type CaptureState, type ImageSource,
} from './capture-model'

type Db = PrismaClient | Prisma.TransactionClient
const BUSY_MS = 6 * 60_000
/** At most this many photos go to the model in one round (largest first by order on the product). */
export const MAX_IMAGES = 6

export interface CaptureDeps {
  ask?: (call: AiCall) => Promise<AiAnswer>
  storage?: ImageStorage
  now?: () => Date
}

/** A proposal as stored with the round, plus the owner's decision. */
export type StoredProposal = CaptureOutput['proposedUpdates'][number] & { decision: 'PENDING' | 'ACCEPTED' | 'REJECTED' | 'CONFLICT' }
export type StoredOutput = Omit<CaptureOutput, 'questions' | 'proposedUpdates'> & {
  questionIds: number[]
  proposedUpdates: StoredProposal[]
  dropped: { question: string; why: string }[]
  promptVersion: string
  writer: string | null
}

async function product(db: Db, id: number) {
  const p = await db.product.findUnique({ where: { id }, include: { images: { orderBy: [{ isPrimary: 'desc' }, { sortOrder: 'asc' }] }, category: { select: { name: true } } } })
  if (!p) throw new WebsiteError(404, 'Product not found')
  return p
}

async function ensureCapture(db: Db, productId: number, actor: string): Promise<ProductCapture> {
  return db.productCapture.upsert({ where: { productId }, update: {}, create: { productId, updatedBy: actor } })
}

/** Everything the model is given, read fresh from the database on every call (no chat memory). */
export async function loadCaptureState(db: Db, productId: number): Promise<{ state: CaptureState; imageKeys: Map<number, string> }> {
  const p = await product(db, productId)
  const capture = await db.productCapture.findUnique({ where: { productId } })
  const [facts, questions, answers, charts, settings] = await Promise.all([
    db.productFact.findMany({ where: { productId, status: 'CONFIRMED' }, orderBy: { id: 'asc' } }),
    capture ? db.productCaptureQuestion.findMany({ where: { captureId: capture.id }, orderBy: { id: 'asc' } }) : [],
    db.productCaptureAnswer.findMany({ where: { productId }, orderBy: { id: 'asc' }, include: { question: { select: { field: true } } } }),
    db.productSizeChart.findMany({ where: { productId }, orderBy: { id: 'asc' } }),
    getSettings(db),
  ])
  const confirmed = readConfirmations(settings.confirmations)
  const shopFact = (f: 'shopDescription' | 'market', v: string | null) => (confirmed[f] && v?.trim() ? v.trim() : null)
  const policy = (f: 'policyDelivery' | 'policyReturns' | 'policyOrdering') => (settings[f]?.trim() ? settings[f]!.trim() : null)
  const images = p.images.slice(0, MAX_IMAGES)
  const state: CaptureState = {
    productId,
    shop: { description: shopFact('shopDescription', settings.shopDescription), market: shopFact('market', settings.market), language: null },
    product: {
      productName: p.productName, publicName: p.publicName, publicDescription: p.publicDescription, category: p.category?.name ?? null,
      colours: p.colours, sizes: p.sizes, fabric: p.fabric, care: p.care, fitNote: p.fitNote,
    },
    images: images.map((i) => ({ id: i.id, source: (IMAGE_SOURCES as readonly string[]).includes(i.source) ? (i.source as ImageSource) : 'UNKNOWN', view: i.view, alt: i.alt })),
    facts: facts.map((f) => ({ id: f.id, field: f.field, value: f.value, status: 'confirmed', source: f.source.toLowerCase(), sourceAnswerId: f.sourceAnswerId, replacesFactId: f.replacesFactId })),
    questions: questions.map((q) => ({ id: q.id, field: q.field, question: q.question, answerType: q.answerType, options: q.options as CaptureOption[], status: q.status })),
    answers: answers.map((a) => ({ id: a.id, questionId: a.questionId, field: a.question.field, values: a.values as string[], otherText: a.otherText, dontKnow: a.dontKnow })),
    deferredFields: capture?.deferredFields ?? [],
    unknownFields: capture?.unknownFields ?? [],
    sizeCharts: charts.map((c) => {
      const rows = (c.rows as { size: string; values: Record<string, number | null> }[]) ?? []
      const points = (c.points as { key: string; name: string }[]) ?? []
      return { id: c.id, kind: c.kind, provenance: c.provenance, unit: c.unit, variant: c.variant, batch: c.batch, sizes: rows.map((r) => r.size), measurements: points.map((pt) => pt.name), missing: rows.reduce((n, r) => n + points.filter((pt) => r.values?.[pt.key] == null).length, 0) }
    }),
    policies: { delivery: policy('policyDelivery'), returns: policy('policyReturns'), ordering: policy('policyOrdering') },
    stage: (CAPTURE_STAGES as readonly string[]).includes(capture?.stage ?? '') ? (capture!.stage as CaptureStage) : 'questions',
  }
  return { state, imageKeys: new Map(images.map((i) => [i.id, i.imageKey])) }
}

async function readImage(storage: ImageStorage, key: string): Promise<Buffer | null> {
  const stored = await storage.get(key)
  return stored ? Buffer.from(await new Response(stored.stream).arrayBuffer()) : null
}

const ownerMessage = (e: unknown) => ((e instanceof Error ? e.message : '').trim() || 'The assistant could not be reached.').slice(0, 300)

/**
 * Ask for the next round of questions. Claims the conversation (busySince) so two taps never run two rounds.
 * Unanswered questions from earlier rounds become SKIPPED, but only once a valid reply arrives: a failed or refused
 * reply leaves them OPEN for the owner to answer. Answers are never touched, so a retry starts from the same state.
 */
export async function runCaptureRound(db: PrismaClient, productId: number, actor: string, deps: CaptureDeps = {}): Promise<CaptureDto> {
  const now = deps.now?.() ?? new Date()
  await product(db, productId)
  const capture = await ensureCapture(db, productId, actor)
  const claim = await db.productCapture.updateMany({
    where: { id: capture.id, OR: [{ busySince: null }, { busySince: { lt: new Date(now.getTime() - BUSY_MS) } }] },
    data: { busySince: now },
  })
  if (claim.count === 0) throw new WebsiteError(409, 'The assistant is already working on this product. Try again in a moment.')
  try {
    const { state, imageKeys } = await loadCaptureState(db, productId)
    // The model is told the unanswered questions are skipped by this new round; the database follows only after a valid reply.
    const openIds = state.questions.filter((q) => q.status === 'OPEN').map((q) => q.id)
    for (const q of state.questions) if (q.status === 'OPEN') q.status = 'SKIPPED'
    const input = buildCaptureInput(state)
    const storage = deps.storage ?? getImageStorage()
    const images: Buffer[] = []
    for (const img of state.images) {
      const buf = await readImage(storage, imageKeys.get(img.id)!).catch(() => null)
      if (buf) images.push(buf)
    }
    // Only images actually sent are named to the model (prompt 1A, EVIDENCE 5).
    if (images.length !== state.images.length) {
      const sent = new Set<number>()
      for (const img of state.images) if (await storage.get(imageKeys.get(img.id)!).then(Boolean).catch(() => false)) sent.add(img.id)
      input.images = input.images.filter((i) => sent.has(Number(i.imageId.slice(4))))
      state.images = state.images.filter((i) => sent.has(i.id))
    }
    const ask = deps.ask ?? (async (c: AiCall) => (await import('@/lib/marketing/ai/call')).callJson(c))
    let answer: AiAnswer
    try {
      answer = await ask({ system: CAPTURE_SYSTEM_PROMPT, prompt: JSON.stringify(input), schema: CAPTURE_SCHEMA, name: 'product_capture', maxTokens: 6000, task: 'help capture this product', images })
    } catch (e) {
      await db.productCaptureRun.create({ data: { productId, prompt: '1A', promptVersion: CAPTURE_PROMPT_VERSION, input: input as never, raw: null, valid: false, errors: [ownerMessage(e)], createdBy: actor } })
      await db.productCapture.update({ where: { id: capture.id }, data: { error: `The assistant failed: ${ownerMessage(e)} Your answers are saved. Try again, or fill the fields yourself.`, busySince: null, updatedBy: actor } })
      throw new WebsiteError(502, 'The assistant failed. Your answers are saved: try again, or fill the fields yourself.')
    }
    const checked = checkCaptureOutput(answer.text, outputContext(state))
    await db.productCaptureRun.create({ data: { productId, prompt: '1A', promptVersion: CAPTURE_PROMPT_VERSION, writer: answer.writer, input: input as never, raw: answer.text.slice(0, 200_000), valid: checked.ok, errors: checked.ok ? [] : checked.errors, costCents: answer.costCents, createdBy: actor } })
    if (!checked.ok) {
      await db.productCapture.update({ where: { id: capture.id }, data: { error: 'The assistant’s reply did not pass the checks, so nothing was changed. Try again, or fill the fields yourself.', busySince: null, aiCostCents: { increment: answer.costCents }, updatedBy: actor } })
      throw new WebsiteError(502, 'The assistant’s reply did not pass the checks, so nothing was changed.', { errors: checked.errors.slice(0, 10) })
    }
    const out = checked.value
    if (openIds.length) await db.productCaptureQuestion.updateMany({ where: { id: { in: openIds }, status: 'OPEN' }, data: { status: 'SKIPPED' } })
    const { kept, dropped } = dropRepeats(out, state)
    const round = capture.round + 1
    const questionIds: number[] = []
    for (const q of kept) {
      const row = await db.productCaptureQuestion.create({ data: { captureId: capture.id, productId, round, field: fieldKey(q.field), question: q.question, answerType: q.answerType, options: normaliseOptions(q), whyItMatters: q.whyItMatters } })
      questionIds.push(row.id)
    }
    const stored: StoredOutput = {
      ...out,
      evidenceRequests: dropDeferredEvidence(out.evidenceRequests, state.deferredFields),
      proposedUpdates: out.proposedUpdates.map((u) => ({ ...u, decision: 'PENDING' })),
      questionIds, dropped, promptVersion: CAPTURE_PROMPT_VERSION, writer: answer.writer,
    }
    delete (stored as Partial<CaptureOutput>).questions
    await db.productCapture.update({
      where: { id: capture.id },
      data: { round, lastOutput: stored as never, error: null, busySince: null, status: 'ACTIVE', aiCostCents: { increment: answer.costCents }, updatedBy: actor },
    })
    await writeAudit(db, { actor, action: 'capture.round', entity: 'product', entityId: productId, detail: { round, questions: kept.length, dropped: dropped.length, costCents: answer.costCents, writer: answer.writer } })
  } catch (e) {
    await db.productCapture.updateMany({ where: { id: capture.id, busySince: now }, data: { busySince: null } })
    throw e
  }
  return getCapture(db, productId)
}

/** Record one answer. Answering again is a correction: a new answer row, the old one stays. */
export async function answerQuestion(db: Db, productId: number, questionId: number, body: unknown, actor: string): Promise<CaptureDto> {
  const o = asObject(body)
  onlyKeys(o, ['values', 'otherText'])
  const values = o.values === undefined ? [] : o.values
  if (!Array.isArray(values) || values.length > LIMITS.options || values.some((v) => typeof v !== 'string')) throw new WebsiteError(400, 'values must be a list of choices.', { field: 'values' })
  const otherText = o.otherText === undefined || o.otherText === null ? null : typeof o.otherText === 'string' ? o.otherText.trim() || null : '\u0000'
  if (otherText === '\u0000') throw new WebsiteError(400, 'otherText must be text.', { field: 'otherText' })
  const q = await db.productCaptureQuestion.findFirst({ where: { id: questionId, productId } })
  if (!q) throw new WebsiteError(404, 'Question not found')
  const problem = answerProblem({ answerType: q.answerType, options: q.options as CaptureOption[] }, { values: values as string[], otherText })
  if (problem) throw new WebsiteError(400, problem, { field: 'values' })
  const dontKnow = (values as string[]).length === 1 && values[0] === DONT_KNOW
  await db.productCaptureAnswer.create({ data: { questionId, productId, values: values as string[], otherText, dontKnow, createdBy: actor } })
  await db.productCaptureQuestion.update({ where: { id: questionId }, data: { status: 'ANSWERED' } })
  const c = await db.productCapture.findUniqueOrThrow({ where: { productId } })
  const unknown = new Set(c.unknownFields)
  if (dontKnow) unknown.add(q.field)
  else unknown.delete(q.field)
  await db.productCapture.update({ where: { id: c.id }, data: { unknownFields: [...unknown], updatedBy: actor } })
  return getCapture(db, productId)
}

/**
 * Defer a field, a kind of evidence, or measurements ("Measurements later"). Deferred is not unknown and not false.
 * `undo` takes it back off the list.
 */
export async function setDeferred(db: Db, productId: number, body: unknown, actor: string): Promise<CaptureDto> {
  const o = asObject(body)
  onlyKeys(o, ['field', 'questionId', 'undo'])
  let field: string
  if (o.questionId !== undefined) {
    const q = await db.productCaptureQuestion.findFirst({ where: { id: Number(o.questionId), productId } })
    if (!q) throw new WebsiteError(404, 'Question not found')
    field = q.field
    if (o.undo !== true) await db.productCaptureQuestion.update({ where: { id: q.id }, data: { status: 'DEFERRED' } })
  } else {
    field = typeof o.field === 'string' ? fieldKey(o.field) : ''
    if (!field) throw new WebsiteError(400, 'field is required.', { field: 'field' })
  }
  const c = await ensureCapture(db, productId, actor)
  const set = new Set(c.deferredFields)
  if (o.undo === true) set.delete(field)
  else set.add(field)
  await db.productCapture.update({ where: { id: c.id }, data: { deferredFields: [...set], updatedBy: actor } })
  return getCapture(db, productId)
}

/** Move between the question step, the measurement step and review; or finish later. */
export async function setCaptureState(db: Db, productId: number, body: unknown, actor: string): Promise<CaptureDto> {
  const o = asObject(body)
  onlyKeys(o, ['stage', 'status'])
  const data: Prisma.ProductCaptureUpdateInput = { updatedBy: actor }
  if (o.stage !== undefined) data.stage = oneOf(o.stage, 'stage', CAPTURE_STAGES)
  if (o.status !== undefined) data.status = oneOf(o.status, 'status', ['ACTIVE', 'LATER', 'DONE'] as const)
  const c = await ensureCapture(db, productId, actor)
  await db.productCapture.update({ where: { id: c.id }, data })
  return getCapture(db, productId)
}

/** The owner says where a photo came from. The assistant never decides this from appearance (AC05). */
export async function setImageSource(db: Db, productId: number, imageId: number, body: unknown, actor: string): Promise<CaptureDto> {
  const o = asObject(body)
  onlyKeys(o, ['source', 'view'])
  const source = oneOf(o.source, 'source', IMAGE_SOURCES)
  const view = o.view === undefined ? undefined : typeof o.view === 'string' && o.view.trim() ? o.view.trim().slice(0, 40) : null
  const res = await db.productImage.updateMany({ where: { id: imageId, productId }, data: { source, ...(view !== undefined ? { view } : {}) } })
  if (res.count === 0) throw new WebsiteError(404, 'Photo not found')
  await writeAudit(db, { actor, action: 'capture.image_source', entity: 'product', entityId: productId, detail: { imageId, source } })
  return getCapture(db, productId)
}

/** "AI-generated promotional image" → GENERATED; "Photo of the actual garment" → ORIGINAL; anything unclear → no change. */
export function imageSourceFromText(v: string): ImageSource | null {
  const t = v.toLowerCase()
  const gen = /generat|\bai\b|render|mock.?up/.test(t)
  const orig = /actual|original|real|my own photo|taken by/.test(t) && !/not (the )?(actual|original|real)/.test(t)
  if (gen && !orig) return 'GENERATED'
  if (orig && !gen) return 'ORIGINAL'
  return null
}

/** Save one confirmed fact; replace the current one only when told to. Returns 'conflict' instead of overwriting. */
async function confirmFact(
  db: Db, productId: number,
  f: { field: string; value: string; source: 'SELLER_ANSWER' | 'OWNER_EDIT'; sourceAnswerId: number | null; replacesFactId: number | null; replacesForm?: boolean; replace: boolean },
  actor: string, now: Date,
): Promise<'saved' | 'unchanged' | 'conflict'> {
  const field = fieldKey(f.field)
  const value = f.value.trim()
  if (!field || !value || value.length > LIMITS.value) throw new WebsiteError(400, 'Each fact needs a field and a value of at most 500 characters.')
  const current = await db.productFact.findFirst({ where: { productId, field, status: 'CONFIRMED' } })
  if (current && current.value === value) return 'unchanged'
  if (f.sourceAnswerId !== null && (await db.productFact.findFirst({ where: { productId, field, sourceAnswerId: f.sourceAnswerId } }))) return 'unchanged'
  if (current && !(f.replace || f.replacesFactId === current.id)) return 'conflict'
  const column = PRODUCT_COLUMNS[field]
  if (!current && column) {
    // A different value already typed on the product form is not overwritten silently either (AC04).
    const row = await db.product.findUnique({ where: { id: productId }, select: { [column]: true } }) as Record<string, string | null> | null
    const typed = row?.[column]?.trim()
    if (typed && typed !== value && !(f.replace || f.replacesForm)) return 'conflict'
  }
  if (current) await db.productFact.update({ where: { id: current.id }, data: { status: 'SUPERSEDED', supersededAt: now } })
  await db.productFact.create({ data: { productId, field, value, source: f.source, sourceAnswerId: f.sourceAnswerId, replacesFactId: current?.id ?? null, createdBy: actor } })
  if (column) await db.product.update({ where: { id: productId }, data: { [column]: value, updatedBy: actor } })
  // A reviewed answer about where a photo came from sets that photo's source. "image_source" without a photo id
  // applies only when the product has exactly one photo; otherwise the owner sets each photo by hand.
  const img = /^image_source(?:\.img_(\d+))?$/.exec(field)
  const src = imageSourceFromText(value)
  if (img && src) {
    const photos = img[1] ? [Number(img[1])] : (await db.productImage.findMany({ where: { productId }, select: { id: true } })).map((x) => x.id)
    if (photos.length === 1) await db.productImage.updateMany({ where: { id: photos[0], productId }, data: { source: src } })
  }
  return 'saved'
}

/**
 * The owner's review of the round's proposed updates (AC02, AC04). Each decision names a proposal by its index.
 * Accepting a value for a field that already has a different confirmed fact is a conflict unless the proposal said
 * which fact it replaces or the owner ticks "replace". Retrying the same review saves nothing twice.
 */
export async function reviewProposals(db: PrismaClient, productId: number, body: unknown, actor: string, now = new Date()): Promise<CaptureDto> {
  const o = asObject(body)
  onlyKeys(o, ['decisions'])
  if (!Array.isArray(o.decisions) || o.decisions.length === 0 || o.decisions.length > LIMITS.updates) throw new WebsiteError(400, 'decisions must be a list.', { field: 'decisions' })
  await db.$transaction(async (tx) => {
    const c = await tx.productCapture.findUnique({ where: { productId } })
    const out = c?.lastOutput as StoredOutput | null
    if (!c || !out) throw new WebsiteError(409, 'There is nothing to review yet.')
    for (const raw of o.decisions as unknown[]) {
      const d = asObject(raw)
      onlyKeys(d, ['index', 'accept', 'value', 'replace'])
      const i = typeof d.index === 'number' && Number.isInteger(d.index) ? d.index : -1
      const p = out.proposedUpdates[i]
      if (!p) throw new WebsiteError(400, 'Unknown proposal.', { field: 'index' })
      if (d.accept !== true) { p.decision = 'REJECTED'; continue }
      const value = typeof d.value === 'string' && d.value.trim() ? d.value : p.value
      const res = await confirmFact(tx, productId, {
        field: p.field, value, source: d.value !== undefined && d.value !== p.value ? 'OWNER_EDIT' : 'SELLER_ANSWER',
        sourceAnswerId: Number(p.sourceAnswerId.slice(4)), replacesFactId: p.replacesFactId?.startsWith('fact_') ? Number(p.replacesFactId.slice(5)) : null, replacesForm: Boolean(p.replacesFactId?.startsWith('pf_')), replace: d.replace === true,
      }, actor, now)
      p.decision = res === 'conflict' ? 'CONFLICT' : 'ACCEPTED'
    }
    await tx.productCapture.update({ where: { id: c.id }, data: { lastOutput: out as never, updatedBy: actor } })
    await writeAudit(tx, { actor, action: 'capture.review', entity: 'product', entityId: productId, detail: { decisions: out.proposedUpdates.map((p) => p.decision) } })
  })
  return getCapture(db, productId)
}

/** The owner types or corrects a fact directly (manual capture keeps working without AI). */
export async function saveOwnerFact(db: PrismaClient, productId: number, body: unknown, actor: string, now = new Date()): Promise<CaptureDto> {
  const o = asObject(body)
  onlyKeys(o, ['field', 'value', 'replace'])
  if (typeof o.field !== 'string' || typeof o.value !== 'string') throw new WebsiteError(400, 'field and value are required.')
  await product(db, productId)
  const res = await db.$transaction((tx) => confirmFact(tx, productId, { field: o.field as string, value: o.value as string, source: 'OWNER_EDIT', sourceAnswerId: null, replacesFactId: null, replace: o.replace === true }, actor, now))
  if (res === 'conflict') throw new WebsiteError(409, 'This field already has a confirmed value. Tick replace to correct it; the old value is kept in the history.', { field: 'value' })
  await writeAudit(db, { actor, action: 'capture.owner_fact', entity: 'product', entityId: productId, detail: { field: fieldKey(o.field as string) } })
  return getCapture(db, productId)
}

// ─── Size charts (AC06) ──────────────────────────────────────────────────────────────────────────

export type ChartPoint = { key: string; name: string; method: (typeof METHODS)[number]; from: string | null; to: string | null; state: string | null }
export type ChartRow = { size: string; values: Record<string, number | null> }

/** Create or replace one size chart. Each size keeps its own values; a blank stays blank (null), never 0. */
export async function saveSizeChart(db: Db, productId: number, chartId: number | null, body: unknown, actor: string) {
  const o = asObject(body)
  onlyKeys(o, ['kind', 'provenance', 'unit', 'variant', 'batch', 'points', 'rows'])
  const kind = oneOf(o.kind, 'kind', ['GARMENT', 'BODY'] as const)
  const provenance = oneOf(o.provenance, 'provenance', ['SELLER_MEASURED', 'SUPPLIER_PROVIDED'] as const)
  const unit = oneOf(o.unit ?? 'cm', 'unit', ['cm', 'in'] as const)
  const short = (v: unknown, f: string, max: number) => {
    if (v === undefined || v === null || v === '') return null
    if (typeof v !== 'string' || v.trim().length > max) throw new WebsiteError(400, `${f} must be text of at most ${max} characters.`, { field: f })
    return v.trim()
  }
  if (!Array.isArray(o.points) || o.points.length === 0 || o.points.length > 20) throw new WebsiteError(400, 'Add 1 to 20 measurements.', { field: 'points' })
  const points: ChartPoint[] = o.points.map((raw, i) => {
    const p = asObject(raw)
    onlyKeys(p, ['key', 'name', 'method', 'from', 'to', 'state'])
    const name = short(p.name, `points[${i}].name`, 60)
    if (!name) throw new WebsiteError(400, 'Each measurement needs a name.', { field: 'points' })
    return { key: fieldKey(typeof p.key === 'string' && p.key ? p.key : name), name, method: oneOf(p.method, `points[${i}].method`, METHODS), from: short(p.from, 'from', 120), to: short(p.to, 'to', 120), state: short(p.state, 'state', 60) }
  })
  if (new Set(points.map((p) => p.key)).size !== points.length) throw new WebsiteError(400, 'Two measurements have the same name.', { field: 'points' })
  if (!Array.isArray(o.rows) || o.rows.length === 0 || o.rows.length > 30) throw new WebsiteError(400, 'Add 1 to 30 sizes.', { field: 'rows' })
  const rows: ChartRow[] = o.rows.map((raw) => {
    const r = asObject(raw)
    onlyKeys(r, ['size', 'values'])
    const size = short(r.size, 'size', 30)
    if (!size) throw new WebsiteError(400, 'Each row needs a size.', { field: 'rows' })
    const vals = r.values === undefined ? {} : asObject(r.values)
    const values: Record<string, number | null> = {}
    for (const p of points) {
      const v = vals[p.key]
      if (v === undefined || v === null || v === '') values[p.key] = null
      else if (typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= 500) values[p.key] = Math.round(v * 10) / 10
      else throw new WebsiteError(400, `${size} ${p.name} must be a number above 0, or blank.`, { field: 'rows' })
    }
    for (const k of Object.keys(vals)) if (!points.some((p) => p.key === k)) throw new WebsiteError(400, `Unknown measurement ${k}.`, { field: 'rows' })
    return { size, values }
  })
  if (new Set(rows.map((r) => r.size.toLowerCase())).size !== rows.length) throw new WebsiteError(400, 'A size is listed twice.', { field: 'rows' })
  await product(db, productId)
  const data = { kind, provenance, unit, variant: short(o.variant, 'variant', 60), batch: short(o.batch, 'batch', 60), points, rows, updatedBy: actor }
  const chart = chartId
    ? await db.productSizeChart.updateMany({ where: { id: chartId, productId }, data }).then(async (r) => {
      if (r.count === 0) throw new WebsiteError(404, 'Size chart not found')
      return db.productSizeChart.findUniqueOrThrow({ where: { id: chartId } })
    })
    : await db.productSizeChart.create({ data: { productId, ...data } })
  await writeAudit(db, { actor, action: 'capture.size_chart', entity: 'product', entityId: productId, detail: { chartId: chart.id, kind, provenance, sizes: rows.length } })
  return chart
}

export async function deleteSizeChart(db: Db, productId: number, chartId: number, actor: string) {
  const r = await db.productSizeChart.deleteMany({ where: { id: chartId, productId } })
  if (r.count === 0) throw new WebsiteError(404, 'Size chart not found')
  await writeAudit(db, { actor, action: 'capture.size_chart_delete', entity: 'product', entityId: productId, detail: { chartId } })
}

// ─── What the screen shows ───────────────────────────────────────────────────────────────────────

export interface CaptureDto {
  productId: number
  stage: string
  status: string
  round: number
  busy: boolean
  error: string | null
  deferredFields: string[]
  unknownFields: string[]
  aiCostCents: number
  output: StoredOutput | null
  openQuestions: { id: number; round: number; field: string; question: string; answerType: string; options: CaptureOption[]; whyItMatters: string }[]
  answered: { questionId: number; field: string; question: string; answers: { id: number; text: string; dontKnow: boolean; at: Date }[] }[]
  facts: { id: number; field: string; value: string; status: string; source: string; sourceAnswerId: number | null; replacesFactId: number | null; createdBy: string | null; createdAt: Date; supersededAt: Date | null; productField: string | null }[]
  images: { id: number; ref: string; url: string | null; source: string; view: string | null; aiGenerated: boolean; isPrimary: boolean }[]
  sizeCharts: { id: number; kind: string; provenance: string; unit: string; variant: string | null; batch: string | null; points: ChartPoint[]; rows: ChartRow[] }[]
  /** What the product form holds now, by field name (name, description, colours, sizes…), so the owner can confirm it as it is. */
  formValues: Record<string, string>
}

export async function getCapture(db: Db, productId: number, now = new Date()): Promise<CaptureDto> {
  const p = await product(db, productId)
  const c = await db.productCapture.findUnique({ where: { productId } })
  const [questions, answers, facts, charts] = await Promise.all([
    c ? db.productCaptureQuestion.findMany({ where: { captureId: c.id }, orderBy: { id: 'asc' } }) : [],
    db.productCaptureAnswer.findMany({ where: { productId }, orderBy: { id: 'asc' } }),
    db.productFact.findMany({ where: { productId }, orderBy: { id: 'asc' } }),
    db.productSizeChart.findMany({ where: { productId }, orderBy: { id: 'asc' } }),
  ])
  const label = (opts: CaptureOption[], v: string) => opts.find((o) => o.value === v)?.label ?? v
  return {
    productId,
    stage: c?.stage ?? 'questions',
    status: c?.status ?? 'NEW',
    round: c?.round ?? 0,
    busy: Boolean(c?.busySince && now.getTime() - c.busySince.getTime() < BUSY_MS),
    error: c?.error ?? null,
    deferredFields: c?.deferredFields ?? [],
    unknownFields: c?.unknownFields ?? [],
    aiCostCents: c?.aiCostCents ?? 0,
    output: (c?.lastOutput as StoredOutput | null) ?? null,
    openQuestions: questions.filter((q) => q.status === 'OPEN').map((q) => ({ id: q.id, round: q.round, field: q.field, question: q.question, answerType: q.answerType, options: q.options as CaptureOption[], whyItMatters: q.whyItMatters })),
    answered: questions.filter((q) => answers.some((a) => a.questionId === q.id)).map((q) => ({
      questionId: q.id, field: q.field, question: q.question,
      answers: answers.filter((a) => a.questionId === q.id).map((a) => ({
        id: a.id, dontKnow: a.dontKnow, at: a.createdAt,
        text: a.dontKnow ? 'I don’t know yet' : [...(a.values as string[]).filter((v) => v !== '__other').map((v) => label(q.options as CaptureOption[], v)), ...(a.otherText ? [a.otherText] : [])].join(', '),
      })),
    })),
    facts: facts.map((f) => ({ id: f.id, field: f.field, value: f.value, status: f.status, source: f.source, sourceAnswerId: f.sourceAnswerId, replacesFactId: f.replacesFactId, createdBy: f.createdBy, createdAt: f.createdAt, supersededAt: f.supersededAt, productField: PRODUCT_COLUMNS[f.field] ?? null })),
    images: p.images.map((i) => ({ id: i.id, ref: imageRef(i.id), url: isValidImageKey(i.imageKey) ? imageUrlForKey(i.imageKey) : null, source: i.source, view: i.view, aiGenerated: i.aiGenerated, isPrimary: i.isPrimary })),
    sizeCharts: charts.map((ch) => ({ id: ch.id, kind: ch.kind, provenance: ch.provenance, unit: ch.unit, variant: ch.variant, batch: ch.batch, points: ch.points as ChartPoint[], rows: ch.rows as ChartRow[] })),
    formValues: Object.fromEntries(Object.entries(PRODUCT_COLUMNS).map(([f, col]) => [f, p[col]?.trim() ?? '']).filter(([, v]) => v !== '')),
  }
}

export { answerRef, factRef }
