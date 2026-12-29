// ZP-1672: a website's own address, hours, story and so on. OWNER only; 404 on a single-shop server.
//   GET -> { site, shop } (shop: what the business's Site settings show there)
//   PATCH { contact?, visit?, story?, social?, words? }, each whole or null -> { site, shop } | 400 { error, fieldErrors }
import { NextResponse } from 'next/server'
import { authorize, OWNER_ONLY } from '@/lib/api-auth'
import prisma from '@/lib/db'
import { errorResponse, readJson } from '@/lib/website/http'
import { checkOwnDetails } from '@/lib/websites/own-details'
import { ownDetailsOf, saveOwnDetails } from '@/lib/websites/service'

type Ctx = { params: Promise<{ site: string }> }

export async function GET(request: Request, { params }: Ctx) {
  const auth = await authorize(request, OWNER_ONLY)
  if (!auth.ok) return auth.response
  try {
    return NextResponse.json(await ownDetailsOf(prisma, (await params).site))
  } catch (error) {
    return errorResponse(error, 'read website details')
  }
}

export async function PATCH(request: Request, { params }: Ctx) {
  const auth = await authorize(request, OWNER_ONLY)
  if (!auth.ok) return auth.response
  const checked = checkOwnDetails(await readJson(request))
  if (!checked.ok) return NextResponse.json({ error: 'Please fix the highlighted fields', fieldErrors: checked.errors }, { status: 400 })
  try {
    return NextResponse.json(await saveOwnDetails(prisma, (await params).site, checked.value, auth.session.username))
  } catch (error) {
    return errorResponse(error, 'save website details')
  }
}
