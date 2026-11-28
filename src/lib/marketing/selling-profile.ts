// VYRA Marketing hub: the selling profile of a product (who buys it, why, what stops them). Server only
// for the database functions; the types and cleanProfile are pure.
// ZP-1129: written by prompt 1B from confirmed product facts only. The checked reply is kept in `details` (hypotheses
// labelled, fact ids cited); the plain profile the content writers read is derived from it. Every write and edit is
// kept as a version. When the facts change later, the profile is flagged for review and never changed by itself.
import type { MarketingSellingProfile } from '@prisma/client'
import { aiStatus } from '@/lib/ai/config'
import { PROFILE_PROMPT_VERSION, PROFILE_SYSTEM_PROMPT } from '@/lib/ai/prompts/selling-profile-1b'
import { fieldKey } from '@/lib/products/capture-model'
import type { StoredOutput } from '@/lib/products/capture'
import { WebsiteError } from '@/lib/website/http'
import { writeAudit, type Db } from './audit'
import { getSettings } from './settings'
import { readAudienceNotes, readConfirmations } from './shop-truth'
import { asObject, onlyKeys } from './validate'
import type { AiAnswer, AiCall } from './ai/call'
import { ASK, PROFILE_LIMITS, cleanProfile, type SellingProfile } from './profile-model'
import {
  PROFILE_SCHEMA, buildProfileInput, changedFields, checkProfileOutput, factSnapshot, profileContext, toPlainProfile,
  type ProfileFactIn, type ProfileInputParts, type ProfileOutput,
} from './profile-1b'

export * from './profile-model'

/** A gap the owner can close on the product itself: the link opens Edit Product on that field (AC10). */
export type ProfileGap = { field: string; question: string; whyItMatters: string | null; href: string }

export type SellingProfileDto = SellingProfile & {
  productId: number; aiGenerated: boolean; updatedBy: string | null; updatedAt: Date
  /** ZP-1106 (MM-01-AC3) */ confirmedBy: string | null; confirmedAt: Date | null
  /** ZP-1129 */ details: ProfileOutput | null; promptVersion: string | null
  review: { needed: boolean; changedFields: string[] }
  gaps: ProfileGap[]
  versions: number
}

export const productFieldHref = (productId: number, field: string) => `/products?edit=${productId}&field=${encodeURIComponent(fieldKey(field) || field)}`

const PRODUCT_FORM: { column: 'publicName' | 'publicDescription' | 'colours' | 'sizes' | 'fabric' | 'care' | 'fitNote'; field: string }[] = [
  { column: 'publicName', field: 'name' }, { column: 'publicDescription', field: 'description' }, { column: 'colours', field: 'colours' },
  { column: 'sizes', field: 'sizes' }, { column: 'fabric', field: 'fabric' }, { column: 'care', field: 'care' }, { column: 'fitNote', field: 'fit' },
]
const COLUMN_FIELDS: Record<string, string> = { public_name: 'name', name: 'name', product_name: 'name', description: 'description', public_description: 'description', colour: 'colours', colours: 'colours', color: 'colours', colors: 'colours', sizes: 'sizes', available_sizes: 'sizes', size_availability: 'sizes', size_range: 'sizes', fabric: 'fabric', fabric_composition: 'fabric', material: 'fabric', care: 'care', care_instructions: 'care', fit: 'fit', fit_note: 'fit' }

/**
 * Everything prompt 1B is given, read fresh. Confirmed facts are the owner's reviewed facts, size charts, and the
 * values typed on the product form. A product written by the AI listing step (ZP-1100) has form values the AI wrote
 * from photos: those go in as unconfirmed observations unless a reviewed fact backs them.
 */
