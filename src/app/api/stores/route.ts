// Multi-store: the Stores screen. GET every store with its owners; POST { key, name, ownerUserId } makes a DRAFT store.
// Platform admins only (src/lib/stores-api/guard.ts).
import { NextResponse } from 'next/server'
import { createStore, listMembers, listStores, storeKeyProblem, suggestStoreKey } from '@/lib/stores'
import { platformAdminAuth } from '@/lib/stores-api/guard'
import { errorResponse, readJson } from '@/lib/website/http'

export async function GET(request: Request) {
  const auth = await platformAdminAuth(request)
  if (!auth.ok) return auth.response
  try {
    const stores = await listStores()
    const withPeople = await Promise.all(stores.map(async (s) => ({ ...s, members: await listMembers(s.key) })))
    const url = new URL(request.url)
    const name = url.searchParams.get('suggest')
    if (name !== null) {
      const key = suggestStoreKey(name)
      return NextResponse.json({ key, problem: key ? storeKeyProblem(key) : 'Type a name first.' })
    }
    return NextResponse.json({ stores: withPeople })
  } catch (error) {
    return errorResponse(error, 'list stores')
  }
}

export async function POST(request: Request) {
  const auth = await platformAdminAuth(request)
  if (!auth.ok) return auth.response
  const body = (await readJson(request)) as { key?: unknown; name?: unknown; ownerUserId?: unknown } | null
  if (!body || typeof body.key !== 'string' || typeof body.name !== 'string' || typeof body.ownerUserId !== 'number') {
    return NextResponse.json({ error: 'Give the store a name, an address and an owner.' }, { status: 400 })
  }
  try {
    const store = await createStore({ key: body.key, name: body.name, ownerUserId: body.ownerUserId }, auth.session.username)
    return NextResponse.json(store, { status: 201 })
  } catch (error) {
    return errorResponse(error, 'create store')
  }
}
