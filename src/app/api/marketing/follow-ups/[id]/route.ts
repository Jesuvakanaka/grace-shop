// ZP-1128 (MM-12): mark one follow-up as done or not needed. OWNER only. Sends nothing.
import { NextResponse } from 'next/server'
import prisma from '@/lib/db'
import { closeFollowUp } from '@/lib/marketing/followups'
import { marketingAuth } from '@/lib/marketing/guard'
import { asObject } from '@/lib/marketing/validate'
import { badRequest, errorResponse, readJson } from '@/lib/website/http'
import { parseIdParam } from '@/lib/website/validation'

type Ctx = { params: Promise<{ id: string }> }

export async function POST(request: Request, { params }: Ctx) {
  const auth = await marketingAuth(request)
  if (!auth.ok) return auth.response
  const id = parseIdParam((await params).id)
  if (!id) return badRequest('Invalid follow-up id')
  try {
    const body = asObject(await readJson(request))
    return NextResponse.json(await closeFollowUp(prisma, id, String(body.action ?? ''), auth.session.username))
  } catch (error) {
    return errorResponse(error, 'close follow-up')
  }
}
