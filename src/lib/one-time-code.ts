// ZP-1647: the six-number codes of code apps (RFC 6238: SHA-1, 30 seconds). Server only, no storage.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
/** 160 random bits, as 32 letters that can be typed into a code app. */
export const newSecret = (): string => Array.from(randomBytes(32), (b) => LETTERS[b & 31]).join('')

function bytesOf(secret: string): Buffer {
  let bits = ''
  for (const c of secret) bits += LETTERS.indexOf(c).toString(2).padStart(5, '0')
  return Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => parseInt(b, 2)))
}
export function codeAt(secret: string, step: number): string {
  const count = Buffer.alloc(8)
  count.writeBigUInt64BE(BigInt(step))
  const mac = createHmac('sha1', bytesOf(secret)).update(count).digest(), from = mac[19] & 15
  return String((mac.readUInt32BE(from) & 0x7fffffff) % 1_000_000).padStart(6, '0')
}
export const stepAt = (ms: number): number => Math.floor(ms / 30_000)
/** The 30 seconds a code belongs to, or null. One before and one after count too: a phone's clock is never exact. */
export function stepOf(secret: string, code: string, now = Date.now()): number | null {
  if (!/^\d{6}$/.test(code)) return null
  return [0, -1, 1].map((d) => stepAt(now) + d).find((s) => timingSafeEqual(Buffer.from(codeAt(secret, s)), Buffer.from(code))) ?? null
}
/** What a code app reads, from a square or a link. */
export const appLink = (shop: string, username: string, secret: string): string => {
  const name = shop.replace(/:/g, ' ').trim()
  return `otpauth://totp/${encodeURIComponent(name)}:${encodeURIComponent(username)}?secret=${secret}&issuer=${encodeURIComponent(name)}`
}
