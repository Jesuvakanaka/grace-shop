import sharp from 'sharp'
import { POST } from '../src/app/api/pos/splits/proof/route'

export async function proof(token: string, id: string, channel: string, amount: number, reference: string,
  result = channel === 'BANK' ? 'BANK_CREDITED' : 'TERMINAL_APPROVED', invalid = false) {
  const image = await sharp({ create: { width: 48, height: 24, channels: 3, background: '#ffffff' } }).png().toBuffer()
  return POST(new Request('http://localhost/api/pos/splits/proof', {
    method: 'POST', body: invalid ? 'invalid' : new Uint8Array(image),
    headers: { cookie: 'auth-token=' + token, 'Content-Type': 'image/png', 'X-Split': id, 'X-Channel': channel,
      'X-Amount': String(amount), 'X-Reference': reference, 'X-Confirmation': result,
      'X-Merchant-Time': '2025-01-01T10:00:00+02:00', 'X-Redacted': 'yes' },
  }))
}
