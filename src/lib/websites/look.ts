// ZP-1673: the owner tries a design and colours on the real website, with the real products, before saving them. The choice
// travels in a signed token that only the owner's screen can make, and then in a cookie of that website, for half an
// hour. Nothing is saved, and nobody without the cookie sees any of it. Server only.
//
// The key belongs to the business being served (getJwtSecret), so call these with the business set.
import { SignJWT, jwtVerify } from 'jose'
import { getJwtSecret } from '@/lib/auth'
import type { Brand } from '@/lib/brand'
import type { Website } from '@/lib/business-context'
import { checkWebsitePatch } from './validate'

export type Look = Pick<Website, 'sells' | 'design' | 'mainColour' | 'background'>
const FIELDS = ['sells', 'design', 'mainColour', 'background'] as const
export const LOOK_SECONDS = 30 * 60
export const LOOK_PARAM = 'look'
export const LOOK_OFF = 'off'
const COOKIE = 'vyra_look'
const PURPOSE = 'website-look'

export const lookOf = (w: Look): Look => ({ sells: w.sells, design: w.design, mainColour: w.mainColour, background: w.background })

export async function signLook(websiteId: string, look: Look): Promise<string> {
  return new SignJWT({ purpose: PURPOSE, websiteId, look: lookOf(look) }).setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime(`${LOOK_SECONDS}s`).sign(getJwtSecret())
}

/** The look in a token made for this website, or null. */
export async function readLook(token: string, websiteId: string): Promise<Look | null> {
  const key = getJwtSecret()
  try {
    const { payload } = await jwtVerify(token, key, { algorithms: ['HS256'], requiredClaims: ['exp'] })
    if (payload.purpose !== PURPOSE || payload.websiteId !== websiteId) return null
    const checked = checkWebsitePatch(payload.look)
    return checked.ok && FIELDS.every((f) => checked.value[f] !== undefined) ? (checked.value as Look) : null
  } catch {
    return null
  }
}

export const withLook = (brand: Brand, look: Look | null): Brand =>
  look ? { ...brand, sells: look.sells, design: look.design, colours: { mainColour: look.mainColour, background: look.background }, trying: true } : brand

export type LookRequest = { redirect: Record<string, string> } | { look: Look | null }
/** For the server in front of the app: a link that starts or stops it, or the look this visitor has. Not for data addresses, whose answers may be kept for others. */
export async function lookFor(req: { url: string; cookie?: string }, website: { id: string; host: string }): Promise<LookRequest> {
  const url = new URL(req.url, 'http://x')
  if (url.pathname.startsWith('/api/')) return { look: null }
  const asked = url.pathname === '/' ? url.searchParams.get(LOOK_PARAM) : null
  if (asked !== null) {
    const token = asked !== LOOK_OFF && (await readLook(asked, website.id)) ? asked : null
    const secure = /(^|\.)localhost$/.test(website.host) ? '' : '; Secure'
    // The address with the token is never shown as a page, so it is not passed on to another website.
    return { redirect: { location: '/', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'set-cookie': `${COOKIE}=${token ?? ''}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${token ? LOOK_SECONDS : 0}${secure}` } }
  }
  return { look: await lookKept(req.cookie, website.id) }
}
/** The look this visitor was given for this website, or null. */
export async function lookKept(cookie: string | undefined, websiteId: string): Promise<Look | null> {
  const kept = new RegExp(`(?:^|;\\s*)${COOKIE}=([\\w.-]+)`).exec(cookie ?? '')?.[1]
  return kept ? readLook(kept, websiteId) : null
}
