import { randomUUID } from 'node:crypto'
import db from '@/lib/db'
import { lockLedger } from '@/lib/ledger-write'
import { authorizePos, posSalesEnabled } from '@/lib/pos/access'
import { prepareImage, privateHeaders } from '@/lib/pos/evidence'
import { WebsiteError } from '@/lib/website/http'

const reply = (error: string, status: number) => Response.json({ error }, { status, headers: privateHeaders })

export async function POST(request: Request) {
  const auth = await authorizePos(request, 'register')
  if (!auth.ok) return auth.response
  if (!posSalesEnabled()) return new Response(null, { status: 404 })
  const { userId, shop } = auth.session
  const field = (name: string) => request.headers.get('x-' + name)
  const splitId = field('split')
  const source = field('channel')
  const confirmation = field('confirmation')
  if (!shop || !splitId || (source !== 'CARD_CLEARING' && source !== 'BANK')) return reply('Choose a payment.', 400)
  if (confirmation !== (source === 'BANK' ? 'BANK_CREDITED' : 'TERMINAL_APPROVED') || field('redacted') !== 'yes') {
    return reply('A redacted merchant record and confirmed merchant result are required.', 409)
  }
  const merchantTime = new Date(field('merchant-time') ?? '')
  if (!Number.isFinite(+merchantTime) || +merchantTime > Date.now() || +merchantTime < Date.UTC(2000, 0)) {
    return reply('Check the merchant transaction time.', 400)
  }
  const where = { id: splitId, operatorId: userId, shopKey: shop, saleId: null }
  const row = await db.posSplit.findFirst({ where, include: { parts: true } })
  const part = row?.parts.find(p => p.channel === source)
  if (!part) return reply('Payment unavailable.', 404)
  if (field('reference') !== part.providerReference || field('amount') !== String(part.amountCents)) {
    return reply('Check the reference and USD amount.', 409)
  }
  try {
    const { image, digest, days } = await prepareImage(request)
    await db.$transaction(async tx => {
      await lockLedger(tx)
      if (!await tx.posSplit.findFirst({ where })) throw new WebsiteError(409, 'Check the completed receipt.')
      const existing = await tx.paymentEvidence.findFirst({
        where: { splitId, source }, select: { digest: true, merchantTime: true, expiresAt: true },
      })
      if (existing && existing.expiresAt > new Date()) {
        if (existing.digest !== digest || existing.merchantTime?.getTime() !== +merchantTime) {
          throw new WebsiteError(409, 'Already confirmed. Reopen payment lookup.')
        }
        return
      }
      const now = new Date()
      const data = { merchantTime, confirmation, uploadedBy: userId, digest, image: new Uint8Array(image),
        createdAt: now, expiresAt: new Date(+now + days * 86400000) }
      if (existing) {
        await tx.paymentEvidence.updateMany({ where: { splitId, source, paymentId: null }, data })
      } else {
        await tx.paymentEvidence.create({ data: {
          ...data, shopKey: shop, splitId, source, objectKey: 'private/receipts/' + randomUUID(),
        }, select: { objectKey: true } })
      }
      await tx.posSplitPart.update({ where: { splitId_channel: { splitId, channel: source } }, data: { verifiedAt: now } })
    })
    return Response.json({ saved: true }, { headers: privateHeaders })
  } catch (error) {
    return error instanceof WebsiteError ? reply(error.message, error.status)
      : reply('Check payment lookup before retrying the upload. Do not charge again.', 500)
  }
}
