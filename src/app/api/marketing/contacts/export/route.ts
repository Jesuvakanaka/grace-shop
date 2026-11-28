// ZP-1120 (MM-15-AC5): download the contacts as a CSV file. OWNER only; the activity log records the count, never names.
import prisma from '@/lib/db'
import { marketingAuth } from '@/lib/marketing/guard'
import { exportContacts } from '@/lib/marketing/privacy'
import { errorResponse } from '@/lib/website/http'

export async function GET(request: Request) {
  const auth = await marketingAuth(request)
  if (!auth.ok) return auth.response
  try {
    const { csv } = await exportContacts(prisma, auth.session.username)
    const day = new Date().toISOString().slice(0, 10)
    return new Response(csv, {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="vyra-contacts-${day}.csv"`,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  } catch (error) {
    return errorResponse(error, 'export contacts')
  }
}
