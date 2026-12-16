import { headers } from 'next/headers'
import { notFound, redirect } from 'next/navigation'
import { authorize, OWNER_ONLY } from '@/lib/api-auth'
import { authorizePos, type PosAction } from './access'

// Check on each page render. The existing reports and exchange settings remain
// available to owners even when pilot routes are disabled.
export async function requirePageAccess(section: 'owner' | PosAction) {
  const request = { headers: await headers() }
  const auth = section === 'owner' ? await authorize(request, OWNER_ONLY) : await authorizePos(request, section)
  if (auth.ok) return auth.session
  if (auth.response.status === 401) redirect('/')
  notFound()
}
