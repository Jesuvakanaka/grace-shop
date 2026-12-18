import db from '@/lib/db'
import { authorizePos, posSalesEnabled } from '@/lib/pos/access'
import { saleLines, type BasketLine } from '@/lib/pos/basket'
import { createSale } from '@/lib/sales'
import { WebsiteError } from '@/lib/website/http'
import { revalidateStorefront } from '@/lib/website/revalidate'

const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })
const include = { proofs: { select: { source: true, expiresAt: true } }, parts: { orderBy: { channel: 'asc' as const } } }

export async function GET(request: Request) {
  const auth = await authorizePos(request, 'register')
  if (!auth.ok) return auth.response
  if (!posSalesEnabled()) return new Response(null, { status: 404 })
  const operatorId = auth.session.userId
  const id = new URL(request.url).searchParams.get('id')
  if (id) {
    const row = await db.posSplit.findFirst({ where: { id, operatorId }, include })
    return row ? reply(row) : reply({ error: 'Payment unavailable.' }, 404)
  }
  const orderBy = { createdAt: 'desc' as const }
  const pending = await db.posSplit.findMany({ where: { operatorId, saleId: null }, include, orderBy })
  const recent = await db.posSplit.findMany({ where: { operatorId, saleId: { not: null } }, include, orderBy, take: 10 })
  return reply([...pending, ...recent])
}

export async function POST(request: Request) {
  const auth = await authorizePos(request, 'register')
  if (!auth.ok) return auth.response
  if (!posSalesEnabled()) return new Response(null, { status: 404 })
  const { action, id, channel, amountCents, reference } = await request.json().catch(() => null) ?? {}
  if (typeof id !== 'string') return reply({ error: 'Select a payment.' }, 400)
  const actor = auth.session
  const where = { id, operatorId: actor.userId }
  const row = await db.posSplit.findFirst({ where, include })
  if (!row) return reply({ error: 'Payment unavailable.' }, 404)
  if (action === 'verify') {
    if (channel === 'BANK' || channel === 'CARD_CLEARING') {
      return reply({ error: 'Save the verified merchant record first.' }, 409)
    }
    const part = row.parts.find(p => p.channel === channel)
    if (!part || part.amountCents !== amountCents || part.providerReference !== reference) {
      return reply({ error: 'Payment details do not match.' }, 409)
    }
    await db.posSplitPart.updateMany({ where: { splitId: id, channel, verifiedAt: null }, data: { verifiedAt: new Date() } })
    return reply(await db.posSplit.findFirstOrThrow({ where, include }))
  }
  if (action !== 'complete') return reply({ error: 'Invalid action.' }, 400)
  try {
    const sale = await createSale({
      saleDate: new Date(), paymentType: 'POS', items: saleLines(row.lines as unknown as BasketLine[]),
      debtorId: row.debtorId ?? undefined,
    }, { actor, requestKey: id, split: true })
    revalidateStorefront()
    return reply({ saleId: sale.id })
  } catch (error) {
    if (error instanceof WebsiteError) return reply({ error: error.message }, error.status)
    return reply({ error: 'Check payment lookup before retrying.' }, 500)
  }
}
