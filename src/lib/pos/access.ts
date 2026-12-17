import { NextResponse } from 'next/server'
import { authorize, ANY_ROLE, OWNER_ONLY, type AuthResult } from '@/lib/api-auth'
import { currentShopKey } from '@/lib/shop-key'

export type PosAction = 'register' | 'lookup' | 'report' | 'export' | 'settings' | 'approve' | 'labels'

export function posEnabled() {
  return process.env.GRACE_POS_ENABLED === 'true'
}

export async function authorizePos(request: Pick<Request, 'headers'>, action: PosAction): Promise<AuthResult> {
  if (!posEnabled()) return { ok: false, response: new NextResponse(null, { status: 404 }) }
  const roles = action === 'register' || action === 'lookup' ? ANY_ROLE : OWNER_ONLY
  const auth = await authorize(request, roles)
  if (auth.ok && auth.session.shop !== currentShopKey()) {
    return { ok: false, response: new NextResponse(null, { status: 403 }) }
  }
  return auth
}

export function posSalesEnabled() {
  return posEnabled() && process.env.GRACE_POS_SALES_ENABLED === 'true'
}
