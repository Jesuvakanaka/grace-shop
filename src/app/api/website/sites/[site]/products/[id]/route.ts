// ZP-975, ZP-1331: what one website shows for one product. 404 on a single-shop server.
//   PUT { title, priceUsd | null, imageKeys, live, seen? } -> { product } | 400 { error, fieldErrors } | 409 when it changed since `seen`
//       From the owner or a manager this is the approval. From anybody else a change to a product on show is kept, off the website, until one of them looks.
//   GET -> { events }: what happened to it on this website, newest first
//   POST { eventId } -> { product }: on show again exactly as that earlier approval had it. Owner or manager only.
import { NextResponse } from 'next/server'
import { runsShop } from '@/lib/access'
import { authorize, OWNER_ONLY } from '@/lib/api-auth'
import prisma from '@/lib/db'
import { badRequest, errorResponse, readJson } from '@/lib/website/http'
import { parseIdParam } from '@/lib/website/validation'
import { goBackTo, offerHistory, saveOffer } from '@/lib/websites/service'
import { checkOffer } from '@/lib/websites/validate'

type Ctx = { params: Promise<{ site: string; id: string }> }

export async function PUT(request: Request, { params }: Ctx) {
  const auth = await authorize(request, OWNER_ONLY)
  if (!auth.ok) return auth.response
  const { site, id } = await params
  const productId = parseIdParam(id)
  if (!productId) return badRequest('Invalid product id')
  const body = await readJson(request), seen = (body as { seen?: unknown } | null)?.seen
  // `seen` is not part of what the website shows: it says what the sender looked at.
  const checked = checkOffer(body && typeof body === 'object' && !Array.isArray(body) ? Object.fromEntries(Object.entries(body).filter(([k]) => k !== 'seen')) : body)
  if (!checked.ok) return NextResponse.json({ error: 'Please fix the highlighted fields', fieldErrors: checked.errors }, { status: 400 })
  try {
    return NextResponse.json({ product: await saveOffer(prisma, site, { productId, ...checked.value }, auth.session.username, runsShop(auth.session.role), 'APPROVED', { seen: typeof seen === 'string' ? seen : undefined }) })
  } catch (error) {
    return errorResponse(error, 'save website product')
  }
}

export async function GET(request: Request, { params }: Ctx) {
  const auth = await authorize(request, OWNER_ONLY)
  if (!auth.ok) return auth.response
  const { site, id } = await params
  const productId = parseIdParam(id)
  if (!productId) return badRequest('Invalid product id')
  try {
    return NextResponse.json({ events: await offerHistory(prisma, site, productId) })
  } catch (error) {
    return errorResponse(error, 'read website product history')
  }
}

export async function POST(request: Request, { params }: Ctx) {
  const auth = await authorize(request, OWNER_ONLY)
  if (!auth.ok) return auth.response
  if (!runsShop(auth.session.role)) return NextResponse.json({ error: 'Only the owner or a manager can do this.' }, { status: 403 })
  const { site, id } = await params
  const productId = parseIdParam(id), body = await readJson(request), eventId = (body as { eventId?: unknown } | null)?.eventId
  if (!productId) return badRequest('Invalid product id')
  if (!Number.isInteger(eventId) || (eventId as number) < 1) return badRequest('Choose which earlier state to go back to.')
  try {
    return NextResponse.json({ product: await goBackTo(prisma, site, productId, eventId as number, auth.session.username, typeof (body as { seen?: unknown }).seen === 'string' ? (body as { seen: string }).seen : undefined) })
  } catch (error) {
    return errorResponse(error, 'go back to an earlier website product')
  }
}
