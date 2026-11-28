// ZP-1120 (MM-15-AC5): an audit row in plain words for the owner's activity screen. Pure, safe on the client.
// Stored rows are not changed: this only decides how they read. No JSON, code names or enum values reach the screen.
import { getChannel } from './channels'
import { AD_STATUS_LABELS, STATUS_LABELS } from './ui'

export interface AuditRow {
  id: number; actor: string; action: string; entity: string; entityId: number | null; detail: unknown; createdAt: string
  revisionBefore?: number | null; revisionAfter?: number | null; reason?: string | null
}
export interface ActivityView {
  who: string
  what: string
  version: number | null
  reason: string | null
  status: string | null
  changes: { label: string; before: string; after: string }[]
  facts: { label: string; value: string }[]
  provider: { from: string; id: string | null; status: string | null; url: string | null; linkText: string | null } | null
}

const ENTITY: Record<string, string> = {
  post: 'a post', content: 'a piece of content', campaign: 'a campaign', broadcast: 'a message', ad: 'an ad', settings: 'the marketing settings',
  channel: 'a channel', contact: 'a contact', contacts: 'contacts', audience: 'an audience', partner: 'a partner', enquiry: 'an enquiry',
  recommendation: 'a suggestion', recommendations: 'suggestions', profile: 'a product profile', capture: 'a product', results: 'results', sale: 'a sale',
}
const VERB: Record<string, string> = {
  create: 'created', update: 'changed', edit: 'edited', edit_live: 'changed the budget or end date of', delete: 'deleted', archive: 'archived',
  submit: 'sent for approval', approve: 'approved', reject: 'sent back', schedule: 'scheduled', unschedule: 'unscheduled', publish: 'started posting',
  retry: 'tried again to post', start: 'started', pause: 'paused', cancel: 'cancelled', share: 'marked as shared', published: 'published',
  failed: 'could not publish', uncertain: 'could not confirm the posting of', confirm_published: 'confirmed the posting of', confirm_not_published: 'confirmed no posting of',
  withdrawn: 'withdrew', ended: 'ended', created: 'made on the platform', create_failed: 'could not make on the platform', create_on_platform: 'sent to the platform',
  sync: 'updated the figures for', sync_failed: 'could not update', complete: 'finished', cap_pause: 'paused at the spending limit', publish_note: 'got a note from the platform about',
  disconnect: 'disconnected', credentials_refreshed: 'renewed the sign-in for', error: 'lost the connection for', import: 'imported', status: 'changed the status of',
  generate: 'made new', ai_draft: 'had AI write', ai_draft_refused: 'refused an AI draft for', plan: 'counted who will get', finish: 'finished sending', send_run: 'sent',
  confirm: 'confirmed', ai_write: 'had AI fill in', advice_accepted: 'accepted advice for',
}
const FIELD: Record<string, string> = {
  text: 'Words', imageKeys: 'Photos', format: 'Format', title: 'Title', brief: 'Brief', name: 'Name', campaignId: 'Campaign', productId: 'Product',
  productIds: 'Products', startsAt: 'Start', endsAt: 'End', status: 'Status', subject: 'Subject', scheduledFor: 'Scheduled for', audienceFilter: 'Who gets it',
  purpose: 'Purpose', dailyBudgetCents: 'Daily budget', monthlySpendCapCents: 'Monthly spending limit', headline: 'Headline', primaryText: 'Main words',
  description: 'Description', objective: 'Goal', weeklyPostTarget: 'Posts a week', messageDailyCap: 'Messages a day', brandVoice: 'Brand voice',
  shopDescription: 'About the shop', liveEnabled: 'Live posting', productFeedEnabled: 'Product feed', currency: 'Currency', timeZone: 'Time zone',
  market: 'Market', salesMode: 'Retail or wholesale', contactRoute: 'How customers reach you', audienceNotes: 'Who buys', metaPixelId: 'Meta Pixel',
  policyDelivery: 'Delivery', policyReturns: 'Returns', policyOrdering: 'Ordering', templateName: 'Template', templateVars: 'Template details',
}
const HIDDEN = new Set(['from', 'to', 'fields', 'changes', 'provider', 'reason', 'confirmed'])

