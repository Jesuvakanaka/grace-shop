// ZP-1129: the selling profile from prompt 1B. Pure: the input contract, the strict reply check, and the plain profile
// the content writers already read (buyers, reasons, doubts, occasions). Safe in the browser.
//
// Ids the model may cite: confirmed facts fact_<ProductFact.id> or pf_<product field> (a value the owner typed on the
// product form) or chart_<id> (a size chart); policies policy_<kind>; customer evidence enq_<id> and sales_90d;
// market context market; owner positioning owner_audience. A reply naming anything else is refused whole.
import { cleanProfile, type SellingProfile } from './profile-model'

export const LANGUAGE_DEFAULT = null

export interface ProfileFactIn { id: string; field: string; value: string; source: string }
export interface ProfileInputParts {
  productId: number
  shop: { description: string | null; market: string | null; language: string | null; voice: string | null }
  facts: ProfileFactIn[]
  observations: { field: string; suggestedValue: string; imageIds: string[] }[]
  unknowns: { field: string; status: string; claimToAvoid: string | null }[]
  policies: { id: string; kind: string; text: string }[]
  customerEvidence: { id: string; kind: string; summary: string }[]
  marketContext: { id: string; text: string }[]
  ownerPositioning: { id: string; text: string }[]
  previousProfile: ProfileOutput | null
}

export function buildProfileInput(p: ProfileInputParts) {
  return {
    productId: `product_${p.productId}`,
    shopContext: p.shop,
    confirmedProductFacts: p.facts.map((f) => ({ factId: f.id, field: f.field, value: f.value, source: f.source })),
    unconfirmedObservations: p.observations,
    knownUnknowns: p.unknowns,
    shopPolicies: p.policies.map((x) => ({ policyId: x.id, kind: x.kind, text: x.text })),
    customerEvidence: p.customerEvidence.map((x) => ({ evidenceId: x.id, kind: x.kind, summary: x.summary })),
    marketContext: p.marketContext.map((x) => ({ contextId: x.id, text: x.text })),
    ownerPositioning: p.ownerPositioning.map((x) => ({ positioningId: x.id, text: x.text })),
    previousProfile: p.previousProfile,
  }
}

export const EVIDENCE_STATUSES = ['hypothesis', 'observed_in_supplied_customer_evidence'] as const
export type EvidenceStatus = (typeof EVIDENCE_STATUSES)[number]
export interface ProfileOutput {
  productId: string
  buyers: { who: string; moment: string; whyRelevant: string; evidenceStatus: EvidenceStatus; sourceRefs: string[] }[]
  reasons: { reason: string; factIds: string[] }[]
  doubts: { doubt: string; answer: string | null; sourceRefs: string[]; needsOwnerAnswer: boolean }[]
  occasions: { occasion: string; whyRelevant: string; condition: string | null; evidenceStatus: EvidenceStatus; sourceRefs: string[] }[]
  positioning: { angle: string; evidenceStatus: 'hypothesis'; factIds: string[] } | null
  questionsForOwner: { field: string; question: string; whyItMatters: string }[]
  limitations: string[]
}

const s = { type: 'string' }
const sa = { type: 'array', items: s }
const obj = (properties: Record<string, unknown>) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false })
const status = { type: 'string', enum: [...EVIDENCE_STATUSES] }
export const PROFILE_SCHEMA = obj({
  productId: s,
  buyers: { type: 'array', items: obj({ who: s, moment: s, whyRelevant: s, evidenceStatus: status, sourceRefs: sa }) },
  reasons: { type: 'array', items: obj({ reason: s, factIds: sa }) },
  doubts: { type: 'array', items: obj({ doubt: s, answer: { type: ['string', 'null'] }, sourceRefs: sa, needsOwnerAnswer: { type: 'boolean' } }) },
  occasions: { type: 'array', items: obj({ occasion: s, whyRelevant: s, condition: { type: ['string', 'null'] }, evidenceStatus: status, sourceRefs: sa }) },
  positioning: { anyOf: [obj({ angle: s, evidenceStatus: { type: 'string', enum: ['hypothesis'] }, factIds: sa }), { type: 'null' }] },
  questionsForOwner: { type: 'array', items: obj({ field: s, question: s, whyItMatters: s }) },
  limitations: sa,
})

const TOP = ['productId', 'buyers', 'reasons', 'doubts', 'occasions', 'positioning', 'questionsForOwner', 'limitations'] as const
export const PROFILE_OUT_LIMITS = { buyers: 3, reasons: 3, doubts: 4, occasions: 4, questions: 10, limitations: 10, text: 400 } as const
/** A reusable profile never carries a price, a discount or a stock count (prompt 1B, BOUNDARIES). */
const MONEY = /(?:[$£€]\s?\d|\b\d+(?:[.,]\d+)?\s?(?:usd|dollars?|zwl|rand|zar)\b|\b\d+\s?%\s?off\b|\bonly \d+ left\b|\b\d+ in stock\b)/i
const ASK = /ask the owner/i

