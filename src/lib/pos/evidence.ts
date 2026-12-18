import { createHash, randomUUID } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import sharp from 'sharp'
import type { Session } from '@/lib/auth'
import db from '@/lib/db'
import { currentShopKey } from '@/lib/shop-key'
import { WebsiteError } from '@/lib/website/http'

export const privateHeaders = {
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
  'Cross-Origin-Resource-Policy': 'same-origin',
}

export function accessiblePayments(actor: Session): Prisma.SalePaymentWhereInput {
  const shopKey = currentShopKey()
  if (actor.shop !== shopKey) throw new WebsiteError(403, 'Wrong shop.')
  return {
    shopKey,
    account: { channel: { in: ['ECOCASH', 'BANK', 'CARD_CLEARING'] } },
    providerReference: { not: null },
    sale: { OR: [
      { posReceipt: { is: { shopKey, ...(actor.role === 'STAFF' && { operatorId: actor.userId }) } } },
      // The current deployment has one shop per database. Pending drafts
      // have no posted receipt yet and carry the creating session username.
      { posReceipt: null, paymentType: 'POS', ...(actor.role === 'STAFF' && { createdBy: actor.username }) },
    ] },
  }
}

const limit = 5 * 1024 * 1024
async function readImage(request: Request) {
  const type = request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
  if (!request.body || !type || !['image/jpeg', 'image/png', 'image/webp'].includes(type)) {
    throw new WebsiteError(415, 'Choose a JPEG, PNG or WebP image.')
  }
  const tooLarge = new WebsiteError(413, 'Choose an image under 5 MB.')
  if (Number(request.headers.get('content-length')) > limit) throw tooLarge
  const reader = request.body.getReader()
  const parts: Uint8Array[] = []
  let size = 0
  while (true) {
    const { value, done } = await reader.read()
    if (done) break
    size += value.length
    if (size > limit) {
      await reader.cancel()
      throw tooLarge
    }
    parts.push(value)
  }
  const raw = Buffer.concat(parts)
  const invalid = new WebsiteError(415, 'Choose a valid, single-frame receipt image.')
  // Reject document formats before passing bytes to any image decoder.
  if (!(raw.subarray(0, 3).equals(Buffer.from([255,216,255])) ||
    raw.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])) ||
    (raw.toString('ascii', 0, 4) === 'RIFF' && raw.toString('ascii', 8, 12) === 'WEBP'))) throw invalid
  try {
    const input = sharp(raw, { limitInputPixels: 24000000, failOn: 'warning' })
    const meta = await input.metadata()
    if ('image/' + meta.format !== type || (meta.pages ?? 1) !== 1) throw invalid
    // Re-encode without EXIF, GPS, original file name or trailing payloads.
    const bytes = await input.rotate().resize(2400, 2400, { fit: 'inside', withoutEnlargement: true })
      .flatten({ background: 'white' }).jpeg({ quality: 88 }).toBuffer()
    if (bytes.length > limit) throw tooLarge
    return bytes
  } catch (error) {
    throw error instanceof WebsiteError ? error : invalid
  }
}

export async function purgeExpiredEvidence() {
  return db.paymentEvidence.updateMany({
    where: { shopKey: currentShopKey(), expiresAt: { lte: new Date() }, image: { not: null } },
    data: { image: null },
  })
}

export async function attachEvidence(actor: Session, paymentId: number, request: Request) {
  const where = { ...accessiblePayments(actor), id: paymentId, state: { not: 'FAILED' as const } }
  const missing = new WebsiteError(404, 'Payment unavailable.')
  if (!await db.salePayment.findFirst({ where, select: { id: true } })) throw missing
  const { image, digest, days } = await prepareImage(request)
  const shopKey = currentShopKey()
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "SalePayment" WHERE id = ${paymentId} FOR UPDATE`
    const payment = await tx.salePayment.findFirst({ where, select: { account: { select: { channel: true } } } })
    if (!payment) throw missing
    const saved = await tx.paymentEvidence.findUnique({
      where: { paymentId }, select: { digest: true, uploadedBy: true, expiresAt: true },
    })
    if (saved) {
      if (saved.expiresAt <= new Date() || saved.digest !== digest || saved.uploadedBy !== actor.userId) {
        throw new WebsiteError(409, 'This payment already has a merchant copy.')
      }
      return false
    }
    await tx.paymentEvidence.create({ data: {
      shopKey, paymentId, objectKey: 'private/receipts/' + randomUUID(), source: payment.account.channel,
      uploadedBy: actor.userId, expiresAt: new Date(Date.now() + days * 86400000), digest, image: new Uint8Array(image),
    }, select: { paymentId: true } })
    return true
  })
}

export async function prepareImage(request: Request) {
  const image = await readImage(request)
  const digest = createHash('sha256').update(image).digest('hex')
  const days = Number(process.env.GRACE_EVIDENCE_RETENTION_DAYS ?? 30)
  if (!Number.isInteger(days) || days < 1 || days > 3650) throw new WebsiteError(503, 'Check evidence retention settings.')
  return { image, digest, days }
}
