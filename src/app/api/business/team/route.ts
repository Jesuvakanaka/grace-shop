// ZP-1552: the people of the business. OWNER only; 404 on a single-shop server.
//   GET -> Team
//   POST { action: 'invite', fullName, phone, role } | { action: 'new-link', userId, phone? } -> { team, link: { url, phone, fullName } }
//   POST { action: 'withdraw', inviteId } | { action: 'role', userId, role } | { action: 'remove' | 'let-back', userId } -> { team }
// The link is in this one answer only. It cannot be read again.
import { NextResponse } from 'next/server'
import { authorize, OWNER_ONLY } from '@/lib/api-auth'
import { currentBusiness } from '@/lib/business-context'
import prisma from '@/lib/db'
import { invite, letBack, newLink, readTeam, remove, setRole, withdraw } from '@/lib/team/service'
import { badRequest, errorResponse, notFound, readJson } from '@/lib/website/http'

export async function GET(request: Request) {
  const auth = await authorize(request, OWNER_ONLY)
  if (!auth.ok) return auth.response
  if (!currentBusiness()) return notFound('Team')
  try {
    return NextResponse.json(await readTeam(prisma, auth.session.userId))
  } catch (error) {
    return errorResponse(error, 'read the team')
  }
}

export async function POST(request: Request) {
  const auth = await authorize(request, OWNER_ONLY)
  if (!auth.ok) return auth.response
  const business = currentBusiness()
  if (!business) return notFound('Team')
  const who = auth.session.username
  try {
    const body = ((await readJson(request)) ?? {}) as Record<string, unknown>
    const id = (v: unknown): number => (Number.isInteger(v) && (v as number) > 0 ? (v as number) : 0)
    let made: Awaited<ReturnType<typeof invite>> | null = null
    switch (body.action) {
      case 'invite': made = await invite(prisma, body, who); break
      case 'new-link': made = await newLink(prisma, id(body.userId), body.phone, who); break
      case 'withdraw': await withdraw(prisma, id(body.inviteId), who); break
      case 'role': await setRole(prisma, id(body.userId), body.role, who); break
      case 'remove': await remove(prisma, id(body.userId), who); break
      case 'let-back': await letBack(prisma, id(body.userId), who); break
      default: return badRequest('Unknown action')
    }
    // After the #, so the secret part is never sent to a server or written in its logs. The address is the business's own.
    const link = made && { url: `https://${business.adminHosts[0]}/join#${made.token}`, phone: made.phone, fullName: made.fullName }
    return NextResponse.json({ team: await readTeam(prisma, auth.session.userId), ...(link ? { link } : {}) }, { headers: { 'cache-control': 'no-store' } })
  } catch (error) {
    return errorResponse(error, 'change the team')
  }
}
