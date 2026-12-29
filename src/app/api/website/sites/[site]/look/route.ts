// ZP-1673: POST { sells?, design?, mainColour?, background? } -> { url }: the website in that look, for the owner only and for
// half an hour (src/lib/websites/look.ts). Saves nothing. OWNER only; 404 on a single-shop server.
import { NextResponse } from 'next/server'
import { authorize, OWNER_ONLY } from '@/lib/api-auth'
import prisma from '@/lib/db'
import { errorResponse, readJson } from '@/lib/website/http'
import { LOOK_PARAM, lookOf, signLook } from '@/lib/websites/look'
import { websiteById } from '@/lib/websites/service'
import { checkWebsitePatch } from '@/lib/websites/validate'

export async function POST(request: Request, { params }: { params: Promise<{ site: string }> }) {
  const auth = await authorize(request, OWNER_ONLY)
  if (!auth.ok) return auth.response
  const checked = checkWebsitePatch(await readJson(request))
  if (!checked.ok) return NextResponse.json({ error: 'Please fix the highlighted fields', fieldErrors: checked.errors }, { status: 400 })
  try {
    const site = await websiteById(prisma, (await params).site)
    const token = await signLook(site.id, lookOf({ ...site, ...checked.value }))
    return NextResponse.json({ url: `https://${site.host}/?${LOOK_PARAM}=${token}` }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    return errorResponse(error, 'try a look')
  }
}