export const fieldLabel = (k: string): string => FIELD[k] ?? sentenceCase(k.replace(/Cents$/, '').replace(/Id$/, '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' '))
const sentenceCase = (s: string) => (s ? s[0].toUpperCase() + s.slice(1).toLowerCase() : s)
export const channelLabel = (kind: string): string => getChannel(kind)?.label ?? sentenceCase(kind.replace(/_/g, ' '))
const statusLabel = (s: string) => STATUS_LABELS[s] ?? AD_STATUS_LABELS[s] ?? sentenceCase(s.replace(/_/g, ' '))

/** One value in words: never JSON. */
export function valueWords(field: string, v: unknown): string {
  if (v === null || v === undefined || v === '') return 'Nothing'
  if (typeof v === 'boolean') return v ? 'On' : 'Off'
  if (/Cents$/.test(field) && typeof v === 'number') return `$${(v / 100).toFixed(2)}`
  if (field === 'imageKeys' && Array.isArray(v)) return v.length === 1 ? '1 photo' : `${v.length} photos`
  if (Array.isArray(v)) return v.length === 0 ? 'None' : v.every((x) => typeof x !== 'object' || x === null) ? v.map(String).join(', ') : `${v.length} items`
  if (typeof v === 'object') return 'Changed'
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v)) { const d = new Date(v); return Number.isNaN(d.getTime()) ? v : d.toLocaleString() }
  if (typeof v === 'string' && field === 'status') return statusLabel(v)
  return String(v)
}

export function describeActivity(r: AuditRow): ActivityView {
  const detail = r.detail && typeof r.detail === 'object' && !Array.isArray(r.detail) ? (r.detail as Record<string, unknown>) : {}
  const [entityKey, ...rest] = r.action.split('.')
  const verb = VERB[rest.join('.')] ?? sentenceCase(rest.join(' ').replace(/_/g, ' ')).toLowerCase()
  const thing = ENTITY[entityKey] ?? ENTITY[r.entity] ?? `a ${r.entity}`
  const changes = detail.changes && typeof detail.changes === 'object' ? (detail.changes as Record<string, { from: unknown; to: unknown }>) : null
  const p = detail.provider && typeof detail.provider === 'object' ? (detail.provider as { provider?: string; externalId?: string | null; externalUrl?: string | null; status?: unknown }) : null
  const url = p?.externalUrl && /^https:\/\//i.test(p.externalUrl) ? p.externalUrl : null
  const from = typeof detail.from === 'string' ? detail.from : null
  const to = typeof detail.to === 'string' ? detail.to : null
  const facts = changes && Object.keys(changes).length > 0 ? [] : Object.entries(detail)
    .filter(([k, v]) => !HIDDEN.has(k) && v !== null && v !== undefined && v !== '' && (typeof v !== 'object' || (Array.isArray(v) && v.every((x) => typeof x !== 'object'))))
    .slice(0, 6)
    .map(([k, v]) => ({ label: k === 'channel' ? 'Channel' : fieldLabel(k), value: k === 'channel' && typeof v === 'string' ? channelLabel(v) : valueWords(k, v) }))
  const providerName = p?.provider ? channelLabel(p.provider) : null
  return {
    who: r.actor === 'system' ? 'VYRA (automatic)' : r.actor,
    what: `${verb} ${thing}${r.entityId ? ` (number ${r.entityId})` : ''}`,
    version: r.revisionBefore ? (r.revisionAfter ?? r.revisionBefore + 1) : null,
    reason: r.reason ?? null,
    status: from && to && from !== to ? `${statusLabel(from)} to ${statusLabel(to)}` : to && !from ? statusLabel(to) : null,
    changes: changes ? Object.entries(changes).map(([k, c]) => ({ label: fieldLabel(k), before: valueWords(k, c?.from), after: valueWords(k, c?.to) })) : [],
    facts,
    provider: p && providerName ? {
      from: providerName,
      id: p.externalId ? String(p.externalId) : null,
      status: p.status !== undefined && p.status !== null ? sentenceCase(String(p.status)) : null,
      url,
      linkText: url ? `Open on ${providerName}` : null,
    } : null,
  }
}
