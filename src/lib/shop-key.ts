// Multi-store: which store a piece of work is for. Every business record carries the key of its store (shopKey), and
// src/lib/db.ts scopes every query to currentShopKey(), so a record of another store is simply not found.
//
// Where the store comes from:
// - Back office API: the signed-in session (authorize() in src/lib/api-auth.ts binds it for the rest of the handler).
// - Storefront pages and public APIs: the store in the URL (runAsShop).
// - Jobs, scripts and tests: runAsShop, or else the deployment default below.
//
// ZP-1120 (MM-15-AC1) introduced the key for marketing; it now covers every table.
import { AsyncLocalStorage } from 'node:async_hooks'

const SHOP_KEY = /^[a-z0-9][a-z0-9-]{0,39}$/

/** True for a well-formed store key: lowercase letters, digits and dashes, at most 40, not starting with a dash. */
export function isShopKey(v: unknown): v is string {
  return typeof v === 'string' && SHOP_KEY.test(v)
}

/** GRACE_SHOP_KEY, or "vyra": the store used when nothing else names one. An invalid value throws (fails closed). */
export function defaultShopKey(env: Record<string, string | undefined> = process.env): string {
  const v = env.GRACE_SHOP_KEY
  if (v === undefined || v === '') return 'vyra'
  if (!isShopKey(v)) throw new Error('GRACE_SHOP_KEY must be lowercase letters, digits and dashes (at most 40)')
  return v
}

interface ShopSlot {
  shop?: string
  /** Set by runAsShop: the store is fixed for this whole piece of work and a sign-in cannot change it. */
  pinned: boolean
}

const storage = new AsyncLocalStorage<ShopSlot>()

/** The store this piece of work is for: the bound store, else the deployment default. */
export function currentShopKey(env: Record<string, string | undefined> = process.env): string {
  const slot = storage.getStore()
  if (slot?.shop) return slot.shop
  return defaultShopKey(env)
}

/** True when a store was bound explicitly (runAsShop or a sign-in), not just defaulted. */
export function hasBoundShop(): boolean {
  return Boolean(storage.getStore()?.shop)
}

/**
 * Run fn (and everything it awaits) for this store. Always async: a Prisma query is lazy (it runs when awaited), so
 * fn's result is awaited inside the store's scope, never after it.
 */
export async function runAsShop<T>(shop: string, fn: () => T | PromiseLike<T>): Promise<T> {
  if (!isShopKey(shop)) throw new Error('Not a store key.')
  return storage.run({ shop, pinned: true }, async () => await fn())
}

/**
 * For request handlers: open a slot for the rest of the calling handler and return it. It must be called before the
 * caller's first `await` of the function that calls it (authorize() does this as its first statement), because only
 * then does the store set on the slot later reach the code after `await authorize(...)`.
 * Inside runAsShop the pinned slot is returned unchanged.
 */
export function openShopSlot(): ShopSlot {
  const current = storage.getStore()
  if (current?.pinned) return current
  const slot: ShopSlot = { pinned: false }
  storage.enterWith(slot)
  return slot
}

/**
 * The request header that names the store of a storefront request. Only src/proxy.ts sets it, from the URL
 * (/<store>/... on a storefront host, /site/<store>/... on the admin host), and it always drops a copy sent by the
 * browser, so a visitor can't choose it.
 */
export const STORE_HEADER = 'x-grace-store'

/**
 * The store this piece of work is for, for the database client (src/lib/db.ts).
 * - A bound store (runAsShop or a sign-in) wins.
 * - Inside the Next server: the store the proxy put on the request. A request with none fails (no store is guessed),
 *   and so does a read inside a cache entry (cached reads take the store as an argument: src/lib/storefront/store-cache.ts).
 * - Outside the Next server (scripts, jobs, tests): the deployment default.
 */
export async function resolveShopKey(): Promise<string> {
  const slot = storage.getStore()
  if (slot?.shop) return slot.shop
  if (!process.env.NEXT_RUNTIME) return defaultShopKey()
  const { headers } = await import('next/headers')
  const value = (await headers()).get(STORE_HEADER)
  if (isShopKey(value)) return value
  throw new Error('No store for this request.')
}

/** For public API route handlers: run the handler bound to the request's store (named by the proxy). */
export async function inRequestStore<T>(fn: () => Promise<T>): Promise<T> {
  return runAsShop(await resolveShopKey(), fn)
}
