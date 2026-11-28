// VYRA Quick post (ZP-1131): Connections, one plain list of every channel. Pure and client safe.
// For each channel: what it is for, what the owner needs in plain words, the usual platform wait, and whether it is
// ready. Ready means connected, or a channel the owner posts by hand (no keys needed). The waits are typical times
// from each platform's own guidance (Nov 2026), not promises. The Test button (testConnection) checks only what is
// saved here; it does not contact the platform, so it is safe while sending is mocked.
import { CHANNELS } from './channels'
import { checkCanGoLive } from './flags'
import { QUICK_CHANNELS } from './quick'

/** The places Quick post itself uses: its six post channels and Meta adverts. Shown first on Connections. */
export const QUICK_PLACES = [...QUICK_CHANNELS, 'META_ADS'] as const

export interface ConnectionInfo { useFor: string; need: string; wait: string }

const META_WAIT = 'Same day when you own the Meta app; if Meta has to review the app, usually 1 to 2 weeks.'
const BY_HAND = 'None.'

export const CONNECTION_INFO: Record<string, ConnectionInfo> = {
  FACEBOOK_PAGE: { useFor: 'Posts and Reels', need: 'Your Facebook Page ID and a lasting token from Meta Business Suite.', wait: META_WAIT },
  INSTAGRAM: { useFor: 'Feed photos and Reels', need: 'An Instagram business account linked to the Facebook Page.', wait: META_WAIT },
  THREADS: { useFor: 'Short posts', need: 'A Threads profile on the shop Instagram and a Threads token.', wait: 'Meta reviews Threads apps, usually 1 to 2 weeks.' },
  META_ADS: { useFor: 'Adverts on Facebook and Instagram', need: 'A Meta ad account with a payment card, and its ID.', wait: 'Same day; a new ad account can be held for a day or two before its first advert runs.' },
  FACEBOOK_GROUPS: { useFor: 'Sharing into groups', need: 'Nothing. You share into groups yourself.', wait: BY_HAND },
  FACEBOOK_MARKETPLACE: { useFor: 'Listings', need: 'Nothing. You list it from your phone.', wait: BY_HAND },
  WHATSAPP_STATUS: { useFor: 'The tagged photo or the clip', need: 'Nothing. You share the photo or clip from your phone.', wait: BY_HAND },
  WHATSAPP_CHANNEL: { useFor: 'Channel updates', need: 'Nothing. You post to the channel from your phone.', wait: BY_HAND },
  WHATSAPP_BROADCAST: { useFor: 'Messages to your lists', need: 'Nothing. The lists live on your phone.', wait: BY_HAND },
  WHATSAPP_CLOUD: { useFor: 'Messages sent by the hub', need: 'A verified business, a spare phone number and approved message templates.', wait: 'Business checks take a few days to 2 weeks; each template a few minutes to a day.' },
  GOOGLE_BUSINESS: { useFor: 'Posts on your Google listing', need: 'A verified Google Business Profile and a Google sign-in for it.', wait: 'Google approves API access on request, often a few weeks.' },
  GOOGLE_MERCHANT: { useFor: 'Free product listings on Google', need: 'A Merchant Center account with your website verified.', wait: 'Google reviews the products, usually 3 to 5 working days.' },
  GOOGLE_ADS: { useFor: 'Search adverts', need: 'A Google Ads account with billing, and a developer token.', wait: 'Google reviews developer tokens, often a week or more.' },
  YOUTUBE: { useFor: 'The clip as a Short', need: 'A YouTube channel and a Google sign-in for it.', wait: 'Videos uploaded by an app stay private until Google audits it, often weeks. Post Shorts from your phone meanwhile.' },
  TIKTOK: { useFor: 'The clip', need: 'A TikTok business account and a TikTok developer app.', wait: 'TikTok audits the app before posts can be public, often 2 to 4 weeks. Post the clip from your phone meanwhile.' },
  PINTEREST: { useFor: 'Photo pins', need: 'A Pinterest business account and a Pinterest developer app.', wait: 'Pinterest reviews the app, often 1 to 2 weeks.' },
  X: { useFor: 'Short posts', need: 'An X developer account on a paid plan.', wait: 'Same day once the plan is paid.' },
  TELEGRAM: { useFor: 'Posts to your channel', need: 'A Telegram channel with a bot added as an admin.', wait: 'None: a few minutes.' },
  EMAIL: { useFor: 'Newsletters', need: 'An email sending service and your web address checked.', wait: 'DNS checks take minutes to a day.' },
  SMS: { useFor: 'Text messages', need: 'An SMS provider account and a sender name.', wait: 'The networks approve sender names, often a few days.' },
  INFLUENCER: { useFor: 'Tracked links for influencers', need: 'Nothing. Links and codes are made here.', wait: BY_HAND },
  RESELLER: { useFor: 'Tracked links for resellers', need: 'Nothing. Links and codes are made here.', wait: BY_HAND },
  CLASSIFIEDS: { useFor: 'Classified listings', need: 'Nothing. You list it yourself.', wait: BY_HAND },
  PRINT_QR: { useFor: 'Flyers and QR codes', need: 'Nothing. QR codes are made here.', wait: BY_HAND },
}

