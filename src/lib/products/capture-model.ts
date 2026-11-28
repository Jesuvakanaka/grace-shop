// ZP-1129: the product capture conversation (prompt 1A). Pure: input contract, strict output check, repeat guard and
// answer check. Safe in the browser. The database side is capture.ts.
//
// Stable ids the model sees (it must only ever copy these back):
//   images  img_<ProductImage.id>     facts  fact_<ProductFact.id>
//   answers ans_<ProductCaptureAnswer.id>     questions  q_<ProductCaptureQuestion.id>
//   policies policy_<delivery|returns|ordering>
// An output that names any other id, breaks an enum or a limit, or has extra or missing fields is refused whole:
// nothing from it is saved (AC11).

export const IMAGE_SOURCES = ['ORIGINAL', 'GENERATED', 'UNKNOWN'] as const
export type ImageSource = (typeof IMAGE_SOURCES)[number]
export const CAPTURE_STAGES = ['questions', 'measurements', 'review'] as const
export type CaptureStage = (typeof CAPTURE_STAGES)[number]
export const ANSWER_TYPES = ['single_select', 'multi_select', 'text'] as const
export const EVIDENCE_KINDS = ['photo', 'video', 'size_chart'] as const
export const METHODS = ['flat_width', 'circumference', 'length'] as const
export const UNKNOWN_STATUSES = ['unknown', 'deferred', 'conflicting'] as const
export const NEXT_STEPS = ['answer_questions', 'capture_measurements', 'review_product', 'save_draft_and_return_later'] as const

/** Option values the application always offers, whatever the model returned. */
export const DONT_KNOW = '__dont_know'
export const OTHER = '__other'
export const DONT_KNOW_LABEL = 'I don’t know yet'
export const OTHER_LABEL = 'Other — please describe'

export const LIMITS = {
  questions: 5, options: 12, observations: 30, facts: 60, updates: 20, evidence: 5, instructions: 20, unknowns: 40, conflicts: 20,
  field: 60, short: 200, text: 600, value: 500,
} as const

// ─── Input contract (the JSON object prompt 1A names) ───────────────────────────────────────────────

export interface CaptureImageIn { id: number; source: ImageSource; view: string | null; alt: string | null }
export interface CaptureFactIn { id: number; field: string; value: string; status: 'confirmed'; source: string; sourceAnswerId: number | null; replacesFactId: number | null }
export interface CaptureQuestionIn { id: number; field: string; question: string; answerType: string; options: CaptureOption[]; status: string }
export interface CaptureAnswerIn { id: number; questionId: number; field: string; values: string[]; otherText: string | null; dontKnow: boolean }
export interface SizeChartIn { id: number; kind: string; provenance: string; unit: string; variant: string | null; batch: string | null; sizes: string[]; measurements: string[]; missing: number }
export interface CaptureState {
  productId: number
  shop: { description: string | null; market: string | null; language: string | null }
  product: Record<string, string | number | null>
  images: CaptureImageIn[]
  facts: CaptureFactIn[]
  questions: CaptureQuestionIn[]
  answers: CaptureAnswerIn[]
  deferredFields: string[]
  unknownFields: string[]
  sizeCharts: SizeChartIn[]
  policies: { delivery: string | null; returns: string | null; ordering: string | null }
  stage: CaptureStage
}

export const imageRef = (id: number) => `img_${id}`
export const factRef = (id: number) => `fact_${id}`
export const answerRef = (id: number) => `ans_${id}`
export const questionRef = (id: number) => `q_${id}`
export const productRef = (id: number) => `product_${id}`
/** A value typed on the product form, e.g. pf_fabric. It can be cited and replaced like a fact. */
export const formRef = (field: string) => `pf_${field}`
const formValues = (s: Pick<CaptureState, 'product'>): [string, string][] =>
  Object.entries(s.product).filter(([, v]) => v !== null && v !== '').map(([k, v]) => [k, String(v)])

/** Fields the product form already has. A confirmed fact on one of these also fills the product column on review. */
export const PRODUCT_COLUMNS: Record<string, 'publicName' | 'publicDescription' | 'colours' | 'sizes' | 'fabric' | 'care' | 'fitNote'> = {
  name: 'publicName', public_name: 'publicName', product_name: 'publicName',
  description: 'publicDescription', public_description: 'publicDescription',
  colour: 'colours', colours: 'colours', color: 'colours', colors: 'colours',
  sizes: 'sizes', available_sizes: 'sizes', size_availability: 'sizes', size_range: 'sizes',
  fabric: 'fabric', fabric_composition: 'fabric', material: 'fabric',
  care: 'care', care_instructions: 'care',
  fit: 'fitNote', fit_note: 'fitNote',
}

