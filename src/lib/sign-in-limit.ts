// ZP-1647: slows down password guessing on a server with several businesses. Every try costs one, and a right password gives
// it back, so people who sign in normally never notice. Kept in memory by each server program (two at most) and gone when it
// restarts: it makes guessing hopeless, it is not a record.
//   one person from one address: 5 tries, then 1 a minute
//   one person from all addresses: 100, then 1 a minute, so a single stranger can never use up the owner's tries
//   one address for all people: 60, then 10 a minute (a phone network puts many people behind one address)
import { clientKey, TokenBucketLimiter } from '@/lib/storefront/rate-limit'

export class SignInLimit {
  private readonly pair: TokenBucketLimiter
  private readonly person: TokenBucketLimiter
  private readonly address: TokenBucketLimiter
  constructor(now?: () => number) {
    this.pair = new TokenBucketLimiter({ capacity: 5, refillPerSecond: 1 / 60, now })
    this.person = new TokenBucketLimiter({ capacity: 100, refillPerSecond: 1 / 60, now })
    this.address = new TokenBucketLimiter({ capacity: 60, refillPerSecond: 10 / 60, now })
  }
  /** Before the password is looked at. A refusal says how long to wait; `right` is called when the password was right. */
  take(business: string, username: string, headers: Headers): { ok: true; right: () => void } | { ok: false; seconds: number } {
    const from = clientKey(headers), who = `${business} ${username.trim().toLowerCase().slice(0, 64)}`, both = `${who} ${from}`
    for (const [limit, key] of [[this.address, from], [this.pair, both], [this.person, who]] as const) {
      const r = limit.take(key)
      if (!r.ok) return { ok: false, seconds: r.retryAfterSeconds }
    }
    return { ok: true, right: () => { this.pair.forget(both); this.person.giveBack(who); this.address.giveBack(from) } }
  }
}
export const signInLimit = new SignInLimit()

export const waitWords = (seconds: number): string => {
  const minutes = Math.ceil(seconds / 60)
  return `Too many wrong tries. Wait ${minutes === 1 ? 'a minute' : `${minutes} minutes`}, then try again. If you forgot your password, ask the owner for a new link. If you are the owner, ask Vyra.`
}
