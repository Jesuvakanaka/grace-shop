// ZP-1331: put back on show the products of one website that wait for a yes. Owner or manager only; 404 on a single-shop server.
//   POST { items: [{ id, seen }] } -> { results: [{ id, name, ok: true } | { id, name, ok: false, reason, stale? }] }
// `seen` is what the list showed for that product (WebsiteProduct.seen): a yes counts only for exactly that. One that changed since is told so (stale).
// Each product by itself: one that cannot be shown is told with its reason and stops no other.
import { NextResponse } from 'next/server'
import { runsShop } from '@/lib/access'
import { authorize, OWNER_ONLY } from '@/lib/api-auth'
import prisma from '@/lib/db'
import { badRequest, errorResponse, readJson } from '@/lib/website/http'
import { revalidateStorefront } from '@/lib/website/revalidate'
import { approveWaiting } from '@/lib/websites/service'

const APPROVE_MAX = 200

export async function POST(request: Request, { params }: { params: Promise<{ site: string }> }) {
  const auth = await authorize(request, OWNER_ONLY)
  if (!auth.ok) return auth.response
  if (!runsShop(auth.session.role)) return NextResponse.json({ error: 'Only the owner or a manager can do this.' }, { status: 403 })
  const items = ((await readJson(request)) as { items?: unknown } | null)?.items
  if (!Array.isArray(items) || !items.length || items.length > APPROVE_MAX) return badRequest(`Choose between 1 and ${APPROVE_MAX} products.`)
  if (!items.every((x): x is { id: number; seen: string } => !!x && Number.isInteger(x.id) && x.id > 0 && typeof x.seen === 'string' && /^[0-9a-f]{20}$/.test(x.seen))) return badRequest('Open the list again, then say yes: each product must come with what you looked at.')
  try {
    const results = await approveWaiting(prisma, (await params).site, items.map(({ id, seen }) => ({ id, seen })), auth.session.username)
    revalidateStorefront()
    return NextResponse.json({ results })
  } catch (error) {
    return errorResponse(error, 'approve website products')
  }
}
