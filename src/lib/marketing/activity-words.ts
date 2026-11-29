// ZP-1120 (MM-15-AC5): an audit row in plain words for the owner's activity screen. Pure, safe on the client.
// Stored rows are not changed: this only decides how they read. No JSON, code names, enum values, platform IDs or bare
// record numbers reach the screen: records are named by their title (activityNames looks them up on the server).
import { getChannel } from './channels'
import { AD_OBJECTIVE_LABELS, AD_STATUS_LABELS, STATUS_LABELS } from './ui'

export interface AuditRow {
  id: number; actor: string; action: string; entity: string; entityId: number | null; detail: unknown; createdAt: string
  revisionBefore?: number | null; revisionAfter?: number | null; reason?: string | null
}
/** Names of the records rows point at, by kind and ID. Missing names fall back to "a post", "a campaign" and so on. */
export type ActivityNames = Partial<Record<'content' | 'post' | 'campaign' | 'broadcast' | 'ad' | 'product' | 'channel' | 'audience' | 'partner', Record<number, string>>>
export interface ActivityView {
  who: string
  what: string
  version: number | null
  reason: string | null
  status: string | null
  changes: { label: string; before: string; after: string }[]
  facts: { label: string; value: string }[]
  provider: { from: string; id: string | null; idLabel: string; status: string | null; url: string | null; linkText: string | null } | null
}

const NOUN: Record<string, string> = {
  post: 'post', content: 'content', campaign: 'campaign', broadcast: 'message', ad: 'ad', channel: 'channel', contact: 'contact',
  audience: 'audience', partner: 'partner', enquiry: 'enquiry', recommendation: 'suggestion', product: 'product', sale: 'sale',
  followup: 'follow-up',
}
const PLURAL: Record<string, string> = { contacts: 'contacts', recommendations: 'suggestions', results: 'the results', settings: 'the marketing settings', marketing: 'all marketing' }
const ARTICLE = (noun: string) => (/^[aeiou]/.test(noun) ? 'an' : 'a')

/** Templates: {thing} is the record ("the post “Pinafore launch” on Facebook Page", or "a post"). */
const DOES: Record<string, string> = {
  create: 'created {thing}', update: 'changed {thing}', edit: 'edited {thing}', edit_live: 'changed the budget or end date of {thing}',
  delete: 'deleted {thing}', archive: 'archived {thing}', submit: 'sent {thing} for approval', approve: 'approved {thing}', reject: 'sent {thing} back',
  schedule: 'scheduled {thing}', unschedule: 'took {thing} off the schedule', publish: 'started posting {thing}', retry: 'tried {thing} again',
  start: 'started {thing}', pause: 'paused {thing}', cancel: 'cancelled {thing}', share: 'marked {thing} as shared', published: 'published {thing}',
  failed: 'could not publish {thing}', uncertain: 'could not tell whether {thing} went out', confirm_published: 'confirmed that {thing} went out',
  confirm_not_published: 'confirmed that {thing} did not go out', withdrawn: 'withdrew {thing}', ended: 'ended {thing}',
  created: 'made {thing} on the platform, paused', create_failed: 'could not make {thing} on the platform', create_on_platform: 'sent {thing} to the platform',
  sync: 'updated the figures for {thing}', sync_failed: 'could not update {thing}', complete: 'marked {thing} as finished',
  cap_pause: 'paused {thing} at the spending limit', publish_note: 'got a note from the platform about {thing}', disconnect: 'disconnected {thing}',
  credentials_refreshed: 'renewed the sign-in for {thing}', error: 'lost the connection to {thing}', import: 'imported {thing}',
  status: 'changed the status of {thing}', generate: 'made new {thing}', ai_draft: 'had AI write {thing}', ai_draft_refused: 'did not use an AI draft for {thing}',
  plan: 'counted who will get {thing}', finish: 'finished sending {thing}', send_run: 'sent {thing}', confirm: 'confirmed {thing}',
  ai_write: 'had AI fill in {thing}', advice_accepted: 'accepted advice on {thing}', halt: 'stopped all marketing',
  connect: 'connected {thing}', round: 'answered questions about {thing}', image_source: 'chose where the photos of {thing} come from',
  review: 'reviewed the details of {thing}', owner_fact: 'confirmed a detail of {thing}', size_chart: 'added a size chart to {thing}',
  size_chart_delete: 'removed the size chart from {thing}', opt_in: 'recorded that {thing} agreed to marketing messages',
  opt_out: 'recorded that {thing} does not want marketing messages', attribution_link: 'linked {thing} to a campaign',
  attribution_change: 'changed the campaign linked to {thing}', active: 'made {thing} active', paused: 'paused {thing}', draft: 'moved {thing} back to draft',
  // ZP-1131 Quick post
  lines: 'asked AI for lines about {thing}', send: 'sent {thing} for approval from Quick post', photo: 'made a tagged photo of {thing}',
  clip: 'made a slideshow clip of {thing}', advert: 'made {thing} from Quick post and sent it for approval',
  // ZP-1120 (MM-15-AC5) personal data
  erase: 'erased the personal details of {thing}', export: 'downloaded the contacts as a file',
  retention: 'cleared old personal details, as set in Settings',
  // ZP-1128 follow-up tasks (they never send anything)
  done: 'marked {thing} as done', skip: 'marked {thing} as not needed', make_due: 'made the after-sale follow-ups that are due',
}