export async function loadProfileInput(db: Db, productId: number): Promise<ProfileInputParts> {
  const p = await db.product.findUnique({ where: { id: productId }, include: { captureDraft: { select: { id: true } }, category: { select: { name: true } } } })
  if (!p) throw new WebsiteError(404, 'Product not found')
  const since = new Date(Date.now() - 90 * 86_400_000)
  const [facts, charts, capture, settings, enquiries, sold, existing] = await Promise.all([
    db.productFact.findMany({ where: { productId, status: 'CONFIRMED' }, orderBy: { id: 'asc' } }),
    db.productSizeChart.findMany({ where: { productId }, orderBy: { id: 'asc' } }),
    db.productCapture.findUnique({ where: { productId } }),
    getSettings(db),
    db.marketingEnquiry.findMany({ where: { productIds: { array_contains: [productId] } }, orderBy: { id: 'desc' }, take: 10, select: { id: true, message: true, status: true } }),
    db.saleItem.aggregate({ where: { productId, sale: { saleDate: { gte: since } } }, _sum: { quantity: true } }),
    db.marketingSellingProfile.findUnique({ where: { productId } }),
  ])
  const confirmed = readConfirmations(settings.confirmations)
  const covered = new Set(facts.map((f) => COLUMN_FIELDS[f.field] ?? f.field))
  const aiListing = Boolean(p.captureDraft)
  const factsIn: ProfileFactIn[] = facts.map((f) => ({ id: `fact_${f.id}`, field: f.field, value: f.value, source: f.source === 'SELLER_ANSWER' ? 'seller answer, reviewed' : 'typed by the owner' }))
  const observations: ProfileInputParts['observations'] = ((capture?.lastOutput as StoredOutput | null)?.observations ?? []).map((o) => ({ field: o.field, suggestedValue: o.suggestedValue, imageIds: o.imageIds }))
  for (const { column, field } of PRODUCT_FORM) {
    const v = p[column]?.trim()
    if (!v || covered.has(field)) continue
    if (aiListing) observations.push({ field, suggestedValue: v, imageIds: [] })
    else factsIn.push({ id: `pf_${field}`, field, value: v, source: 'product form' })
  }
  if (p.category?.name && !covered.has('category')) factsIn.push({ id: 'pf_category', field: 'category', value: p.category.name, source: 'product form' })
  for (const c of charts) {
    const rows = (c.rows as { size: string; values: Record<string, number | null> }[]) ?? []
    const points = (c.points as { key: string; name: string }[]) ?? []
    const missing = rows.reduce((n, r) => n + points.filter((pt) => r.values?.[pt.key] == null).length, 0)
    factsIn.push({ id: `chart_${c.id}`, field: 'size_chart', value: `${c.kind === 'GARMENT' ? 'Garment' : 'Body'} measurements (${c.provenance === 'SELLER_MEASURED' ? 'measured by the seller' : 'from the supplier'}, ${c.unit}) for sizes ${rows.map((r) => r.size).join(', ')}: ${points.map((pt) => pt.name).join(', ')}${missing ? `; ${missing} values not measured yet` : ''}`, source: 'size chart' })
  }
  const unknowns = [
    ...(capture?.unknownFields ?? []).map((f) => ({ field: f, status: 'unknown', claimToAvoid: null })),
    ...(capture?.deferredFields ?? []).map((f) => ({ field: f, status: 'deferred', claimToAvoid: null })),
    ...((capture?.lastOutput as StoredOutput | null)?.remainingUnknowns ?? []).map((u) => ({ field: u.field, status: u.status, claimToAvoid: u.claimToAvoid })),
  ].filter((u, i, all) => all.findIndex((x) => fieldKey(x.field) === fieldKey(u.field)) === i)
  const policy = (id: string, kind: string, v: string | null) => (v?.trim() ? [{ id, kind, text: v.trim() }] : [])
  const units = sold._sum.quantity ?? 0
  return {
    productId,
    shop: {
      description: confirmed.shopDescription && settings.shopDescription?.trim() ? settings.shopDescription.trim() : null,
      market: confirmed.market && settings.market?.trim() ? settings.market.trim() : null,
      language: null,
      voice: confirmed.brandVoice && settings.brandVoice?.trim() ? settings.brandVoice.trim() : null,
    },
    facts: factsIn,
    observations,
    unknowns,
    policies: [...policy('policy_delivery', 'delivery', settings.policyDelivery), ...policy('policy_returns', 'returns', settings.policyReturns), ...policy('policy_ordering', 'ordering', settings.policyOrdering)],
    // Customer words only, never names or numbers; and a sales count, not a stock level.
    customerEvidence: [
      ...enquiries.filter((e) => e.message?.trim()).map((e) => ({ id: `enq_${e.id}`, kind: 'enquiry', summary: e.message!.replace(/\+?\d[\d\s-]{6,}\d/g, '[number]').replace(/\s+/g, ' ').trim().slice(0, 240) })),
      ...(units > 0 ? [{ id: 'sales_90d', kind: 'sales', summary: `${units} sold in the last 90 days` }] : []),
    ],
    marketContext: confirmed.market && settings.market?.trim() ? [{ id: 'market', text: settings.market.trim() }] : [],
    ownerPositioning: confirmed.audienceNotes ? readAudienceNotes(settings.audienceNotes).map((t, i) => ({ id: i ? `owner_audience_${i + 1}` : 'owner_audience', text: t })) : [],
    previousProfile: (existing?.details as ProfileOutput | null) ?? null,
  }
}

async function versions(db: Db, productId: number) {
  return db.marketingSellingProfileVersion.count({ where: { productId } })
}

/** "garment_measurements" or "fabricStretch" → "Garment measurements" / "Fabric stretch". */
export const fieldLabel = (field: string) => {
  const t = field.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[._]+/g, ' ').trim().toLowerCase()
  return t.charAt(0).toUpperCase() + t.slice(1)
}

