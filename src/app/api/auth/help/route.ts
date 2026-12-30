// ZP-1557: somebody of Vyra comes into this shop, while its owner allows it. 404 on a single shop.
//   POST { name, password, code, reason } -> { ok } and a session cookie that ends with the visit
import { NextResponse } from 'next/server'
import { createHelpToken } from '@/lib/auth'
import { currentBusiness } from '@/lib/business-context'
import prisma from '@/lib/db'
import { AUTH_COOKIE_NAME } from '@/lib/session-cookie'
import { signInLimit, waitWords } from '@/lib/sign-in-limit'
import { comeIn } from '@/lib/support/service'
import { errorResponse, notFound, readJson } from '@/lib/website/http'

export async function POST(request: Request) {
  if (!currentBusiness()) return notFound('Page')
  try {
    const body = ((await readJson(request)) ?? {}) as Record<string, unknown>
    // One count for all shops, so somebody guessing cannot begin again at the next shop.
    const attempt = signInLimit.take('vyra-staff', String(body.name ?? ''), request.headers)
    if (!attempt.ok) return NextResponse.json({ error: waitWords(attempt.seconds) }, { status: 429, headers: { 'retry-after': String(attempt.seconds) } })
    const visit = await comeIn(prisma, body)
    attempt.right()
    const response = NextResponse.json({ ok: true }, { headers: { 'cache-control': 'no-store' } })
    response.cookies.set(AUTH_COOKIE_NAME, await createHelpToken(visit), { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/', expires: visit.endsAt })
    return response
  } catch (error) { return errorResponse(error, 'come in to help') }
}
