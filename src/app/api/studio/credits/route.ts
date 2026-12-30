// ZP-1666: the business's Studio credits. OWNER only. On a single-shop server there are none.
//   GET   -> { balance: StudioBalance | null }
//   POST { action: 'agree', version, price } | { action: 'ask', credits } | { action: 'take-back' } -> { balance }   the owner alone
//   PATCH { monthlyLimit: number | null } -> { balance }
import { NextResponse } from 'next/server'
import { currentBusiness } from '@/lib/business-context'
import prisma from '@/lib/db'
import { authorize, OWNER_ONLY } from '@/lib/api-auth'
import { agree, studioAgreement } from '@/lib/plans/agreements'
import { billingSetup, cancelBill, makeBill } from '@/lib/plans/bills'
import { STUDIO } from '@/lib/plans/stages'
import { askForCredits, openRequest, takeBack } from '@/lib/studio/requests'
import { creditsOn, readBalance, setMonthlyLimit } from '@/lib/studio/credits'
import { MONTHLY_LIMIT_MAX } from '@/lib/studio/prices'
import { badRequest, errorResponse, notFound, readJson } from '@/lib/website/http'

/** The bill for what was asked; asking again gives the same one. */
async function billForCredits(who: string) {
  const b = currentBusiness()
  if (b && billingSetup()) await makeBill(prisma, { id: b.id, name: b.brand.name, hosts: b.websites ?? {} }, { kind: 'credits' }, who)
}

export async function GET(request: Request) {
  const auth = await authorize(request, OWNER_ONLY)
  if (!auth.ok) return auth.response
  try {
    return NextResponse.json({ balance: creditsOn() ? await readBalance(prisma) : null })
  } catch (error) {
    return errorResponse(error, 'read Studio credits')
  }
}

export async function POST(request: Request) {
  const auth = await authorize(request, OWNER_ONLY)
  if (!auth.ok) return auth.response
  if (!creditsOn()) return notFound('Studio credits')
  if (auth.session.role !== 'OWNER') return NextResponse.json({ error: 'Only the owner can agree and ask for credits.' }, { status: 403 })
  try {
    const body = ((await readJson(request)) ?? {}) as Record<string, unknown>, who = auth.session.username
    if (body.action === 'agree') await agree(prisma, STUDIO, studioAgreement, body, who)
    else if (body.action === 'ask') { await askForCredits(prisma, body.credits, who); await billForCredits(who) }
    else if (body.action === 'take-back') { const bill = (await openRequest(prisma))?.bill; await (bill ? cancelBill(prisma, bill, who) : takeBack(prisma)) }
    else return badRequest('Unknown action')
    return NextResponse.json({ balance: await readBalance(prisma) })
  } catch (error) {
    return errorResponse(error, 'save')
  }
}

export async function PATCH(request: Request) {
  const auth = await authorize(request, OWNER_ONLY)
  if (!auth.ok) return auth.response
  if (!creditsOn()) return notFound('Studio credits')
  const limit = ((await readJson(request)) as { monthlyLimit?: unknown } | undefined)?.monthlyLimit
  if (limit !== null && !(typeof limit === 'number' && Number.isInteger(limit) && limit >= 0 && limit <= MONTHLY_LIMIT_MAX)) {
    return badRequest('Enter a whole number of credits, or leave it empty for no limit.', 'monthlyLimit')
  }
  try {
    await setMonthlyLimit(prisma, limit)
    return NextResponse.json({ balance: await readBalance(prisma) })
  } catch (error) {
    return errorResponse(error, 'save the Studio limit')
  }
}
