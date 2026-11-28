// VYRA Marketing hub (ZP-1200): write the words for a content idea's draft posts with AI. Server only.
import { aiStatus } from '@/lib/ai/config'
import { WebsiteError } from '@/lib/website/http'
import { writeAudit, type Db } from '../audit'
import { toPostDto, type PostDto } from '../posts'
import { planFromContent, resolveUrgency, urgencyOptions } from '../brief'
import { buyerLine, fieldLabel, getProfile, loadProfileInput, productFieldHref } from '../selling-profile'
import { getSettings } from '../settings'
import { productTruth } from '../catalogue'
import { shopTruth } from '../product-truth'
import { shopIdentity } from './shop'
import { draftPosts, type DraftFailure, type DraftInput, type DraftResult } from './writer'

export const DRAFTABLE = ['DRAFT', 'REJECTED']

export interface DraftOutcome {
  posts: PostDto[]
  failed: DraftFailure[]
  costCents: number
  writer: 'claude' | 'openai'
  /** Things the owner should know about the brief, e.g. a reason to act now that is no longer true. */
  warnings: string[]
  /**
   * Product details the posts could not use because the owner has not confirmed them (for example what the older
   * "Add with AI" step wrote on the form), each with a link that opens that field on the product.
   */
  unconfirmed: UnconfirmedField[]
}

export interface UnconfirmedField { field: string; label: string; href: string }

/**
 * Write text for this content's DRAFT/REJECTED posts (or only `channels`).
 * 404 unknown content, 400 channel with no post, 409 a chosen post is past DRAFT/REJECTED
 * or there is nothing to write, 503 no AI key. `write` is injectable for tests.
 */
export async function draftContentPosts(
  db: Db,
  contentId: number,
  opts: { channels?: string[]; actor: string; write?: (input: DraftInput) => Promise<DraftResult>; now?: Date },
): Promise<DraftOutcome> {
  const content = await db.marketingContent.findUnique({ where: { id: contentId }, include: { product: true, campaign: true, posts: { orderBy: { id: 'asc' } } } })
  if (!content) throw new WebsiteError(404, 'Content not found')
  let targets = content.posts
  if (opts.channels && opts.channels.length > 0) {
    targets = []
    for (const kind of new Set(opts.channels)) {
      const post = content.posts.find((p) => p.channelKind === kind)
      if (!post) throw new WebsiteError(400, `This idea has no post for ${kind}.`, { field: 'channels' })
      if (!DRAFTABLE.includes(post.status)) throw new WebsiteError(409, `The ${kind} post cannot be rewritten: it is ${post.status.toLowerCase().replace('_', ' ')}.`)
      targets.push(post)
    }
  } else {
    targets = content.posts.filter((p) => DRAFTABLE.includes(p.status))
    if (targets.length === 0) throw new WebsiteError(409, 'There are no draft posts to write.')
  }
  if (!opts.write && !aiStatus().text) throw new WebsiteError(503, 'AI writing is not set up yet: no AI key is configured.')

  const settings = await getSettings(db)
  const product = content.product
  // ZP-1106 (MM-01-AC2/AC4/AC5): the product's truth right now. A withdrawn or sold-out piece is not written for.
  const truth = product ? await productTruth(db, product.id) : null
  if (truth?.blockReason) throw new WebsiteError(409, truth.blockReason, { blocked: 'product' })
  // The reason to act now is worked out again at writing time: one that stopped being true is dropped.
  const urgency = resolveUrgency(content.urgencyKind, content.urgencyText, urgencyOptions(product, content.campaign, opts.now ?? new Date()))
  const warnings = urgency.stale ? ['The reason to act now you chose is no longer true, so it was left out. Choose another on the brief if you want one.'] : []
  // The owner's old free-text box stays the note; with no structured message it also stands in as the message.
  const profile = product ? await getProfile(db, product.id) : null
  // ZP-1129 L2: the same split as the selling profile. Reviewed answers, form values the owner typed and size charts
  // are confirmed; text the old AI listing step wrote and photo observations are not.
  const parts = product ? await loadProfileInput(db, product.id) : null
  const facts = parts ? { confirmed: parts.facts.map((f) => ({ id: f.id, field: f.field, value: f.value })), unconfirmed: parts.observations.map((o) => ({ field: o.field, value: o.suggestedValue })) } : null
  const hasJob = Boolean(content.job)
  const plan = planFromContent(content, urgency.text, {
    reader: profile?.buyers[0] ? buyerLine(profile.buyers[0]) : null,
    message: hasJob ? (profile?.reasons[0]?.reason ?? null) : (content.brief ?? profile?.reasons[0]?.reason ?? null),
  })
  const write = opts.write ?? ((i: DraftInput) => draftPosts(i))
  const result = await write({
    product: product ? { ...product, wholesaleText: truth?.wholesaleText ?? null } : { productName: content.title, sellingPriceUsd: 0, priceDisplay: 'ASK_FOR_PRICE' },
    facts,
    truth: truth ? { facts: truth.facts, lines: truth.lines } : shopTruth({ delivery: settings.policyDelivery, returns: settings.policyReturns, ordering: settings.policyOrdering }),
    plan,
    brief: hasJob || plan.message !== content.brief ? content.brief : null,
    channels: targets.map((p) => p.channelKind),
    shop: shopIdentity(settings),
    brandVoice: settings.brandVoice,
    campaignName: content.campaign?.name ?? null,
    campaignGoal: content.campaign?.goal ?? null,
    links: Object.fromEntries(targets.map((p) => [p.channelKind, p.link])),
  })

  const n = Math.max(result.drafts.length, 1)
  const out: PostDto[] = []
  const failed = [...result.failures]
  let i = 0
  for (const d of result.drafts) {
    const post = targets.find((p) => p.channelKind === d.channel)
    if (!post) continue
    const cost = Math.floor(result.costCents / n) + (i === 0 ? result.costCents % n : 0)
    i++
    const res = await db.marketingPost.updateMany({
      where: { id: post.id, status: post.status },
      data: { text: d.text, aiGenerated: true, aiCostCents: { increment: cost }, aiOpenings: d.openings ?? [], aiNotes: d.notes ?? [], status: 'DRAFT', approvedBy: null, approvedAt: null, scheduledFor: null },
    })
    if (res.count === 0) {
      failed.push({ channel: d.channel, reason: 'Someone else just changed this post.' })
      continue
    }
    await writeAudit(db, {
      actor: opts.actor, action: 'post.ai_draft', entity: 'post', entityId: post.id,
      detail: { channel: post.channelKind, from: post.status, costCents: cost, writer: result.writer, promptVersion: result.promptVersion ?? null, job: plan.job, notes: (d.notes ?? []).length },
    })
    out.push(toPostDto((await db.marketingPost.findUnique({ where: { id: post.id } }))!))
  }
  // Only fields with no confirmed fact: posts are written from confirmed facts, so these were not stated as fact.
  // The name is left off the list: posts always call the product by its name.
  const confirmedFields = new Set([...(facts?.confirmed ?? []).map((f) => f.field), 'name'])
  const unconfirmed = product && facts
    ? [...new Set(facts.unconfirmed.map((o) => o.field))].filter((f) => !confirmedFields.has(f)).map((field) => ({ field, label: fieldLabel(field), href: productFieldHref(product.id, field) }))
    : []
  return { posts: out, failed, costCents: result.costCents, writer: result.writer, warnings, unconfirmed }
}