/** "Fabric composition", "fabricComposition" and "fabric_composition" are one field. */
export function fieldKey(raw: string): string {
  return raw.trim().replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase().replace(/[\s-]+/g, '_').replace(/[^a-z0-9_.]/g, '').replace(/_+/g, '_').replace(/^_|_$/g, '').slice(0, LIMITS.field)
}

/** Image source as a field, e.g. image_source.img_12, so an answer about it can set ProductImage.source. */
export const imageSourceField = (imageId: number) => `image_source.${imageRef(imageId)}`

/** The structured JSON input for prompt 1A. Missing information is null or [], never a made-up default. */
export function buildCaptureInput(s: CaptureState) {
  const qById = new Map(s.questions.map((q) => [q.id, q]))
  return {
    productId: productRef(s.productId),
    shopContext: { description: s.shop.description, market: s.shop.market, language: s.shop.language },
    images: s.images.map((i) => ({ imageId: imageRef(i.id), source: i.source.toLowerCase(), view: i.view, altText: i.alt })),
    productFacts: [
      ...s.facts.map((f) => ({ factId: factRef(f.id), field: f.field, value: f.value, status: f.status, source: f.source, sourceRefs: f.sourceAnswerId ? [answerRef(f.sourceAnswerId)] : [], replacesFactId: f.replacesFactId ? factRef(f.replacesFactId) : null })),
      ...formValues(s).map(([field, value]) => ({ factId: formRef(field), field, value, status: 'recorded_on_product_form', source: 'product_form', sourceRefs: [], replacesFactId: null })),
    ],
    sellerAnswers: s.answers.map((a) => ({
      answerId: answerRef(a.id), questionId: questionRef(a.questionId), field: a.field,
      answer: a.dontKnow ? DONT_KNOW_LABEL : [...a.values.filter((v) => v !== OTHER).map((v) => qById.get(a.questionId)?.options.find((o) => o.value === v)?.label ?? v), ...(a.otherText ? [a.otherText] : [])].join('; '),
    })),
    previousQuestions: s.questions.map((q) => ({ questionId: questionRef(q.id), field: q.field, question: q.question, status: q.status.toLowerCase() })),
    deferredFields: s.deferredFields,
    unknownFields: s.unknownFields,
    availableSizeCharts: s.sizeCharts.map((c) => ({ chartId: `chart_${c.id}`, kind: c.kind.toLowerCase(), provenance: c.provenance.toLowerCase(), unit: c.unit, variant: c.variant, batch: c.batch, sizes: c.sizes, measurements: c.measurements, missingValues: c.missing })),
    shopPolicies: [
      { policyId: 'policy_delivery', kind: 'delivery', text: s.policies.delivery },
      { policyId: 'policy_returns', kind: 'returns', text: s.policies.returns },
      { policyId: 'policy_ordering', kind: 'ordering', text: s.policies.ordering },
    ].filter((p) => p.text),
    captureStage: s.stage,
  }
}

// ─── Strict output check ─────────────────────────────────────────────────────────────────────────

export type CaptureOption = { value: string; label: string; exclusive: boolean }
export type CaptureQuestionOut = { field: string; question: string; answerType: (typeof ANSWER_TYPES)[number]; options: CaptureOption[]; whyItMatters: string }
export interface CaptureOutput {
  productId: string
  visibleSummary: string
  observations: { field: string; suggestedValue: string; imageIds: string[]; status: 'unconfirmed' }[]
  confirmedFacts: { field: string; value: string; sourceRefs: string[] }[]
  proposedUpdates: { field: string; value: string; sourceAnswerId: string; replacesFactId: string | null }[]
  questions: CaptureQuestionOut[]
  evidenceRequests: { kind: (typeof EVIDENCE_KINDS)[number]; request: string; reason: string }[]
  measurementInstructions: { measurement: string; unit: string; method: (typeof METHODS)[number]; instructions: string }[]
  remainingUnknowns: { field: string; status: (typeof UNKNOWN_STATUSES)[number]; claimToAvoid: string | null }[]
  conflicts: { field: string; sourceRefs: string[]; explanation: string }[]
  nextStep: (typeof NEXT_STEPS)[number]
}

