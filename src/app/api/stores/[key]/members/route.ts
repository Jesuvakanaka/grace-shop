// Multi-store: who works in a store. Platform admins only.
// GET the people; PUT { userId, role } adds someone or changes their role; PUT { newPerson: { username, fullName,
// password }, role } makes a new sign-in and adds it; DELETE { userId } takes someone out (never the last owner).
import { NextResponse } from 'next/server'
import { hashPassword } from '@/lib/auth'
import { createPerson, getStore, listMembers, removeMember, setMember, type StoreRole } from '@/lib/stores'
import { platformAdminAuth } from '@/lib/stores-api/guard'
import { errorResponse, readJson } from '@/lib/website/http'

type Ctx = { params: Promise<{ key: string }> }

export async function GET(request: Request, { params }: Ctx) {
  const auth = await platformAdminAuth(request)
  if (!auth.ok) return auth.response
  const { key } = await params
  try {
    if (!(await getStore(key))) return NextResponse.json({ error: 'Store not found' }, { status: 404 })
    return NextResponse.json({ members: await listMembers(key) })
  } catch (error) {
    return errorResponse(error, 'list store members')
  }
}

export async function PUT(request: Request, { params }: Ctx) {
  const auth = await platformAdminAuth(request)
  if (!auth.ok) return auth.response
  const { key } = await params
  const body = (await readJson(request)) as { userId?: unknown; role?: unknown; newPerson?: { username?: unknown; fullName?: unknown; password?: unknown } } | null
  const role = body?.role === 'OWNER' || body?.role === 'STAFF' ? (body.role as StoreRole) : null
  if (!body || !role) return NextResponse.json({ error: 'Choose Owner or Staff.' }, { status: 400 })
  try {
    if (!(await getStore(key))) return NextResponse.json({ error: 'Store not found' }, { status: 404 })
    let userId: number
    if (body.newPerson) {
      const p = body.newPerson
      if (typeof p.username !== 'string' || typeof p.fullName !== 'string' || typeof p.password !== 'string') {
        return NextResponse.json({ error: 'Give the new person a username, a name and a password.' }, { status: 400 })
      }
      userId = (await createPerson({ username: p.username, fullName: p.fullName, password: p.password }, hashPassword)).id
    } else if (typeof body.userId === 'number' && Number.isInteger(body.userId)) {
      userId = body.userId
    } else {
      return NextResponse.json({ error: 'Choose a person.' }, { status: 400 })
    }
    await setMember(key, userId, role)
    return NextResponse.json({ members: await listMembers(key) })
  } catch (error) {
    return errorResponse(error, 'set store member')
  }
}

export async function DELETE(request: Request, { params }: Ctx) {
  const auth = await platformAdminAuth(request)
  if (!auth.ok) return auth.response
  const { key } = await params
  const body = (await readJson(request)) as { userId?: unknown } | null
  if (!body || typeof body.userId !== 'number') return NextResponse.json({ error: 'Choose a person.' }, { status: 400 })
  try {
    await removeMember(key, body.userId)
    return NextResponse.json({ members: await listMembers(key) })
  } catch (error) {
    return errorResponse(error, 'remove store member')
  }
}
