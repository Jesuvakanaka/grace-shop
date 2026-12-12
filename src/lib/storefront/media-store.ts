// Multi-store: public pictures and videos are served by key, and a key belongs to one store. The VYRA main page shows
// every live store's pictures, so the request's store is only a first guess. Server only.
import prisma from '@/lib/db'
import { resolveShopKey, runAsShop } from '@/lib/shop-key'
import { listStores } from '@/lib/stores'

/**
 * Serve from the first store where `serve` finds the file public: the request's store first, then every LIVE store.
 * `serve` answers 404 for a key that isn't public in the store it runs in, so a draft or paused store's files are only
 * ever served on its own (admin-host preview) pages.
 */
export async function serveFromStores(serve: () => Promise<Response>): Promise<Response> {
  const first = await resolveShopKey().catch(() => null)
  const live = (await listStores(prisma, { status: ['LIVE'] })).map((s) => s.key)
  const candidates = [...new Set([...(first ? [first] : []), ...live])]
  let last: Response | null = null
  for (const store of candidates) {
    const response = await runAsShop(store, serve)
    if (response.status !== 404) return response
    last = response
  }
  return last ?? new Response('Not Found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } })
}
