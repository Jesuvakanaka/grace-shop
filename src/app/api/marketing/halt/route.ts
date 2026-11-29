// ZP-1120 (MM-15-AC6): GET what still has to stop on a platform; POST stops everything now. OWNER of this shop only.
// POST body: { reason? }. Stopping is never refused for being out of date: it only turns things off.
import { NextResponse } from 'next/server'
import prisma from '@/lib/db'
import { marketingAuth } from '@/lib/marketing/guard'
import { haltAll, pendingStops } from '@/lib/marketing/halt'
import { takeReason } from '@/lib/marketing/audit'
import { asObject } from '@/lib/marketing/validate'
import { errorResponse, readJson } from '@/lib/website/http'
import { liveFetch } from '@/lib/marketing/live-fetch'

export async function GET(request: Request) {
  const auth = await marketingAuth(request)
  if (!auth.ok) return auth.response
  try {
    return NextResponse.json(await pendingStops(prisma))
  } catch (error) {
    return errorResponse(error, 'read pending stops')
  }
}

export async function POST(request: Request) {
  const auth = await marketingAuth(request)
  if (!auth.ok) return auth.response
  try {
    const body = asObject(await readJson(request).catch(() => ({})))
    const reason = takeReason(body)
    const actor = { username: auth.session.username, role: auth.session.role }
    return NextResponse.json(await haltAll(prisma, actor, reason, { fetch: liveFetch() }))
  } catch (error) {
    return errorResponse(error, 'stop marketing')
  }
}