export type ProfileCtx = { productId: number; factIds: Set<string>; policyIds: Set<string>; evidenceIds: Set<string>; otherIds: Set<string> }
export function profileContext(p: ProfileInputParts): ProfileCtx {
  return {
    productId: p.productId,
    factIds: new Set(p.facts.map((f) => f.id)),
    policyIds: new Set(p.policies.map((x) => x.id)),
    evidenceIds: new Set(p.customerEvidence.map((x) => x.id)),
    otherIds: new Set([...p.marketContext.map((x) => x.id), ...p.ownerPositioning.map((x) => x.id)]),
  }
}

export function checkProfileOutput(rawText: string, ctx: ProfileCtx): { ok: true; value: ProfileOutput } | { ok: false; errors: string[] } {
  let raw: unknown
  try { raw = JSON.parse(rawText) } catch { return { ok: false, errors: ['The reply is not valid JSON.'] } }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return { ok: false, errors: ['The reply is not a JSON object.'] }
  const errors: string[] = []
  const err = (m: string) => { if (errors.length < 30) errors.push(m) }
  const o = raw as Record<string, unknown>
  for (const k of TOP) if (!(k in o)) err(`Missing field ${k}.`)
  for (const k of Object.keys(o)) if (!(TOP as readonly string[]).includes(k)) err(`Unexpected field ${k}.`)
  const all = new Set([...ctx.factIds, ...ctx.policyIds, ...ctx.evidenceIds, ...ctx.otherIds])
  const factOrPolicy = new Set([...ctx.factIds, ...ctx.policyIds])

  const text = (v: unknown, w: string, opts: { nullable?: boolean } = {}): string | null => {
    if (v === null && opts.nullable) return null
    if (typeof v !== 'string' || !v.trim()) { err(`${w} must be text.`); return '' }
    if (v.length > PROFILE_OUT_LIMITS.text) err(`${w} is too long.`)
    if (MONEY.test(v)) err(`${w} mentions a price, discount or stock level.`)
    return v.trim()
  }
  const list = (v: unknown, w: string, max: number): Record<string, unknown>[] => {
    if (!Array.isArray(v)) { err(`${w} must be a list.`); return [] }
    if (v.length > max) err(`${w} has more than ${max} items.`)
    return v.map((x, i) => (typeof x === 'object' && x !== null && !Array.isArray(x) ? (x as Record<string, unknown>) : (err(`${w}[${i}] must be an object.`), {})))
  }
  const exact = (x: Record<string, unknown>, w: string, ks: string[]) => {
    for (const k of ks) if (!(k in x)) err(`${w} is missing ${k}.`)
    for (const k of Object.keys(x)) if (!ks.includes(k)) err(`${w} has unexpected field ${k}.`)
  }
  const refs = (v: unknown, w: string, allowed: Set<string>, nonEmpty = false): string[] => {
    if (!Array.isArray(v)) { err(`${w} must be a list.`); return [] }
    if (nonEmpty && v.length === 0) err(`${w} must cite at least one supplied id.`)
    return v.map((r, i) => { if (typeof r !== 'string' || !allowed.has(r)) err(`${w}[${i}] is not a supplied id: ${JSON.stringify(r).slice(0, 40)}.`); return String(r) })
  }
  const evidence = (v: unknown, w: string, sourceRefs: string[]): EvidenceStatus => {
    if (!(EVIDENCE_STATUSES as readonly unknown[]).includes(v)) err(`${w}.evidenceStatus must be hypothesis or observed_in_supplied_customer_evidence.`)
    if (v === 'observed_in_supplied_customer_evidence' && !sourceRefs.some((r) => ctx.evidenceIds.has(r))) err(`${w} says observed but cites no customer evidence.`)
    return v as EvidenceStatus
  }

  if (o.productId !== `product_${ctx.productId}`) err('productId is not the supplied productId.')
  const buyers = list(o.buyers, 'buyers', PROFILE_OUT_LIMITS.buyers).map((x, i) => {
    const w = `buyers[${i}]`
    exact(x, w, ['who', 'moment', 'whyRelevant', 'evidenceStatus', 'sourceRefs'])
    const sourceRefs = refs(x.sourceRefs, `${w}.sourceRefs`, all)
    return { who: text(x.who, `${w}.who`)!, moment: text(x.moment, `${w}.moment`)!, whyRelevant: text(x.whyRelevant, `${w}.whyRelevant`)!, evidenceStatus: evidence(x.evidenceStatus, w, sourceRefs), sourceRefs }
  })
  const reasons = list(o.reasons, 'reasons', PROFILE_OUT_LIMITS.reasons).map((x, i) => {
    const w = `reasons[${i}]`
    exact(x, w, ['reason', 'factIds'])
    return { reason: text(x.reason, `${w}.reason`)!, factIds: refs(x.factIds, `${w}.factIds`, ctx.factIds, true) }
  })
  const doubts = list(o.doubts, 'doubts', PROFILE_OUT_LIMITS.doubts).map((x, i) => {
    const w = `doubts[${i}]`
    exact(x, w, ['doubt', 'answer', 'sourceRefs', 'needsOwnerAnswer'])
    const answer = text(x.answer, `${w}.answer`, { nullable: true })
    const sourceRefs = refs(x.sourceRefs, `${w}.sourceRefs`, factOrPolicy)
    if (typeof x.needsOwnerAnswer !== 'boolean') err(`${w}.needsOwnerAnswer must be true or false.`)
    if (answer === null && x.needsOwnerAnswer !== true) err(`${w}: a missing answer needs the owner.`)
    if (answer !== null && sourceRefs.length === 0) err(`${w}: an answer must cite the fact or policy it rests on.`)
    if (answer !== null && ASK.test(answer)) err(`${w}.answer must not say ASK THE OWNER.`)
    return { doubt: text(x.doubt, `${w}.doubt`)!, answer, sourceRefs, needsOwnerAnswer: x.needsOwnerAnswer === true }
  })
  const occasions = list(o.occasions, 'occasions', PROFILE_OUT_LIMITS.occasions).map((x, i) => {
    const w = `occasions[${i}]`
    exact(x, w, ['occasion', 'whyRelevant', 'condition', 'evidenceStatus', 'sourceRefs'])
    const sourceRefs = refs(x.sourceRefs, `${w}.sourceRefs`, all)
    return { occasion: text(x.occasion, `${w}.occasion`)!, whyRelevant: text(x.whyRelevant, `${w}.whyRelevant`)!, condition: text(x.condition, `${w}.condition`, { nullable: true }), evidenceStatus: evidence(x.evidenceStatus, w, sourceRefs), sourceRefs }
  })
  let positioning: ProfileOutput['positioning'] = null
  if (o.positioning !== null && o.positioning !== undefined) {
    if (typeof o.positioning !== 'object' || Array.isArray(o.positioning)) err('positioning must be an object or null.')
    else {
      const x = o.positioning as Record<string, unknown>
      exact(x, 'positioning', ['angle', 'evidenceStatus', 'factIds'])
      if (x.evidenceStatus !== 'hypothesis') err('positioning.evidenceStatus must be hypothesis.')
      positioning = { angle: text(x.angle, 'positioning.angle')!, evidenceStatus: 'hypothesis', factIds: refs(x.factIds, 'positioning.factIds', ctx.factIds, true) }
    }
  }
  const questionsForOwner = list(o.questionsForOwner, 'questionsForOwner', PROFILE_OUT_LIMITS.questions).map((x, i) => {
    const w = `questionsForOwner[${i}]`
    exact(x, w, ['field', 'question', 'whyItMatters'])
    return { field: text(x.field, `${w}.field`)!, question: text(x.question, `${w}.question`)!, whyItMatters: text(x.whyItMatters, `${w}.whyItMatters`)! }
  })
  const limitations = Array.isArray(o.limitations) ? o.limitations.slice(0, PROFILE_OUT_LIMITS.limitations + 1).map((l, i) => text(l, `limitations[${i}]`)!) : (err('limitations must be a list.'), [])
  if (Array.isArray(o.limitations) && o.limitations.length > PROFILE_OUT_LIMITS.limitations) err('limitations has too many items.')
  if (errors.length) return { ok: false, errors }
  return { ok: true, value: { productId: o.productId as string, buyers, reasons, doubts, occasions, positioning, questionsForOwner, limitations } }
}