async function toDto(db: Db, row: MarketingSellingProfile, current?: ProfileInputParts): Promise<SellingProfileDto> {
  const parts = current ?? (await loadProfileInput(db, row.productId))
  const changed = changedFields(row.factSnapshot as Record<string, string> | null, factSnapshot(parts.facts))
  const details = (row.details as ProfileOutput | null) ?? null
  const covered = new Set(parts.facts.map((f) => fieldKey(COLUMN_FIELDS[f.field] ?? f.field)))
  const gaps: ProfileGap[] = []
  // Something the owner already said will come later is not asked for again (1A rule, applied here too).
  const deferred = new Set(parts.unknowns.filter((u) => u.status === 'deferred').map((u) => fieldKey(u.field)))
  for (const q of details?.questionsForOwner ?? []) {
    if (deferred.has(fieldKey(q.field))) continue
    gaps.push({ field: q.field, question: q.question, whyItMatters: q.whyItMatters, href: productFieldHref(row.productId, q.field) })
  }
  for (const u of parts.unknowns) {
    if (u.status === 'deferred' && /^evidence\./.test(u.field)) continue
    if (covered.has(fieldKey(u.field)) || gaps.some((g) => fieldKey(g.field) === fieldKey(u.field))) continue
    gaps.push({ field: u.field, question: `${fieldLabel(u.field)}: ${u.status === 'deferred' ? 'you said you would add this later.' : 'not known yet.'}`, whyItMatters: u.claimToAvoid ? `Until then, posts will not say “${u.claimToAvoid}”.` : null, href: productFieldHref(row.productId, u.field) })
  }
  return {
    ...cleanProfile(row),
    productId: row.productId,
    aiGenerated: row.aiGenerated,
    updatedBy: row.updatedBy,
    updatedAt: row.updatedAt,
    confirmedBy: row.confirmedBy,
    confirmedAt: row.confirmedAt,
    details,
    promptVersion: row.promptVersion,
    review: { needed: changed.length > 0, changedFields: changed },
    gaps: gaps.slice(0, 12),
    versions: await versions(db, row.productId),
  }
}

export async function getProfile(db: Db, productId: number): Promise<SellingProfileDto | null> {
  const row = await db.marketingSellingProfile.findUnique({ where: { productId } })
  return row ? toDto(db, row) : null
}

/** Profile versions, newest first (owner edits are never lost when the AI writes again). */
export async function listProfileVersions(db: Db, productId: number) {
  return db.marketingSellingProfileVersion.findMany({ where: { productId }, orderBy: { id: 'desc' }, take: 20 })
}

/**
 * Ask prompt 1B for this product's profile and save it as a new version. The previous version (an owner edit too)
 * stays in the history and is given to the model as previousProfile. A reply that fails any check changes nothing.
 * 404 unknown product, 503 no AI key, 502 an unusable reply. `ask` is injectable for tests.
 */
export async function generateProfile(db: Db, productId: number, actor: string, opts: { ask?: (call: AiCall) => Promise<AiAnswer> } = {}): Promise<SellingProfileDto> {
  const parts = await loadProfileInput(db, productId)
  if (!opts.ask && !aiStatus().text) throw new WebsiteError(503, 'AI writing is not set up yet: no AI key is configured.')
  const ask = opts.ask ?? (async (c: AiCall) => (await import('./ai/call')).callJson(c))
  const input = buildProfileInput(parts)
  let answer: AiAnswer
  try {
    answer = await ask({ system: PROFILE_SYSTEM_PROMPT, prompt: JSON.stringify(input), schema: PROFILE_SCHEMA, name: 'selling_profile', maxTokens: 5000, task: 'work out this selling profile' })
  } catch (e) {
    await db.productCaptureRun.create({ data: { productId, prompt: '1B', promptVersion: PROFILE_PROMPT_VERSION, input: input as never, valid: false, errors: [e instanceof Error ? e.message.slice(0, 300) : 'failed'], createdBy: actor } })
    throw new WebsiteError(502, 'The AI could not work out the selling profile. Try again in a moment.')
  }
  const checked = checkProfileOutput(answer.text, profileContext(parts))
  await db.productCaptureRun.create({ data: { productId, prompt: '1B', promptVersion: PROFILE_PROMPT_VERSION, writer: answer.writer, input: input as never, raw: answer.text.slice(0, 200_000), valid: checked.ok, errors: checked.ok ? [] : checked.errors, costCents: answer.costCents, createdBy: actor } })
  if (!checked.ok) throw new WebsiteError(502, 'The AI’s selling profile did not pass the checks, so nothing was changed. Try again in a moment.', { errors: checked.errors.slice(0, 10) })
  const plain = toPlainProfile(checked.value, parts.facts)
  // An AI rewrite is not confirmed by anyone until the owner reads it (MM-01-AC3).
  const data = { ...plain, details: checked.value as never, promptVersion: PROFILE_PROMPT_VERSION, factSnapshot: factSnapshot(parts.facts), aiGenerated: true, updatedBy: actor, confirmedBy: null, confirmedAt: null }
  const row = await db.marketingSellingProfile.upsert({
    where: { productId },
    update: { ...data, aiCostCents: { increment: answer.costCents } },
    create: { productId, ...data, aiCostCents: answer.costCents },
  })
  await db.marketingSellingProfileVersion.create({ data: { productId, kind: 'AI', data: { plain, details: checked.value } as never, promptVersion: PROFILE_PROMPT_VERSION, createdBy: actor } })
  await writeAudit(db, { actor, action: 'profile.ai_write', entity: 'product', entityId: productId, detail: { costCents: answer.costCents, writer: answer.writer, promptVersion: PROFILE_PROMPT_VERSION } })
  return toDto(db, row, parts)
}

