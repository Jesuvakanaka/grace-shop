// VYRA Marketing hub (ZP-1200): unsubscribe links. The token is an HMAC of contactId + channel, so it cannot be
// forged or changed to unsubscribe someone else. It does not expire: an old email must still work. Server only.
import { createHmac, hkdfSync, timingSafeEqual } from 'node:crypto'
import { legacyMarketingKeyMaterial, marketingKeyMaterial } from './keys'
import { writeAudit, type Db } from './audit'
import { CONSENT_CHANNELS, type ConsentChannel } from './consent'
import { stopEverything } from './consent-records'

const INFO = 'grace-marketing-unsubscribe-v1'

// ZP-1120 (MM-15-AC4): new links are signed with MARKETING_TOKEN_KEY (never JWT_SECRET in production).
const derive = (material: string | Uint8Array) => Buffer.from(hkdfSync('sha256', material, Buffer.alloc(0), INFO, 32))
const macWith = (k: Buffer, payload: string) => createHmac('sha256', k).update(payload).digest('base64url')
const mac = (payload: string) => macWith(derive(marketingKeyMaterial()), payload)

/** Every key a link may have been signed with: the current one, and the JWT_SECRET one for links sent before. */
function verifyKeys(): Buffer[] {
  const keys: Buffer[] = []
  try { keys.push(derive(marketingKeyMaterial())) } catch { /* not configured: only older links can be checked */ }
  const legacy = legacyMarketingKeyMaterial()
  if (legacy) keys.push(derive(legacy))
  return keys
}

/** `<contactId>.<CHANNEL>.<hmac>` */
export function signUnsubscribeToken(contactId: number, channel: ConsentChannel): string {
  const payload = `${contactId}.${channel}`
  return `${payload}.${mac(payload)}`
}

/** The contact and channel, or null for anything that was not made by signUnsubscribeToken (tampered, truncated, junk). */
export function verifyUnsubscribeToken(token: unknown): { contactId: number; channel: ConsentChannel } | null {
  if (typeof token !== 'string' || token.length > 200) return null
  const parts = token.split('.')
  if (parts.length !== 3) return null
  const [id, channel, sig] = parts
  if (!/^[1-9]\d{0,9}$/.test(id) || !(CONSENT_CHANNELS as readonly string[]).includes(channel)) return null
  const given = Buffer.from(sig)
  const ok = verifyKeys().some((k) => {
    const expected = Buffer.from(macWith(k, `${id}.${channel}`))
    return expected.length === given.length && timingSafeEqual(expected, given)
  })
  if (!ok) return null
  return { contactId: Number(id), channel: channel as ConsentChannel }
}

export function unsubscribeUrl(origin: string, contactId: number, channel: ConsentChannel): string {
  return `${origin.replace(/\/+$/, '')}/api/public/marketing/unsubscribe?t=${encodeURIComponent(signUnsubscribeToken(contactId, channel))}`
}

/** ZP-1164: whether a link is good, without changing anything (the page a link opens before the button is pressed). */
export async function checkUnsubscribeToken(db: Db, token: unknown): Promise<'valid' | 'invalid'> {
  const t = verifyUnsubscribeToken(token)
  if (!t) return 'invalid'
  const contact = await db.marketingContact.findUnique({ where: { id: t.contactId }, select: { id: true } })
  return contact ? 'valid' : 'invalid'
}

/** Writes OPTED_OUT (history row) unless the contact is already opted out for that channel. Returns what happened. */
export async function applyUnsubscribe(db: Db, token: unknown): Promise<'done' | 'already' | 'invalid'> {
  const t = verifyUnsubscribeToken(token)
  if (!t) return 'invalid'
  const contact = await db.marketingContact.findUnique({ where: { id: t.contactId }, select: { id: true } })
  if (!contact) return 'invalid'
  // MM-12: the link stops every kind of message on that channel (offers and review requests alike).
  const stopped = await stopEverything(db, t.contactId, t.channel, { method: 'Used the unsubscribe link', recordedBy: 'self:unsubscribe', via: 'unsubscribe link' })
  return stopped === 0 ? 'already' : 'done'
}
