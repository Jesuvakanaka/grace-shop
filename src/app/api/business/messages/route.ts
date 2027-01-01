// ZP-1668: the owner's messages from Vyra. OWNER only; 404 on a single-shop server.
// Reading them is part of GET /api/business/plan.
//   POST { seen: id }   -> { ok }          every message up to this one was on the screen
//   POST { phone }      -> { phone }       where Vyra may write to this owner; empty takes it away
//   POST { email?, optionalOff? } -> { email, optionalOff }   where notices go by themselves; whether the helpful ones are wanted
import { NextResponse } from 'next/server'
import { authorize, OWNER_ONLY } from '@/lib/api-auth'
import { currentBusiness } from '@/lib/business-context'
import prisma from '@/lib/db'
import { saveNoticeChoices } from '@/lib/plans/delivery'
import { markSeen, savePhone } from '@/lib/plans/message-store'
import { badRequest, errorResponse, notFound, readJson } from '@/lib/website/http'

export async function POST(request: Request) {
  const auth = await authorize(request, OWNER_ONLY)
  if (!auth.ok) return auth.response
  if (!currentBusiness()) return notFound('Messages')
  try {
    const body = ((await readJson(request)) ?? {}) as Record<string, unknown>
    if (Number.isSafeInteger(body.seen) && (body.seen as number) > 0 && (body.seen as number) < 2 ** 31) { await markSeen(prisma, body.seen as number); return NextResponse.json({ ok: true }) }
    if (body.email !== undefined || body.optionalOff !== undefined) return NextResponse.json(await saveNoticeChoices(prisma, auth.session.userId, { email: body.email, optionalOff: body.optionalOff }))
    if (typeof body.phone === 'string') return NextResponse.json({ phone: await savePhone(prisma, auth.session.userId, body.phone) })
    return badRequest('Nothing to save.')
  } catch (error) {
    return errorResponse(error, 'save')
  }
}