const TOP = ['productId', 'visibleSummary', 'observations', 'confirmedFacts', 'proposedUpdates', 'questions', 'evidenceRequests', 'measurementInstructions', 'remainingUnknowns', 'conflicts', 'nextStep'] as const

/** JSON schema for the providers' structured output (strict: every field required, no extras). */
const s = { type: 'string' }
const sa = { type: 'array', items: s }
const obj = (properties: Record<string, unknown>) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false })
export const CAPTURE_SCHEMA = obj({
  productId: s,
  visibleSummary: s,
  observations: { type: 'array', items: obj({ field: s, suggestedValue: s, imageIds: sa, status: { type: 'string', enum: ['unconfirmed'] } }) },
  confirmedFacts: { type: 'array', items: obj({ field: s, value: s, sourceRefs: sa }) },
  proposedUpdates: { type: 'array', items: obj({ field: s, value: s, sourceAnswerId: s, replacesFactId: { type: ['string', 'null'] } }) },
  questions: { type: 'array', items: obj({ field: s, question: s, answerType: { type: 'string', enum: [...ANSWER_TYPES] }, options: { type: 'array', items: obj({ value: s, label: s, exclusive: { type: 'boolean' } }) }, whyItMatters: s }) },
  evidenceRequests: { type: 'array', items: obj({ kind: { type: 'string', enum: [...EVIDENCE_KINDS] }, request: s, reason: s }) },
  measurementInstructions: { type: 'array', items: obj({ measurement: s, unit: s, method: { type: 'string', enum: [...METHODS] }, instructions: s }) },
  remainingUnknowns: { type: 'array', items: obj({ field: s, status: { type: 'string', enum: [...UNKNOWN_STATUSES] }, claimToAvoid: { type: ['string', 'null'] } }) },
  conflicts: { type: 'array', items: obj({ field: s, sourceRefs: sa, explanation: s }) },
  nextStep: { type: 'string', enum: [...NEXT_STEPS] },
})

export type CheckResult<T> = { ok: true; value: T } | { ok: false; errors: string[] }

type Ctx = { productId: number; imageIds: Set<string>; factIds: Set<string>; answerIds: Set<string>; stage: CaptureStage }
export function outputContext(s: CaptureState): Ctx {
  return {
    productId: s.productId,
    imageIds: new Set(s.images.map((i) => imageRef(i.id))),
    factIds: new Set([...s.facts.map((f) => factRef(f.id)), ...formValues(s).map(([field]) => formRef(field))]),
    answerIds: new Set(s.answers.map((a) => answerRef(a.id))),
    stage: s.stage,
  }
}

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/

