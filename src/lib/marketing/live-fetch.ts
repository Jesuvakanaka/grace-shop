// ZP-1120 (MM-15-AC2): the one door every real request to a provider goes through (Meta, Google, Twilio, Brevo,
// TikTok, X, Pinterest, Telegram, YouTube, Threads, WhatsApp). Routes and jobs hand this to the hub instead of the
// global fetch, and a sweep test checks that nothing else calls the network. Outside the live shop it refuses before
// anything leaves the server. The go-live gate (flags.ts) says the same thing earlier, so the owner sees the reason
// before any step starts; this is the second lock, for any path that does not pass the gate (connecting, syncing).
import { WebsiteError } from '@/lib/website/http'
import { serverEnvironment } from './environment'
import type { FetchLike } from './connectors/types'

type Env = Record<string, string | undefined>

/**
 * The door's refusal. Nothing left the server, so it is never an "unknown outcome": connectors pass it on as it is,
 * instead of turning it into "could not reach the platform".
 */
export class NotLiveShopError extends WebsiteError {
  constructor(message: string) {
    super(409, message, { blocked: 'environment' })
    this.name = 'NotLiveShopError'
  }
}

export function liveFetch(env: Env = process.env): FetchLike {
  return async (input, init) => {
    const server = serverEnvironment(env)
    if (!server.production) throw new NotLiveShopError(server.note ?? 'This server is not the live shop.')
    return fetch(input, init)
  }
}
