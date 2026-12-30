// ZP-1557: the owner opens the shop for Vyra's help, and ends it. OWNER only; 404 on a single-shop server.
//   GET -> HelpState
//   POST { action: 'open', reason, hours: 1 | 24 | 72, mayChange, password } | { action: 'end' } -> HelpState
import { NextResponse } from 'next/server'
import { authorize, OWNER_ONLY } from '@/lib/api-auth'
import { currentBusiness } from '@/lib/business-context'
import prisma from '@/lib/db'
import { signInLimit, waitWords } from '@/lib/sign-in-limit'
import { endHelp, openHelp, readHelp } from '@/lib/support/service'
import { badRequest, errorResponse, notFound, readJson } from '@/lib/website/http'

export async function GET(request: Request) {
  const auth = await authorize(request, OWNER_ONLY)
  if (!auth.ok) return auth.response
  if (!currentBusiness()) return notFound('Page')
  try { return NextResponse.json(await readHelp(prisma), { headers: { 'cache-control': 'no-store' } }) } catch (error) { return errorResponse(error, 'read the help list') }
}
export async function POST(request: Request) {
  const auth = await authorize(request, OWNER_ONLY)
  if (!auth.ok) return auth.response
  const business = currentBusiness()
  if (!business) return notFound('Page')
  try {
    const body = ((await readJson(request)) ?? {}) as Record<string, unknown>, { userId, username } = auth.session
    if (body.action === 'end') await endHelp(prisma, username)
    else if (body.action === 'open') {
      const attempt = signInLimit.take(business.id, username, request.headers)
      if (!attempt.ok) return NextResponse.json({ error: waitWords(attempt.seconds) }, { status: 429, headers: { 'retry-after': String(attempt.seconds) } })
      await openHelp(prisma, { userId, username, reason: body.reason, hours: body.hours, mayChange: body.mayChange, password: body.password })
      attempt.right()
    } else return badRequest('Unknown action')
    return NextResponse.json(await readHelp(prisma))
  } catch (error) { return errorResponse(error, 'open the shop for help') }
}
