// ZP-1128 (MM-12): the owner's follow-up tasks. OWNER only. A task never sends anything.
import { NextResponse } from 'next/server'
import prisma from '@/lib/db'
import { createFollowUp, FOLLOW_UP_VIEWS, listFollowUps, type FollowUpView } from '@/lib/marketing/followups'
import { marketingAuth } from '@/lib/marketing/guard'
import { errorResponse, readJson } from '@/lib/website/http'

export async function GET(request: Request) {
  const auth = await marketingAuth(request)
  if (!auth.ok) return auth.response
  try {
    const u = new URL(request.url)
    const v = u.searchParams.get('view') ?? 'due'
    const view: FollowUpView = (FOLLOW_UP_VIEWS as readonly string[]).includes(v) ? (v as FollowUpView) : 'due'
    const limit = Math.min(Math.max(Number(u.searchParams.get('limit')) || 0, 0), 200) || undefined
    return NextResponse.json(await listFollowUps(prisma, { view, limit }))
  } catch (error) {
    return errorResponse(error, 'list follow-ups')
  }
}

export async function POST(request: Request) {
  const auth = await marketingAuth(request)
  if (!auth.ok) return auth.response
  try {
    return NextResponse.json(await createFollowUp(prisma, await readJson(request), auth.session.username), { status: 201 })
  } catch (error) {
    return errorResponse(error, 'add follow-up')
  }
}
