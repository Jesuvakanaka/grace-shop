// ZP-1552: an invited person looks at their link, then chooses a password and is signed in. No session; 404 on a single shop.
//   POST { token } -> { fullName, role, username }
//   POST { token, phone, username?, password } -> the sign-in answer, with its cookie
import { NextResponse } from 'next/server'
import { currentBusiness } from '@/lib/business-context'
import prisma from '@/lib/db'
import { signedInResponse } from '@/lib/session-cookie'
import { join, lookAtInvite } from '@/lib/team/service'
import { errorResponse, notFound, readJson } from '@/lib/website/http'

export async function POST(request: Request) {
  if (!currentBusiness()) return notFound('Link')
  try {
    const body = ((await readJson(request)) ?? {}) as Record<string, unknown>
    if (body.password === undefined) return NextResponse.json(await lookAtInvite(prisma, body.token), { headers: { 'cache-control': 'no-store' } })
    return await signedInResponse(await join(prisma, body))
  } catch (error) {
    return errorResponse(error, 'join')
  }
}
