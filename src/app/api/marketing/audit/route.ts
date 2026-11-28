// ZP-1200: recent marketing audit rows, with the names of the records they point at. OWNER only. GET ?limit=&entity=
import { NextResponse } from 'next/server'
import prisma from '@/lib/db'
import { marketingAuth } from '@/lib/marketing/guard'
import { recentAudit } from '@/lib/marketing/audit'
import { activityNames } from '@/lib/marketing/activity-names'
import { errorResponse } from '@/lib/website/http'

export async function GET(request: Request) {
  const auth = await marketingAuth(request)
  if (!auth.ok) return auth.response
  const q = new URL(request.url).searchParams
  try {
    const entries = await recentAudit(prisma, Number(q.get('limit') ?? 50), q.get('entity') ?? undefined)
    // ZP-1120: the records' names, so the activity screen never shows a bare number.
    return NextResponse.json({ entries, names: await activityNames(prisma, entries) })
  } catch (error) {
    return errorResponse(error, 'list marketing audit')
  }
}