/** The owner's corrections. The whole profile is sent; anything malformed is refused, not silently dropped. */
export async function saveProfile(db: Db, productId: number, body: unknown, actor: string): Promise<SellingProfileDto> {
  const o = asObject(body)
  onlyKeys(o, ['buyers', 'reasons', 'doubts', 'occasions'])
  for (const k of ['buyers', 'reasons', 'doubts', 'occasions'] as const) {
    if (!Array.isArray(o[k])) throw new WebsiteError(400, `${k} must be a list.`, { field: k })
    if ((o[k] as unknown[]).length > PROFILE_LIMITS[k]) throw new WebsiteError(400, `At most ${PROFILE_LIMITS[k]} ${k}.`, { field: k })
  }
  const profile = cleanProfile(o)
  const sent = (k: 'buyers' | 'reasons' | 'doubts' | 'occasions') => (o[k] as unknown[]).length
  if (profile.buyers.length !== sent('buyers') || profile.reasons.length !== sent('reasons') || profile.doubts.length !== sent('doubts') || profile.occasions.length !== new Set(o.occasions as unknown[]).size) {
    throw new WebsiteError(400, 'Fill in both boxes on every line, and leave prices out: the shop adds the price itself.')
  }
  const answers = (o.doubts as unknown[]).map((d) => (typeof d === 'object' && d !== null ? (d as Record<string, unknown>).answer : null))
  if (answers.some((a, i) => typeof a === 'string' && a.trim() !== '' && !ASK.test(a) && profile.doubts[i].answer === null)) {
    throw new WebsiteError(400, 'Leave prices out of the answers: the shop adds the price itself.', { field: 'doubts' })
  }
  const parts = await loadProfileInput(db, productId)
  // The owner's own corrections are confirmed by them, now (MM-01-AC3), against the facts as they are now. The AI's
  // details stay as the record of what it suggested; the plain profile the writers read is the owner's.
  const confirmed = { confirmedBy: actor, confirmedAt: new Date(), factSnapshot: factSnapshot(parts.facts) }
  const row = await db.marketingSellingProfile.upsert({
    where: { productId },
    update: { ...profile, aiGenerated: false, updatedBy: actor, ...confirmed },
    create: { productId, ...profile, aiGenerated: false, updatedBy: actor, ...confirmed },
  })
  await db.marketingSellingProfileVersion.create({ data: { productId, kind: 'OWNER_EDIT', data: { plain: profile, details: null } as never, createdBy: actor } })
  await writeAudit(db, { actor, action: 'profile.edit', entity: 'product', entityId: productId, detail: { buyers: profile.buyers.length, reasons: profile.reasons.length, doubts: profile.doubts.length } })
  return toDto(db, row, parts)
}

/**
 * The owner says the profile as it stands (for example the AI's) is right, for the facts as they are now. This also
 * clears a review flag. 404 when there is none yet.
 */
export async function confirmProfile(db: Db, productId: number, actor: string, now: Date = new Date()): Promise<SellingProfileDto> {
  const parts = await loadProfileInput(db, productId)
  const res = await db.marketingSellingProfile.updateMany({ where: { productId }, data: { confirmedBy: actor, confirmedAt: now, factSnapshot: factSnapshot(parts.facts) } })
  if (res.count === 0) throw new WebsiteError(404, 'This product has no selling profile yet.')
  const row = await db.marketingSellingProfile.findUniqueOrThrow({ where: { productId } })
  await db.marketingSellingProfileVersion.create({ data: { productId, kind: 'OWNER_CONFIRM', data: { plain: cleanProfile(row), details: row.details } as never, promptVersion: row.promptVersion, createdBy: actor } })
  await writeAudit(db, { actor, action: 'profile.confirm', entity: 'product', entityId: productId })
  return toDto(db, row, parts)
}
