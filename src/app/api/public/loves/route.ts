// ZP-507: "Love it" hearts. POST { slug, on, device } -> 204, no body.
// All checks are in src/lib/loves/ingest.ts; the storefront host lets it
// through as part of /api/public/ (src/lib/host-routing.ts).
// See docs/storefront/hearts.md.
import { createLovesHandler } from '@/lib/loves/ingest'
import { inRequestStore } from '@/lib/shop-key'

export const dynamic = 'force-dynamic'

const handle = createLovesHandler()

async function handlePOST(request: Request): Promise<Response> {
  return handle(request)
}

// Multi-store: every read and write here is for the request's store (src/proxy.ts, src/lib/shop-key.ts).
export async function POST(request: Request) {
  return inRequestStore(() => handlePOST(request))
}