export const connectionInfo = (kind: string): ConnectionInfo =>
  CONNECTION_INFO[kind] ?? { useFor: 'Marketing', need: 'See the setup steps in Channels.', wait: 'Not known yet.' }

export type ConnectionState = 'READY' | 'BY_HAND' | 'PROBLEM' | 'NOT_CONNECTED' | 'COMING_SOON'
export const STATE_LABEL: Record<ConnectionState, string> = {
  READY: 'Connected', BY_HAND: 'Ready: you post it', PROBLEM: 'Problem', NOT_CONNECTED: 'Not connected', COMING_SOON: 'Coming soon',
}

/** The plain state of a channel from the registry and its saved row. Pure. */
export function connectionState(c: { mode: string; connector: boolean; effectiveStatus: string }): ConnectionState {
  if (c.mode === 'manual') return 'BY_HAND'
  if (c.effectiveStatus === 'CONNECTED') return 'READY'
  if (c.effectiveStatus === 'ERROR') return 'PROBLEM'
  return c.connector ? 'NOT_CONNECTED' : 'COMING_SOON'
}
export const isReady = (s: ConnectionState) => s === 'READY' || s === 'BY_HAND'

/** "Ready: N of M". Pure. */
export function readyCount(items: { mode: string; connector: boolean; effectiveStatus: string }[]): { ready: number; total: number; connected: number; byHand: number } {
  const states = items.map(connectionState)
  const connected = states.filter((s) => s === 'READY').length
  const byHand = states.filter((s) => s === 'BY_HAND').length
  return { ready: connected + byHand, total: items.length, connected, byHand }
}

export interface ConnectionTest { kind: string; ok: boolean; checks: { text: string; ok: boolean }[]; note: string }

/**
 * The Test button: what can be checked here without contacting the platform. Pure, so it is testable;
 * the route passes the saved row (credentials only as present or not) and the settings.
 */
export function testConnection(
  kind: string,
  row: { status: string; credentialsEnc: string | null; lastError: string | null } | null,
  settings: { liveEnabled: boolean } | null,
  env: Record<string, string | undefined> = process.env,
): ConnectionTest {
  const def = CHANNELS.find((c) => c.kind === kind)
  if (!def) return { kind, ok: false, checks: [{ text: 'This is not a channel the hub knows.', ok: false }], note: '' }
  const note = 'This checks what is saved here. It does not contact the platform and sends nothing.'
  if (def.mode === 'manual') return { kind, ok: true, checks: [{ text: 'No connection needed: you post it yourself with what the hub prepares.', ok: true }], note }
  if (!def.connector) return { kind, ok: false, checks: [{ text: 'The hub cannot connect to this channel yet.', ok: false }], note }
  const checks = [
    { text: row?.status === 'CONNECTED' ? 'Connected.' : row?.status === 'ERROR' ? 'The last connection attempt failed.' : 'Not connected yet.', ok: row?.status === 'CONNECTED' },
    { text: row?.credentialsEnc ? 'The key is saved (encrypted).' : 'No key is saved.', ok: !!row?.credentialsEnc },
    { text: row?.lastError ? `Last problem: ${row.lastError}` : 'No problems reported.', ok: !row?.lastError },
  ]
  const live = checkCanGoLive({ settings, channel: row, post: { approvedBy: 'test', approvedAt: new Date(0) }, env })
  checks.push({ text: live.ok ? 'Live posting is on: approved posts would go out.' : `Posting stays off: ${plainReason(live.reason)}`, ok: true })
  return { kind, ok: checks.slice(0, 3).every((c) => c.ok), checks, note }
}

/** The go-live reason in the owner's words: no setting names or code. */
export function plainReason(reason: string): string {
  return reason.replace(/\s*\([A-Z_]+ is not "true"\)/, '').replace('on this server', 'on this website for now')
}