const FIELD: Record<string, string> = {
  count: 'People in the file', enquiriesCleared: 'Enquiries cleared', consentNotesCleared: 'Permission notes cleared', sendErrorsCleared: 'Send errors cleared', followUpsRemoved: 'Follow-ups removed', made: 'Follow-ups made', suggestion: 'Started from a suggestion', // ZP-1120, ZP-1128
  messagePerPersonLimit: 'Messages one person gets', messagePerPersonDays: 'In this many days', quietHoursEnabled: 'Quiet hours', quietHoursStart: 'Quiet hours from', quietHoursEnd: 'Quiet hours until', // ZP-1128
    followUpAfterSaleEnabled: 'Check in after a sale', followUpAfterSaleDays: 'Days after the sale',
    retentionEnabled: 'Clear old personal details', enquiryRetentionMonths: 'Keep enquiry details (months)', sendErrorRetentionMonths: 'Keep send errors (months)',
  priceOn: 'Price', lines: 'AI lines', leftAsDrafts: 'Left as drafts', photos: 'Photos used', dailyUsd: 'Dollars a day', days: 'Days', submitted: 'Sent for approval', where: 'Where', goal: 'Goal', audience: 'Who sees it', // ZP-1131
  text: 'Words', imageKeys: 'Photos', format: 'Format', title: 'Title', brief: 'Brief', name: 'Name', campaignId: 'Campaign', contentId: 'Content', productId: 'Product',
  productIds: 'Products', startsAt: 'Start', endsAt: 'End', status: 'Status', subject: 'Subject', scheduledFor: 'Scheduled for', audienceFilter: 'Who gets it',
  purpose: 'Purpose', dailyBudgetCents: 'Daily budget', monthlySpendCapCents: 'Monthly spending limit', capCents: 'Spending limit', costCents: 'Cost',
  headline: 'Headline', primaryText: 'Main words', description: 'Description', objective: 'Goal', weeklyPostTarget: 'Posts a week',
  messageDailyCap: 'Messages a day', brandVoice: 'Brand voice', shopDescription: 'About the shop', liveEnabled: 'Live posting',
  productFeedEnabled: 'Product feed', currency: 'Currency', timeZone: 'Time zone', market: 'Market', salesMode: 'Retail or wholesale',
  contactRoute: 'How customers reach you', audienceNotes: 'Who buys', metaPixelId: 'Meta Pixel', policyDelivery: 'Delivery', policyReturns: 'Returns',
  policyOrdering: 'Ordering', templateName: 'Template', templateVars: 'Template details', channel: 'Channel', channelKind: 'Channel', kind: 'Channel',
  error: 'What went wrong', message: 'Note', platform: 'Platform', audienceId: 'Audience',
}
/** Never shown: repeated elsewhere on the row, or technical (platform IDs, error codes, tracking tags). */
const HIDDEN = new Set(['from', 'to', 'fields', 'changes', 'provider', 'reason', 'confirmed', 'code', 'adId', 'adSetId', 'creativeId', 'externalId',
  'externalUrl', 'paused', 'trackingTag', 'aiError', 'usedAi', 'weekOf', 'id', 'writer', 'dropped', 'promptVersion', 'ms', 'bytes'])
