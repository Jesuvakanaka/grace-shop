// ZP-1677: /robots.txt and /sitemap.xml of one website, on a server with several businesses (src/proxy.ts sends them here).
// Only an open website gets this far: a closed or private one is answered by the server in front (src/lib/websites/front-door.ts).
import { multiBusiness } from '@/lib/business-context'
import { hostRoutingConfigFromEnv } from '@/lib/host-routing'
import { loadPublishedProducts } from '@/lib/marketing/feed-route'
import { SITE_ROUTES } from '@/lib/storefront/paths'
import { primaryStorefrontHost } from '@/lib/storefront/public-url'
import { mayBeFound, robotsText, sitemapXml } from '@/lib/websites/search-engines'

export const dynamic = 'force-dynamic'

export async function GET(_request: Request, { params }: { params: Promise<{ file: string }> }) {
  const { file } = await params, host = multiBusiness() ? primaryStorefrontHost(hostRoutingConfigFromEnv().storefrontHosts) : null
  const answer = (body: string, type: string) => new Response(body, { headers: { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'public, max-age=300' } })
  if (host && file === 'robots') return answer(robotsText(host, mayBeFound()), 'text/plain')
  if (host && file === 'sitemap' && mayBeFound()) {
    const products = await loadPublishedProducts(), groups = [...new Set(products.flatMap((p) => (p.category ? [p.category.slug] : [])))]
    return answer(sitemapXml(host, [SITE_ROUTES.home, SITE_ROUTES.collections, ...groups.map(SITE_ROUTES.collection), ...products.map((p) => SITE_ROUTES.product(p.slug))]), 'application/xml')
  }
  return new Response('Not Found', { status: 404, headers: { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' } })
}
