// Multi-store: everyone who can sign in, to pick a store's owner or staff. Platform admins only.
import { NextResponse } from 'next/server'
import { listPeople } from '@/lib/stores'
import { platformAdminAuth } from '@/lib/stores-api/guard'
import { errorResponse } from '@/lib/website/http'

export async function GET(request: Request) {
  const auth = await platformAdminAuth(request)
  if (!auth.ok) return auth.response
  try {
    return NextResponse.json({ people: await listPeople() })
  } catch (error) {
    return errorResponse(error, 'list people')
  }
}
