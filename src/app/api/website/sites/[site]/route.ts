// ZP-975: one website of the business. OWNER only; 404 on a single-shop server.
//   GET ?q=&page=1&showing=1&waiting=1 -> { site, products, total, pageSize, waiting, designs } (designs: those in its plan)
//   PATCH { name?, tagline?, logoKey?, whatsappNumber?, sells?, design?, mainColour?, background? } -> { site } | 400 { error, fieldErrors }
import { NextResponse } from 'next/server'
import { authorize, OWNER_ONLY } from '@/lib/api-auth'
import prisma from '@/lib/db'
import { designsFor } from '@/lib/plans/usage'
import { errorResponse, readJson } from '@/lib/website/http'
import { listWebsiteProducts, saveWebsite } from '@/lib/websites/service'
import { checkWebsitePatch } from '@/lib/websites/validate'

type Ctx = { params: Promise<{ site: string }> }

export async function GET(request: Request, { params }: Ctx) {
  const auth = await authorize(request, OWNER_ONLY)
  if (!auth.ok) return auth.response
  const query = new URL(request.url).searchParams
  const page = Number(query.get('page') ?? 1)
  if (!Number.isInteger(page) || page < 1 || page > 10_000) return NextResponse.json({ error: 'Invalid page' }, { status: 400 })
  try {
    const q = (query.get('q') ?? '').trim().slice(0, 100)
    const { site } = await params, found = await listWebsiteProducts(prisma, site, { q, page, showing: query.get('showing') === '1', waiting: query.get('waiting') === '1' })
    return NextResponse.json({ ...found, designs: await designsFor(prisma, site) })
  } catch (error) {
    return errorResponse(error, 'read website')
  }
}

export async function PATCH(request: Request, { params }: Ctx) {
  const auth = await authorize(request, OWNER_ONLY)
  if (!auth.ok) return auth.response
  const checked = checkWebsitePatch(await readJson(request))
  if (!checked.ok) return NextResponse.json({ error: 'Please fix the highlighted fields', fieldErrors: checked.errors }, { status: 400 })
  try {
    return NextResponse.json({ site: await saveWebsite(prisma, (await params).site, checked.value, auth.session.username) })
  } catch (error) {
    return errorResponse(error, 'save website')
  }
}
