// Multi-store: the Stores screen and its API are for platform admins only (User.platformAdmin), whichever store
// their sign-in is for. Everyone else gets 403; no sign-in 401.
import { NextResponse } from 'next/server'
import { authorize, type AuthResult } from '@/lib/api-auth'
import { isPlatformAdmin } from '@/lib/stores'

export async function platformAdminAuth(request: Request): Promise<AuthResult> {
  const auth = await authorize(request)
  if (!auth.ok) return auth
  if (!(await isPlatformAdmin(auth.session.userId))) {
    return { ok: false, response: NextResponse.json({ error: 'Only the people who run VYRA can manage stores.' }, { status: 403 }) }
  }
  return auth
}
