// ZP-1331: put back on show the products of one website that wait for a yes. Owner or manager only; 404 on a single-shop server.
//   POST { ids: number[] } -> { results: [{ id, name, ok: true } | { id, name, ok: false, reason }] }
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
  const ids = ((await readJson(request)) as { ids?: unknown } | null)?.ids
  if (!Array.isArray(ids) || !ids.length || ids.length > APPROVE_MAX || !ids.every((x) => Number.isInteger(x) && x > 0)) return badRequest(`Choose between 1 and ${APPROVE_MAX} products.`)
  try {
    const results = await approveWaiting(prisma, (await params).site, ids as number[], auth.session.username)
    revalidateStorefront()
    return NextResponse.json({ results })
  } catch (error) {
    return errorResponse(error, 'approve website products')
  }
}
