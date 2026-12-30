// ZP-1677: may Google and others show a website, and what they are told. Pure.
import { multiBusiness } from '@/lib/business-context'
import { serverEnvironment } from '@/lib/marketing/environment'

/** An open website of a real customer, on the live server. Never a test copy, and not Grace Shop, whose owner decides that at launch (ZP-496). */
export const mayBeFound = (env: Record<string, string | undefined> = process.env): boolean => multiBusiness() && serverEnvironment(env).production

/** A customer's own list and review links are nobody's search result; what the pages ask the server is not a page. */
export const robotsText = (host: string, found: boolean): string =>
  found ? `User-agent: *\nDisallow: /api/\nAllow: /api/images/public/\nDisallow: /list\nDisallow: /review/\n\nSitemap: https://${host}/sitemap.xml\n` : 'User-agent: *\nDisallow: /\n'

const xml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
/** At most 50,000 addresses: the limit of the format, far above the largest plan. */
export const sitemapXml = (host: string, paths: string[]): string =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${paths.slice(0, 50_000).map((p) => `<url><loc>${xml(`https://${host}${p}`)}</loc></url>`).join('\n')}\n</urlset>\n`
