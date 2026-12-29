// ZP-975: what one website shows for one product. OWNER only; 404 on a single-shop server.
//   PUT { title, priceUsd | null, imageKeys, live } -> { product } | 400 { error, fieldErrors }
import { NextResponse } from 'next/server'
import { authorize, OWNER_ONLY } from '@/lib/api-auth'
import prisma from '@/lib/db'
import { badRequest, errorResponse, readJson } from '@/lib/website/http'
import { parseIdParam } from '@/lib/website/validation'
import { saveOffer } from '@/lib/websites/service'
import { checkOffer } from '@/lib/websites/validate'

export async function PUT(request: Request, { params }: { params: Promise<{ site: string; id: string }> }) {
  const auth = await authorize(request, OWNER_ONLY)
  if (!auth.ok) return auth.response
  const { site, id } = await params
  const productId = parseIdParam(id)
  if (!productId) return badRequest('Invalid product id')
  const checked = checkOffer(await readJson(request))
  if (!checked.ok) return NextResponse.json({ error: 'Please fix the highlighted fields', fieldErrors: checked.errors }, { status: 400 })
  try {
    return NextResponse.json({ product: await saveOffer(prisma, site, { productId, ...checked.value }, auth.session.username) })
  } catch (error) {
    return errorResponse(error, 'save website product')
  }
}