const PURPOSE: Record<string, string> = { PROMOTION: 'Promotion', REVIEW_REQUEST: 'Asking for a review', REFERRAL_REQUEST: 'Asking them to recommend you' }
const BROADCAST_STATUS: Record<string, string> = { SENDING: 'Sending', SENT: 'Sent' }
const REF: Record<string, keyof ActivityNames> = { contentId: 'content', campaignId: 'campaign', productId: 'product', audienceId: 'audience', partnerId: 'partner' }

const sentenceCase = (s: string) => (s ? s[0].toUpperCase() + s.slice(1).toLowerCase() : s)
const ENUM = /^[A-Z][A-Z0-9]*(_[A-Z0-9]+)*$/
/** Any code-like value in words (OUT_OF_STOCK -> "Out of stock"). */
const enumWords = (v: string) => sentenceCase(v.replace(/_/g, ' '))
export const fieldLabel = (k: string): string => FIELD[k] ?? sentenceCase(k.replace(/Cents$/, '').replace(/Ids?$/, '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' '))
export const channelLabel = (kind: string): string => getChannel(kind)?.label ?? enumWords(kind)
export const statusLabel = (s: string) => STATUS_LABELS[s] ?? AD_STATUS_LABELS[s] ?? BROADCAST_STATUS[s] ?? enumWords(s)

/** One value in words: never JSON, never a code. Null when there is nothing an owner can use (an unnamed record number). */
export function valueWords(field: string, v: unknown, names: ActivityNames = {}): string | null {
  if (v === null || v === undefined || v === '') return 'Nothing'
  const ref = REF[field] ?? (field === 'productIds' ? 'product' : undefined)
  if (ref) {
    const ids = Array.isArray(v) ? v : [v]
    if (ids.length === 0) return 'None'
    const named = ids.map((id) => (typeof id === 'number' ? names[ref]?.[id] : undefined))
    if (named.every(Boolean)) return named.join(', ')
    return ids.length === 1 ? (named[0] ?? null) : `${ids.length} ${field === 'productIds' ? 'products' : 'items'}`
  }
  if (typeof v === 'boolean') return v ? 'On' : 'Off'
  // ZP-1128: quiet hours are stored as minutes after midnight (Harare); the owner reads a clock time.
  if ((field === 'quietHoursStart' || field === 'quietHoursEnd') && typeof v === 'number') return `${String(Math.floor(v / 60) % 24).padStart(2, '0')}:${String(v % 60).padStart(2, '0')}`
  if (/Cents$/.test(field) && typeof v === 'number') return `$${(v / 100).toFixed(2)}`
  if (field === 'imageKeys' && Array.isArray(v)) return v.length === 1 ? '1 photo' : `${v.length} photos`
  if (Array.isArray(v)) return v.length === 0 ? 'None' : v.every((x) => typeof x === 'string' || typeof x === 'number') ? v.map((x) => valueWords('', x, names)).join(', ') : `${v.length} items`
  if (typeof v === 'object') return 'Changed'
  if (typeof v === 'string') {
    if (field === 'channel' || field === 'channelKind' || field === 'kind' || field === 'provider') return channelLabel(v)
    if (field === 'status') return statusLabel(v)
    if (field === 'objective') return AD_OBJECTIVE_LABELS[v] ?? enumWords(v)
    if (field === 'purpose') return PURPOSE[v] ?? enumWords(v)
    if (/^\d{4}-\d{2}-\d{2}T/.test(v)) { const d = new Date(v); return Number.isNaN(d.getTime()) ? v : d.toLocaleString() }
    if (ENUM.test(v) && v.length > 1) return getChannel(v)?.label ?? STATUS_LABELS[v] ?? enumWords(v)
  }
  return String(v)
}

function thingOf(r: AuditRow, entityKey: string, names: ActivityNames): string {
  if (PLURAL[entityKey] ?? PLURAL[r.entity]) return (PLURAL[entityKey] ?? PLURAL[r.entity]) as string
  const noun = NOUN[r.entity] ?? NOUN[entityKey] ?? r.entity
  const kind = (['content', 'post', 'campaign', 'broadcast', 'ad', 'channel', 'audience', 'partner', 'product'] as const).find((k) => k === r.entity)
  const name = kind && r.entityId ? names[kind]?.[r.entityId] : undefined
  if (name) return kind === 'post' || kind === 'channel' ? `the ${noun} ${name}` : `the ${noun} “${name}”`
  return noun === 'content' ? 'a piece of content' : `${ARTICLE(noun)} ${noun}`
}

export function describeActivity(r: AuditRow, names: ActivityNames = {}): ActivityView {
  const detail = r.detail && typeof r.detail === 'object' && !Array.isArray(r.detail) ? (r.detail as Record<string, unknown>) : {}
  const [entityKey, ...rest] = r.action.split('.')
  const suffix = rest.join('.')
  const thing = thingOf(r, entityKey, names)
  const template = DOES[suffix] ?? `${enumWords(suffix).toLowerCase()} {thing}`
  const changes = detail.changes && typeof detail.changes === 'object' ? (detail.changes as Record<string, { from: unknown; to: unknown }>) : null
  const p = detail.provider && typeof detail.provider === 'object' ? (detail.provider as { provider?: string; externalId?: string | null; externalUrl?: string | null; status?: unknown }) : null
  const url = p?.externalUrl && /^https:\/\//i.test(p.externalUrl) ? p.externalUrl : null
  const from = typeof detail.from === 'string' ? detail.from : null
  const to = typeof detail.to === 'string' ? detail.to : null
  const facts: { label: string; value: string }[] = []
  if (!changes || Object.keys(changes).length === 0) {
    for (const [k, v] of Object.entries(detail)) {
      if (HIDDEN.has(k) || v === null || v === undefined || v === '' || (typeof v === 'object' && !(Array.isArray(v) && v.every((x) => typeof x !== 'object')))) continue
      if (typeof v === 'string' && /^(campaignId|adSetId|creativeId)$/.test(k)) continue // platform IDs
      if (typeof v === 'string' && thing.includes(`“${v}”`)) continue // already named in the sentence
      const value = valueWords(k, v, names)
      if (value !== null) facts.push({ label: fieldLabel(k), value })
      if (facts.length >= 6) break
    }
  }
  const providerName = p?.provider ? channelLabel(p.provider) : null
  return {
    who: r.actor === 'system' ? 'VYRA (automatic)' : r.actor,
    what: template.replace('{thing}', thing),
    version: r.revisionBefore ? (r.revisionAfter ?? r.revisionBefore + 1) : null,
    reason: r.reason ?? null,
    status: from && to && from !== to ? `${statusLabel(from)} to ${statusLabel(to)}` : to && !from ? statusLabel(to) : null,
    changes: changes ? Object.entries(changes).map(([k, c]) => ({ label: fieldLabel(k), before: valueWords(k, c?.from, names) ?? 'Changed', after: valueWords(k, c?.to, names) ?? 'Changed' })) : [],
    facts,
    provider: p && providerName ? {
      from: providerName,
      id: p.externalId ? String(p.externalId) : null,
      idLabel: r.entity === 'ad' ? 'ad number' : r.entity === 'post' ? 'post number' : 'number',
      status: typeof p.status === 'string' ? enumWords(p.status) : null,
      url,
      linkText: url ? `Open on ${providerName}` : null,
    } : null,
  }
}
