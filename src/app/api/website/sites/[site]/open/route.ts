// ZP-1675: a website that is still private. OWNER only; 404 on a single-shop server.
//   GET -> Opening
//   POST { action: 'arrived', number } -> Opening     a test message reached this number
//   POST { action: 'agree', version, price } -> Opening     what was on the screen; the owner alone
//   POST { action: 'open' } -> Opening | 409 { error, missing }     the owner alone, not a manager
import { NextResponse } from 'next/server'
import { authorize, OWNER_ONLY } from '@/lib/api-auth'
import prisma from '@/lib/db'
import { badRequest, errorResponse, readJson } from '@/lib/website/http'
import { agreeToOpen, numberWorks, openingOf, openWebsite } from '@/lib/websites/opening'
import { websiteById } from '@/lib/websites/service'

type Ctx = { params: Promise<{ site: string }> }

export async function GET(request: Request, { params }: Ctx) {
  const auth = await authorize(request, OWNER_ONLY)
  if (!auth.ok) return auth.response
  try {
    return NextResponse.json(await openingOf(prisma, await websiteById(prisma, (await params).site)))
  } catch (error) { return errorResponse(error, 'read what is missing') }
}

export async function POST(request: Request, { params }: Ctx) {
  const auth = await authorize(request, OWNER_ONLY)
  if (!auth.ok) return auth.response
  try {
    const site = await websiteById(prisma, (await params).site), body = ((await readJson(request)) ?? {}) as Record<string, unknown>
    if (body.action === 'arrived') await numberWorks(prisma, site, body.number)
    else if (body.action === 'open' || body.action === 'agree') {
      if (auth.session.role !== 'OWNER') return NextResponse.json({ error: 'Only the owner can agree and open a website to customers.' }, { status: 403 })
      if (body.action === 'agree') await agreeToOpen(prisma, site, body, auth.session.username)
      else await openWebsite(prisma, site, auth.session.username)
    } else return badRequest('Unknown action')
    return NextResponse.json(await openingOf(prisma, site))
  } catch (error) { return errorResponse(error, 'open the website') }
}
