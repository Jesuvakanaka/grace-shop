// ZP-493: first-party analytics collection. POST only, 204, no body.
// Batches from src/lib/analytics/client.ts (sendBeacon text/plain, or fetch
// keepalive). All checks are in src/lib/analytics/ingest.ts; the storefront
// host lets it through as part of /api/public/ (src/lib/host-routing.ts).
// See docs/storefront/analytics.md.
import { createEventsHandler } from '@/lib/analytics/ingest'
import { inRequestStore } from '@/lib/shop-key'

export const dynamic = 'force-dynamic'

const handle = createEventsHandler()

async function handlePOST(request: Request): Promise<Response> {
  return handle(request)
}

// Multi-store: every read and write here is for the request's store (src/proxy.ts, src/lib/shop-key.ts).
export async function POST(request: Request) {
  return inRequestStore(() => handlePOST(request))
}
