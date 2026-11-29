// ZP-1128 (MM-12) step 4: start a message draft from a suggestion. OWNER only. This only writes a draft:
// sending is the normal approval and the one send point, never this route.
import { NextResponse } from 'next/server'
import prisma from '@/lib/db'
import { marketingAuth } from '@/lib/marketing/guard'
import { createSuggestedDraft, suggestionProducts } from '@/lib/marketing/suggestions'
import { errorResponse, readJson } from '@/lib/website/http'

export async function GET(request: Request) {
  const auth = await marketingAuth(request)
  if (!auth.ok) return auth.response
  try {
    return NextResponse.json({ products: await suggestionProducts(prisma, new URL(request.url).searchParams.get('q')) })
  } catch (error) {
    return errorResponse(error, 'list products for a suggestion')
  }
}

export async function POST(request: Request) {
  const auth = await marketingAuth(request)
  if (!auth.ok) return auth.response
  try {
    return NextResponse.json(await createSuggestedDraft(prisma, await readJson(request), auth.session.username), { status: 201 })
  } catch (error) {
    return errorResponse(error, 'start a message from a suggestion')
  }
}