/** Parse and check a 1A reply. Any problem refuses the whole reply. */
export function checkCaptureOutput(rawText: string, ctx: Ctx): CheckResult<CaptureOutput> {
  let raw: unknown
  try {
    raw = JSON.parse(rawText)
  } catch {
    return { ok: false, errors: ['The reply is not valid JSON.'] }
  }
  const errors: string[] = []
  const err = (m: string) => { if (errors.length < 30) errors.push(m) }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return { ok: false, errors: ['The reply is not a JSON object.'] }
  const o = raw as Record<string, unknown>
  const keys = Object.keys(o)
  for (const k of TOP) if (!keys.includes(k)) err(`Missing field ${k}.`)
  for (const k of keys) if (!(TOP as readonly string[]).includes(k)) err(`Unexpected field ${k}.`)

  const str = (v: unknown, where: string, max: number, opts: { empty?: boolean } = {}): string => {
    if (typeof v !== 'string') { err(`${where} must be text.`); return '' }
    if (!opts.empty && v.trim() === '') err(`${where} is empty.`)
    if (v.length > max) err(`${where} is longer than ${max} characters.`)
    if (CONTROL.test(v)) err(`${where} has control characters.`)
    return v.trim()
  }
  const strOrNull = (v: unknown, where: string, max: number): string | null => (v === null ? null : str(v, where, max))
  const field = (v: unknown, where: string): string => {
    const t = str(v, where, LIMITS.field * 2)
    if (t && !fieldKey(t)) err(`${where} is not a usable field name.`)
    return t
  }
  const list = (v: unknown, where: string, max: number): Record<string, unknown>[] => {
    if (!Array.isArray(v)) { err(`${where} must be a list.`); return [] }
    if (v.length > max) err(`${where} has more than ${max} items.`)
    return v.map((x, i) => {
      if (typeof x !== 'object' || x === null || Array.isArray(x)) { err(`${where}[${i}] must be an object.`); return {} }
      return x as Record<string, unknown>
    })
  }
  const exact = (x: Record<string, unknown>, where: string, ks: string[]) => {
    for (const k of ks) if (!(k in x)) err(`${where} is missing ${k}.`)
    for (const k of Object.keys(x)) if (!ks.includes(k)) err(`${where} has unexpected field ${k}.`)
  }
  const refs = (v: unknown, where: string, allowed: Set<string>, opts: { nonEmpty?: boolean } = {}): string[] => {
    if (!Array.isArray(v)) { err(`${where} must be a list.`); return [] }
    if (opts.nonEmpty && v.length === 0) err(`${where} must name at least one supplied id.`)
    return v.map((r, i) => {
      if (typeof r !== 'string' || !allowed.has(r)) err(`${where}[${i}] is not a supplied id: ${JSON.stringify(r).slice(0, 40)}.`)
      return String(r)
    })
  }
  const oneOf = <T extends string>(v: unknown, where: string, values: readonly T[]): T => {
    if (typeof v !== 'string' || !(values as readonly string[]).includes(v)) err(`${where} must be one of ${values.join(', ')}.`)
    return v as T
  }

  if (o.productId !== productRef(ctx.productId)) err('productId is not the supplied productId.')
  const visibleSummary = str(o.visibleSummary, 'visibleSummary', LIMITS.text)
  const anyRef = new Set([...ctx.factIds, ...ctx.answerIds])
  const everyRef = new Set([...anyRef, ...ctx.imageIds])

  const observations = list(o.observations, 'observations', LIMITS.observations).map((x, i) => {
    const w = `observations[${i}]`
    exact(x, w, ['field', 'suggestedValue', 'imageIds', 'status'])
    if (x.status !== 'unconfirmed') err(`${w}.status must be unconfirmed.`)
    return { field: field(x.field, `${w}.field`), suggestedValue: str(x.suggestedValue, `${w}.suggestedValue`, LIMITS.value), imageIds: refs(x.imageIds, `${w}.imageIds`, ctx.imageIds, { nonEmpty: true }), status: 'unconfirmed' as const }
  })
  const confirmedFacts = list(o.confirmedFacts, 'confirmedFacts', LIMITS.facts).map((x, i) => {
    const w = `confirmedFacts[${i}]`
    exact(x, w, ['field', 'value', 'sourceRefs'])
    return { field: field(x.field, `${w}.field`), value: str(x.value, `${w}.value`, LIMITS.value), sourceRefs: refs(x.sourceRefs, `${w}.sourceRefs`, anyRef, { nonEmpty: true }) }
  })
  const proposedUpdates = list(o.proposedUpdates, 'proposedUpdates', LIMITS.updates).map((x, i) => {
    const w = `proposedUpdates[${i}]`
    exact(x, w, ['field', 'value', 'sourceAnswerId', 'replacesFactId'])
    if (typeof x.sourceAnswerId !== 'string' || !ctx.answerIds.has(x.sourceAnswerId)) err(`${w}.sourceAnswerId is not a supplied answer id.`)
    if (x.replacesFactId !== null && (typeof x.replacesFactId !== 'string' || !ctx.factIds.has(x.replacesFactId))) err(`${w}.replacesFactId is not a supplied fact id.`)
    return { field: field(x.field, `${w}.field`), value: str(x.value, `${w}.value`, LIMITS.value), sourceAnswerId: String(x.sourceAnswerId), replacesFactId: (x.replacesFactId as string | null) ?? null }
  })
  const questions = list(o.questions, 'questions', LIMITS.questions).map((x, i) => {
    const w = `questions[${i}]`
    exact(x, w, ['field', 'question', 'answerType', 'options', 'whyItMatters'])
    const answerType = oneOf(x.answerType, `${w}.answerType`, ANSWER_TYPES)
    const options = list(x.options, `${w}.options`, LIMITS.options).map((op, j) => {
      exact(op, `${w}.options[${j}]`, ['value', 'label', 'exclusive'])
      if (typeof op.exclusive !== 'boolean') err(`${w}.options[${j}].exclusive must be true or false.`)
      return { value: str(op.value, `${w}.options[${j}].value`, LIMITS.short), label: str(op.label, `${w}.options[${j}].label`, LIMITS.short), exclusive: op.exclusive === true }
    })
    if (answerType === 'text' && options.length > 0) err(`${w}: a text question must have no options.`)
    if (answerType !== 'text' && options.length === 0) err(`${w}: a choice question needs options.`)
    if (new Set(options.map((op) => op.value)).size !== options.length) err(`${w}: option values repeat.`)
    return { field: field(x.field, `${w}.field`), question: str(x.question, `${w}.question`, 300), answerType, options, whyItMatters: str(x.whyItMatters, `${w}.whyItMatters`, LIMITS.short) }
  })
  const evidenceRequests = list(o.evidenceRequests, 'evidenceRequests', LIMITS.evidence).map((x, i) => {
    const w = `evidenceRequests[${i}]`
    exact(x, w, ['kind', 'request', 'reason'])
    return { kind: oneOf(x.kind, `${w}.kind`, EVIDENCE_KINDS), request: str(x.request, `${w}.request`, 300), reason: str(x.reason, `${w}.reason`, LIMITS.short) }
  })
  const measurementInstructions = list(o.measurementInstructions, 'measurementInstructions', LIMITS.instructions).map((x, i) => {
    const w = `measurementInstructions[${i}]`
    exact(x, w, ['measurement', 'unit', 'method', 'instructions'])
    return { measurement: str(x.measurement, `${w}.measurement`, 80), unit: str(x.unit, `${w}.unit`, 10), method: oneOf(x.method, `${w}.method`, METHODS), instructions: str(x.instructions, `${w}.instructions`, LIMITS.text) }
  })
  if (ctx.stage !== 'measurements' && measurementInstructions.length > 0) err('measurementInstructions must be empty outside the measurements step.')
  const remainingUnknowns = list(o.remainingUnknowns, 'remainingUnknowns', LIMITS.unknowns).map((x, i) => {
    const w = `remainingUnknowns[${i}]`
    exact(x, w, ['field', 'status', 'claimToAvoid'])
    return { field: field(x.field, `${w}.field`), status: oneOf(x.status, `${w}.status`, UNKNOWN_STATUSES), claimToAvoid: strOrNull(x.claimToAvoid, `${w}.claimToAvoid`, LIMITS.short) }
  })
  const conflicts = list(o.conflicts, 'conflicts', LIMITS.conflicts).map((x, i) => {
    const w = `conflicts[${i}]`
    exact(x, w, ['field', 'sourceRefs', 'explanation'])
    return { field: field(x.field, `${w}.field`), sourceRefs: refs(x.sourceRefs, `${w}.sourceRefs`, everyRef, { nonEmpty: true }), explanation: str(x.explanation, `${w}.explanation`, LIMITS.text) }
  })
  const nextStep = oneOf(o.nextStep, 'nextStep', NEXT_STEPS)
  if (errors.length > 0) return { ok: false, errors }
  return { ok: true, value: { productId: o.productId as string, visibleSummary, observations, confirmedFacts, proposedUpdates, questions, evidenceRequests, measurementInstructions, remainingUnknowns, conflicts, nextStep } }
}

