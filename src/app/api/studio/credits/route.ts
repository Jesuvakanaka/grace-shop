// ZP-1666: the business's Studio credits. OWNER only. On a single-shop server there are none.
//   GET   -> { balance: StudioBalance | null }
//   PATCH { monthlyLimit: number | null } -> { balance }
import { NextResponse } from 'next/server'
import prisma from '@/lib/db'
import { authorize, OWNER_ONLY } from '@/lib/api-auth'
import { creditsOn, readBalance, setMonthlyLimit } from '@/lib/studio/credits'
import { MONTHLY_LIMIT_MAX } from '@/lib/studio/prices'
import { badRequest, errorResponse, notFound, readJson } from '@/lib/website/http'

export async function GET(request: Request) {
  const auth = await authorize(request, OWNER_ONLY)
  if (!auth.ok) return auth.response
  try {
    return NextResponse.json({ balance: creditsOn() ? await readBalance(prisma) : null })
  } catch (error) {
    return errorResponse(error, 'read Studio credits')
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
