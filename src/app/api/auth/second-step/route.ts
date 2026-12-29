// ZP-1647: a person's own second step at sign-in. 404 on a single shop.
//   GET -> { on, spare }
//   POST { action: 'start', password } -> { secret, link, square }     shown once; sign-in does not change yet
//   POST { action: 'on', code } -> { on, spare, codes }                every other phone is signed out
//   POST { action: 'off', password, code } -> { on, spare }
//   POST { action: 'spare', code } -> { on, spare, codes }
import { NextResponse } from 'next/server'
import { authorize } from '@/lib/api-auth'
import { currentBusiness } from '@/lib/business-context'
import prisma from '@/lib/db'
import { renewSpare, start, stateOf, turnOff, turnOn } from '@/lib/second-step'
import { AUTH_COOKIE_NAME, signedInResponse } from '@/lib/session-cookie'
import { signInLimit, waitWords } from '@/lib/sign-in-limit'
import { badRequest, errorResponse, notFound, readJson } from '@/lib/website/http'

const answer = (body: unknown) => NextResponse.json(body, { headers: { 'cache-control': 'no-store' } })

export async function GET(request: Request) {
  const auth = await authorize(request)
  if (!auth.ok) return auth.response
  if (!currentBusiness()) return notFound('Page')
  try {
    return answer(stateOf(await prisma.user.findUniqueOrThrow({ where: { id: auth.session.userId } })))
  } catch (error) { return errorResponse(error, 'second step') }
}

export async function POST(request: Request) {
  const auth = await authorize(request)
  if (!auth.ok) return auth.response
  const shop = currentBusiness()
  if (!shop) return notFound('Page')
  try {
    const body = ((await readJson(request)) ?? {}) as Record<string, unknown>
    const user = await prisma.user.findUniqueOrThrow({ where: { id: auth.session.userId } })
    // The same limit as sign-in: a borrowed phone is no place to guess a password or a code.
    const attempt = signInLimit.take(shop.id, user.username, request.headers)
    if (!attempt.ok) return NextResponse.json({ error: waitWords(attempt.seconds) }, { status: 429, headers: { 'retry-after': String(attempt.seconds) } })
    if (body.action === 'start') {
      const made = await start(prisma, user, body.password, shop.brand.name)
      attempt.right()
      return answer(made)
    }
    if (body.action === 'on') {
      const { user: now, codes } = await turnOn(prisma, user, body.code)
      attempt.right()
      const done = answer({ ...stateOf(now), codes }), session = (await signedInResponse(now)).cookies.get(AUTH_COOKIE_NAME)
      if (session) done.cookies.set(session)
      return done
    }
    if (body.action === 'off') {
      const now = await turnOff(prisma, user, body.password, body.code)
      attempt.right()
      return answer(stateOf(now))
    }
    if (body.action === 'spare') {
      const { user: now, codes } = await renewSpare(prisma, user, body.code)
      attempt.right()
      return answer({ ...stateOf(now), codes })
    }
    return badRequest('Unknown action')
  } catch (error) { return errorResponse(error, 'second step') }
}