// ─── After a valid reply: the application's own guards ─────────────────────────────────────────────

const NONE_OR_DONT_KNOW = /^(none|no(ne)? of (these|the above)|i don[’']?t know( yet)?|don[’']?t know|not sure|unknown)$/i
const OTHER_LIKE = /^other\b/i

/**
 * Exclusive choices are enforced, and every choice question offers "Other — please describe" and "I don’t know yet",
 * whatever the model sent (the model's own versions are replaced by the application's).
 */
export function normaliseOptions(q: CaptureQuestionOut): CaptureOption[] {
  if (q.answerType === 'text') return []
  const kept = q.options
    .filter((o) => !OTHER_LIKE.test(o.label) && !/^i don[’']?t know/i.test(o.label) && !/^don[’']?t know|not sure|unknown$/i.test(o.label))
    .map((o) => ({ ...o, exclusive: o.exclusive || NONE_OR_DONT_KNOW.test(o.label) || NONE_OR_DONT_KNOW.test(o.value) }))
  return [...kept, { value: OTHER, label: OTHER_LABEL, exclusive: false }, { value: DONT_KNOW, label: DONT_KNOW_LABEL, exclusive: true }]
}

/**
 * AC03: a question about a field that is already confirmed, deferred or answered "I don’t know yet" is dropped, unless
 * the same reply lists a conflict on that field (new evidence that makes clarification useful) or a newer photo was
 * added after the field was deferred. A question whose text was already asked and answered is dropped too.
 */
