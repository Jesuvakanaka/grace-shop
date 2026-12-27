// ZP-1120 (MM-15-AC4): the key material for channel tokens at rest and for unsubscribe links. Server only.
// - MARKETING_TOKEN_KEY set: it must be at least 32 characters, everywhere (never a silent fallback).
// - Development / test without it: the session secret (getJwtSecret), so local work needs no extra setup.
// - Production without it: anything that would encrypt a new token or sign a new link throws, unless the deployment
//   says MARKETING_TOKEN_KEY_FALLBACK=jwt. That is a stopgap for UAT only, until its MARKETING_TOKEN_KEY secret exists;
//   it is set in deploy-uat.yml and nowhere else, and it logs a warning each time it is used.
// Reading only: a token encrypted, or a link signed, before this change used JWT_SECRET. legacyMarketingKeyMaterial
// lets those still be read (an old unsubscribe link must keep working), but nothing new is ever made with it.
import { getJwtSecret } from '@/lib/auth'
import { multiBusiness } from '@/lib/business-context'
import { businessKey } from '@/lib/business-key'

export const MARKETING_TOKEN_KEY_MIN_LENGTH = 32

type Env = Partial<Record<'MARKETING_TOKEN_KEY' | 'MARKETING_TOKEN_KEY_FALLBACK' | 'JWT_SECRET' | 'NODE_ENV', string | undefined>>

/** The key material for anything new. Throws (fails closed) when it is not configured properly. */
export function marketingKeyMaterial(env: Env = process.env): string | Uint8Array {
  const own = env.MARKETING_TOKEN_KEY
  if (own !== undefined && own !== '') {
    if (own.length < MARKETING_TOKEN_KEY_MIN_LENGTH) throw new Error(`MARKETING_TOKEN_KEY must be at least ${MARKETING_TOKEN_KEY_MIN_LENGTH} characters`)
    return multiBusiness() ? businessKey(new TextEncoder().encode(own)) : own
  }
  const isDevOrTest = env.NODE_ENV === 'development' || env.NODE_ENV === 'test'
  if (isDevOrTest) return getJwtSecret(env)
  if (env.MARKETING_TOKEN_KEY_FALLBACK === 'jwt') {
    console.warn('[marketing] MARKETING_TOKEN_KEY is not set; using JWT_SECRET because MARKETING_TOKEN_KEY_FALLBACK=jwt (UAT stopgap only).')
    return getJwtSecret(env)
  }
  throw new Error('MARKETING_TOKEN_KEY must be set outside development/test before channel tokens are saved or messages are sent')
}

/**
 * The key material used before MARKETING_TOKEN_KEY was required (JWT_SECRET), for reading old values only: a token
 * saved earlier, or an unsubscribe link already sent. Null when there is none, or when it is the current key anyway.
 */
export function legacyMarketingKeyMaterial(env: Env = process.env): string | null {
  if (multiBusiness()) return null // ZP-975: never one key for several businesses
  const own = env.MARKETING_TOKEN_KEY
  const jwt = env.JWT_SECRET
  if (!jwt || own === jwt) return null
  const isDevOrTest = env.NODE_ENV === 'development' || env.NODE_ENV === 'test'
  if (!own && (isDevOrTest || env.MARKETING_TOKEN_KEY_FALLBACK === 'jwt')) return null // the current key is already JWT_SECRET
  return jwt
}
