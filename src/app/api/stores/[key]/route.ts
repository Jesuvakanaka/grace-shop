// Multi-store: PATCH { name?, status? } renames a store or makes it DRAFT, LIVE or PAUSED. Platform admins only.
// The address (key) never changes: it is on every record of the store and in every link already shared.
import { NextResponse } from 'next/server'
import { updateStore, type StoreStatus } from '@/lib/stores'
import { platformAdminAuth } from '@/lib/stores-api/guard'
import { errorResponse, readJson } from '@/lib/website/http'
import { revalidateStorefront } from '@/lib/website/revalidate'

export async function PATCH(request: Request, { params }: { params: Promise<{ key: string }> }) {
  const auth = await platformAdminAuth(request)
  if (!auth.ok) return auth.response
  const { key } = await params
  const body = (await readJson(request)) as { name?: unknown; status?: unknown } | null
  if (!body || (body.name !== undefined && typeof body.name !== 'string') || (body.status !== undefined && typeof body.status !== 'string')) {
    return NextResponse.json({ error: 'Send a name or a status.' }, { status: 400 })
  }
  try {
    const store = await updateStore(key, { name: body.name as string | undefined, status: body.status as StoreStatus | undefined })
    // The main page and the store's own pages show or hide it at once.
    revalidateStorefront({})
    return NextResponse.json(store)
  } catch (error) {
    return errorResponse(error, 'update store')
  }
}
