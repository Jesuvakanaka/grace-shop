import db from '@/lib/db'
import { authorizePos } from '@/lib/pos/access'
import { accessiblePayments, attachEvidence, privateHeaders } from '@/lib/pos/evidence'
import { WebsiteError } from '@/lib/website/http'

type Context = { params: Promise<{ id: string }> }
const missing = () => new Response(null, { status: 404, headers: privateHeaders })
const valid = (id: number) => Number.isInteger(id) && id > 0 && id <= 2147483647

export async function POST(request: Request, { params }: Context) {
  const auth = await authorizePos(request, 'register')
  if (!auth.ok) return auth.response
  const id = Number((await params).id)
  if (!valid(id)) return missing()
  try {
    const created = await attachEvidence(auth.session, id, request)
    return Response.json({ attached: true }, { status: created ? 201 : 200, headers: privateHeaders })
  } catch (error) {
    const known = error instanceof WebsiteError
    return Response.json({ error: known ? error.message : 'Unable to save evidence. Retry the same photo.' },
      { status: known ? error.status : 500, headers: privateHeaders })
  }
}

export async function GET(request: Request, { params }: Context) {
  const auth = await authorizePos(request, 'report')
  if (!auth.ok) return auth.response
  const paymentId = Number((await params).id)
  if (!valid(paymentId)) return missing()
  const evidence = await db.paymentEvidence.findFirst({
    where: { paymentId, shopKey: auth.session.shop, expiresAt: { gt: new Date() }, payment: accessiblePayments(auth.session) },
    select: { image: true },
  })
  if (!evidence?.image) return missing()
  return new Response(new Uint8Array(evidence.image), { headers: {
    ...privateHeaders, 'Content-Type': 'image/jpeg', 'Content-Disposition': 'inline; filename="merchant-copy.jpg"',
    'Content-Security-Policy': "default-src 'none'; sandbox",
  } })
}
