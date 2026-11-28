// VYRA Marketing hub (ZP-1200): the auth + kill-switch check every marketing API starts with. Server only.
import { NextResponse } from 'next/server'
import { authorize, OWNER_ONLY, type AuthResult } from '@/lib/api-auth'
import { currentShopKey } from '@/lib/shop-key'
import { hubEnabled } from './flags'

/**
 * OWNER of this shop only; 404 when GRACE_MARKETING_HUB is "false".
 * ZP-1120 (MM-15-AC1): a session made for another shop is refused (403). A session made before sessions named their
 * shop is asked to sign in again (401), so no marketing record is read, changed, exported or run on its say-so.
 */
export async function marketingAuth(request: Request): Promise<AuthResult> {
  const auth = await authorize(request, OWNER_ONLY)
  if (!auth.ok) return auth
  if (!hubEnabled()) return { ok: false, response: NextResponse.json({ error: 'Not found' }, { status: 404 }) }
  let shop: string
  try { shop = currentShopKey() } catch {
    return { ok: false, response: NextResponse.json({ error: 'Server misconfigured' }, { status: 500 }) }
  }
  if (auth.session.shop === undefined) return { ok: false, response: NextResponse.json({ error: 'Please sign in again.' }, { status: 401 }) }
  if (auth.session.shop !== shop) return { ok: false, response: NextResponse.json({ error: 'This sign-in belongs to another shop.' }, { status: 403 }) }
  return auth
}
