// ZP-1558: the business's services and until when they run. OWNER only; 404 on a single-shop server.
//   GET                                    -> OwnerPlans
//   POST { service, action: stop | keep }  -> OwnerPlans
import { NextResponse } from 'next/server'
import { authorize, OWNER_ONLY } from '@/lib/api-auth'
import { currentBusiness } from '@/lib/business-context'
import prisma from '@/lib/db'
import { readMessages, syncMessages } from '@/lib/plans/message-store'
import { keep, planDay, readPlans, stop } from '@/lib/plans/service'
import { NO_PLAN, STUDIO, websiteService, type OwnerPlans } from '@/lib/plans/stages'
import { planUse } from '@/lib/plans/usage'
import { badRequest, errorResponse, notFound, readJson } from '@/lib/website/http'
import { readWebsites } from '@/lib/websites/store'

async function ownerPlans(hosts: Record<string, string>, userId: number): Promise<OwnerPlans> {
  const [plans, websites, use] = await Promise.all([readPlans(prisma), readWebsites(prisma, hosts), planUse(prisma)])
  const of = (service: string) => { const { paidUntil, trial, stoppedOn } = plans.get(service) ?? NO_PLAN; return { paidUntil, trial, stoppedOn } }
  await syncMessages(prisma, hosts, use)
  const [messages, me] = await Promise.all([readMessages(prisma), prisma.user.findUnique({ where: { id: userId }, select: { phone: true } })])
  const contact = (process.env.VYRA_SUPPORT_WHATSAPP ?? '').replace(/\D/g, '')
  return {
    today: planDay(), contact: contact || null,
    websites: websites.map((w) => ({ service: websiteService(w.id), name: w.name, host: w.host, open: w.open, plan: of(websiteService(w.id)) })),
    studioOff: !!plans.get(STUDIO)?.stoppedOn, use, messages, phone: me?.phone ?? null,
  }
}

export async function GET(request: Request) {
  const auth = await authorize(request, OWNER_ONLY)
  if (!auth.ok) return auth.response
  const business = currentBusiness()
  if (!business) return notFound('Plan')
  try {
    return NextResponse.json(await ownerPlans(business.websites ?? {}, auth.session.userId))
  } catch (error) {
    return errorResponse(error, 'read the plan')
  }
}

export async function POST(request: Request) {
  const auth = await authorize(request, OWNER_ONLY)
  if (!auth.ok) return auth.response
  const business = currentBusiness()
  if (!business) return notFound('Plan')
  try {
    const { service, action } = ((await readJson(request)) ?? {}) as Record<string, unknown>
    const known = [STUDIO, ...(await readWebsites(prisma, business.websites ?? {})).map((w) => websiteService(w.id))]
    if (typeof service !== 'string' || !known.includes(service)) return notFound('Website')
    if (action !== 'stop' && action !== 'keep') return badRequest('Choose stop or keep.')
    await (action === 'stop' ? stop : keep)(prisma, service, auth.session.username)
    return NextResponse.json(await ownerPlans(business.websites ?? {}, auth.session.userId))
  } catch (error) {
    return errorResponse(error, 'change the plan')
  }
}