/**
 * The plain profile every content writer already reads. A reason's "fact" is the confirmed values it cites, so the
 * writers only ever see confirmed facts behind a reason. Hypotheses stay labelled in the details.
 */
export function toPlainProfile(out: ProfileOutput, facts: ProfileFactIn[]): SellingProfile {
  const byId = new Map(facts.map((f) => [f.id, f]))
  return cleanProfile({
    buyers: out.buyers.map((b) => ({ who: b.who, moment: b.moment })),
    reasons: out.reasons.map((r) => ({ reason: r.reason, fact: r.factIds.map((id) => byId.get(id)?.value).filter(Boolean).join('; ') })),
    doubts: out.doubts.map((d) => ({ doubt: d.doubt, answer: d.answer })),
    occasions: out.occasions.map((o) => o.occasion),
  })
}

/** The facts a profile was written from, as { field: value }, to tell later which ones changed (AC14). */
export const factSnapshot = (facts: ProfileFactIn[]): Record<string, string> => Object.fromEntries(facts.map((f) => [f.field, f.value]))
export function changedFields(before: Record<string, string> | null, now: Record<string, string>): string[] {
  if (!before) return []
  const keys = new Set([...Object.keys(before), ...Object.keys(now)])
  return [...keys].filter((k) => before[k] !== now[k]).sort()
}
