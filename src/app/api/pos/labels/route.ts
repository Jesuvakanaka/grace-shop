import { authorizePos } from '@/lib/pos/access'
import { findLabel } from '@/lib/pos/labels'

export async function GET(request: Request) {
  const auth = await authorizePos(request, 'lookup')
  if (!auth.ok) return auth.response
  const headers = { 'Cache-Control': 'private, no-store' }
  const raw = new URL(request.url).searchParams.get('code')?.trim()
  if (!raw || raw.length > 64 || !/^(?:V:)?[A-Z0-9][A-Z0-9._-]*$/i.test(raw)) {
    return Response.json({ error: 'Invalid label or SKU' }, { status: 400, headers })
  }
  const item = await findLabel({ code: raw.toUpperCase() })
  return item ? Response.json(item, { headers }) :
    Response.json({ error: 'Unknown or retired label' }, { status: 404, headers })
}
