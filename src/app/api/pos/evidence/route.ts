import db from '@/lib/db'
import { authorizePos } from '@/lib/pos/access'
import { accessiblePayments, privateHeaders, purgeExpiredEvidence } from '@/lib/pos/evidence'

export async function GET(request: Request) {
  const auth = await authorizePos(request, 'register')
  if (!auth.ok) return auth.response
  const saleId = Number(new URL(request.url).searchParams.get('sale'))
  if (!Number.isInteger(saleId) || saleId <= 0 || saleId > 2147483647) {
    return Response.json({ error: 'Enter a valid sale number.' }, { status: 400, headers: privateHeaders })
  }
  const rows = await db.salePayment.findMany({
    where: { ...accessiblePayments(auth.session), saleId },
    select: { id: true, account: { select: { channel: true } }, state: true, amountCents: true,
      evidence: { select: { shopKey: true, merchantTime: true, createdAt: true, expiresAt: true } } },
  })
  if (auth.session.role === 'OWNER') await purgeExpiredEvidence()
  return Response.json(rows.map(row => {
    const evidence = row.evidence?.shopKey === auth.session.shop ? row.evidence : null
    return { id: row.id, source: row.account.channel, state: row.state, amountCents: row.amountCents,
      merchantTime: evidence?.merchantTime, attachedAt: evidence?.createdAt, expired: !!evidence && evidence.expiresAt <= new Date() }
  }), { headers: privateHeaders })
}