export function dropRepeats(
  out: CaptureOutput,
  s: Pick<CaptureState, 'facts' | 'deferredFields' | 'unknownFields' | 'questions' | 'answers'>,
  opts: { newEvidenceFields?: Set<string> } = {},
): { kept: CaptureQuestionOut[]; dropped: { question: string; why: string }[] } {
  const confirmed = new Set(s.facts.map((f) => fieldKey(f.field)))
  const deferred = new Set(s.deferredFields.map(fieldKey))
  const unknown = new Set(s.unknownFields.map(fieldKey))
  const conflicted = new Set(out.conflicts.map((c) => fieldKey(c.field)))
  const fresh = opts.newEvidenceFields ?? new Set<string>()
  const answeredQ = new Set(s.answers.map((a) => a.questionId))
  const askedText = new Set(s.questions.filter((q) => answeredQ.has(q.id)).map((q) => q.question.trim().toLowerCase()))
  const kept: CaptureQuestionOut[] = []
  const dropped: { question: string; why: string }[] = []
  const seen = new Set<string>()
  for (const q of out.questions) {
    const k = fieldKey(q.field)
    const reopen = conflicted.has(k) || fresh.has(k)
    let why: string | null = null
    if (askedText.has(q.question.trim().toLowerCase())) why = 'already answered'
    else if (!reopen && confirmed.has(k)) why = 'already confirmed'
    else if (!reopen && deferred.has(k)) why = 'deferred'
    else if (!reopen && unknown.has(k)) why = 'answered I don’t know yet'
    else if (seen.has(q.question.trim().toLowerCase())) why = 'asked twice in one round'
    if (why) dropped.push({ question: q.question, why })
    else { kept.push(q); seen.add(q.question.trim().toLowerCase()) }
  }
  return { kept, dropped }
}

/** Evidence the owner already said will come later is not asked for again (AC07). */
export function dropDeferredEvidence<T extends { kind: string }>(requests: T[], deferredFields: string[]): T[] {
  const d = new Set(deferredFields.map(fieldKey))
  return requests.filter((r) => !d.has(`evidence.${r.kind}`) && !(r.kind === 'size_chart' && d.has('measurements')))
}

// ─── Answers ──────────────────────────────────────────────────────────────────────────────────────

export type AnswerIn = { values: string[]; otherText: string | null }
/** Check one answer against its question. Returns an error message, or null when it is fine. */
export function answerProblem(q: { answerType: string; options: CaptureOption[] }, a: AnswerIn): string | null {
  const other = a.otherText?.trim() ?? ''
  if (other.length > LIMITS.value) return `The answer is too long (at most ${LIMITS.value} characters).`
  if (CONTROL.test(other)) return 'The answer has characters that are not allowed.'
  if (q.answerType === 'text') {
    if (a.values.length === 1 && a.values[0] === DONT_KNOW) return other ? 'Choose “I don’t know yet” or type an answer, not both.' : null
    if (a.values.length > 0) return 'Type the answer for this question.'
    return other ? null : 'Type an answer, or choose “I don’t know yet”.'
  }
  if (a.values.length === 0) return 'Choose an answer.'
  if (new Set(a.values).size !== a.values.length) return 'An answer is chosen twice.'
  const byValue = new Map(q.options.map((o) => [o.value, o]))
  for (const v of a.values) if (!byValue.has(v)) return 'That answer is not one of the choices.'
  if (q.answerType === 'single_select' && a.values.length > 1) return 'Choose one answer.'
  if (a.values.length > 1 && a.values.some((v) => byValue.get(v)!.exclusive)) return `“${a.values.map((v) => byValue.get(v)!).find((o) => o.exclusive)!.label}” cannot be combined with other answers.`
  if (a.values.includes(OTHER) && !other) return 'Describe the other answer.'
  if (!a.values.includes(OTHER) && other) return 'Choose “Other — please describe” to add your own words.'
  return null
}
