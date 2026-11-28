// VYRA Marketing hub (ZP-1200): channel tokens at rest. AES-256-GCM, never logged. Server only.
// ZP-1120 (MM-15-AC4): the key comes from MARKETING_TOKEN_KEY; production never falls back to JWT_SECRET for new tokens.
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto'
import { legacyMarketingKeyMaterial, marketingKeyMaterial } from './keys'

const INFO = 'grace-marketing-tokens-v1'

const derive = (material: string | Uint8Array) => Buffer.from(hkdfSync('sha256', material, Buffer.alloc(0), INFO, 32))
const key = (): Buffer => derive(marketingKeyMaterial())

function open(parts: string[], k: Buffer): string {
  const decipher = createDecipheriv('aes-256-gcm', k, Buffer.from(parts[1], 'base64'))
  decipher.setAuthTag(Buffer.from(parts[2], 'base64'))
  return Buffer.concat([decipher.update(Buffer.from(parts[3], 'base64')), decipher.final()]).toString('utf8')
}

/** `v1:<iv b64>:<tag b64>:<ciphertext b64>` */
export function encryptSecret(plain: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key(), iv)
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  return `v1:${iv.toString('base64')}:${cipher.getAuthTag().toString('base64')}:${data.toString('base64')}`
}

/** Throws when the value is malformed, tampered with, or the key changed. */
export function decryptSecret(stored: string): string {
  const parts = stored.split(':')
  if (parts.length !== 4 || parts[0] !== 'v1') throw new Error('Unreadable saved credentials.')
  const legacy = legacyMarketingKeyMaterial()
  let current: Buffer | null = null
  try { current = key() } catch (e) { if (!legacy) throw e }
  // Tokens saved before MARKETING_TOKEN_KEY was set were encrypted with a key from JWT_SECRET: still readable.
  for (const k of [current, legacy ? derive(legacy) : null]) {
    if (!k) continue
    try { return open(parts, k) } catch { /* try the next key */ }
  }
  throw new Error('Saved credentials could not be decrypted (changed or damaged).')
}

export const encryptJson = (value: unknown) => encryptSecret(JSON.stringify(value))
export const decryptJson = <T = unknown>(stored: string): T => JSON.parse(decryptSecret(stored)) as T

/** The last 4 characters, for "connected, ends ...1234". */
export function tokenHint(token: string): string {
  return token.trim().slice(-4)
}
