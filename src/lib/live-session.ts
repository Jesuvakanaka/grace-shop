// ZP-1552: who is asking, checked against the business's own list of people on every request, so that somebody the owner
// removed is out at once and a new role counts at once. Only on a server with several businesses; a single shop trusts the
// session until it ends, as before. Server only.
import { multiBusiness } from '@/lib/business-context'
import { getSession } from '@/lib/auth'
import prisma from '@/lib/db'
import { ownerNeedsSecondStep } from '@/lib/second-step-rule'
import { liveHelp } from '@/lib/support/service'

export async function liveSession(request: Request) {
  const session = await getSession(request)
  if (!session || !multiBusiness()) return session && { ...session, needSecondStep: false }
  if (session.help !== undefined) {
    const role = await liveHelp(prisma, session.help, session.username)
    return role && { ...session, role, needSecondStep: false }
  }
  const user = await prisma.user.findUnique({ where: { id: session.userId }, select: { username: true, role: true, active: true, sessionsFrom: true, codeFrom: true } })
  if (!user?.active || user.username !== session.username) return null
  // A session's time is in whole seconds.
  if (user.sessionsFrom && (session.iat ?? 0) < Math.floor(user.sessionsFrom.getTime() / 1000)) return null
  return { ...session, role: user.role, needSecondStep: ownerNeedsSecondStep(user) }
}
