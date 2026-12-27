// Runs the real Grace Shop production build for both made-up businesses from one program.
// The address picks the business; the choice travels with the request (src/lib/business-context.ts reads it).
// Code that does not know about businesses gets today's behaviour, with one help: globalThis.prisma, which src/lib/db.ts
// already honours, is a client that goes to the request's own database.
import { AsyncLocalStorage } from 'node:async_hooks'
import http from 'node:http'
import path from 'node:path'
import type { PrismaClient } from '@prisma/client'
import { openDb, type State } from './fixture'
import type { Business, SiteOffer } from '../../src/lib/business-context'
import { REAL, TAGLINES, type Logos } from './real-fixture'

const ROOT = path.resolve(__dirname, '..', '..')
type Context = Business

export async function startRealApp(state: State & { logos: Logos }, port = 0) {
  const nodeEnv = process.env.NODE_ENV
  Object.assign(process.env, {
    NODE_ENV: 'production', GRACE_ENV: 'test', GRACE_MULTI_BUSINESS: 'true', NEXT_TELEMETRY_DISABLED: '1',
    DATABASE_URL: state.businessUrls.a, DIRECT_URL: state.businessUrls.a, // today's app has room for one database: A's
    GRACE_IMAGE_DIR: path.join(state.mediaRoot, 'shared'),
    GRACE_STOREFRONT_HOSTS: REAL.flatMap((b) => [b.shopHost, ...b.sites.map((s) => s.host)]).join(','), GRACE_ADMIN_HOSTS: REAL.map((b) => b.adminHost).join(','),
    JWT_SECRET: 'demo-only-session-secret-0123456789abcdef', MARKETING_TOKEN_KEY: 'demo-only-marketing-key-0123456789abcdef', LOVES_HASH_SECRET: 'demo-only-hearts-key-0123456789abcdef',
  })
  const store = new AsyncLocalStorage<Context>()
  const clients = new Map(REAL.map((b) => [b.id, openDb(state.businessUrls[b.id])]))
  const g = globalThis as unknown as Record<PropertyKey, unknown>
  g[Symbol.for('vyra.business')] = store
  g.prisma = new Proxy({} as PrismaClient, {
    get(_, name) {
      const db = clients.get(store.getStore()?.id ?? '')
      if (!db) { if (name === 'then' || typeof name === 'symbol') return undefined; throw new Error('No business for this work.') }
      const v = Reflect.get(db, name)
      return typeof v === 'function' ? v.bind(db) : v
    },
  })
  // Demo storage for each website's titles, prices and photos (the tables in fixture.ts).
  const offersOf = (id: string, siteKey: string) => clients.get(id)!.$queryRaw<SiteOffer[]>`
    SELECT product_id AS "productId", title, price_usd::float8 AS "priceUsd", ARRAY[image_key] AS "imageKeys", live FROM vs11_offer WHERE site_key = ${siteKey}`
  const { default: next } = await import('next')
  const app = (next as unknown as (o: object) => { prepare(): Promise<void>; close(): Promise<void>; getRequestHandler(): (q: http.IncomingMessage, s: http.ServerResponse) => Promise<void> })({ dev: false, dir: ROOT, quiet: true })
  await app.prepare()
  const handle = app.getRequestHandler()
  const server = http.createServer((req, res) => {
    const host = (req.headers.host ?? '').toLowerCase().replace(/:\d+$/, '')
    const b = REAL.find((x) => x.shopHost === host || x.adminHost === host || x.sites.some((s) => s.host === host))
    if (!b) { res.writeHead(404, { 'content-type': 'text/plain' }).end('Not Found'); return }
    const site = b.sites.find((s) => s.host === host) // none in the back office
    const hosts = b.sites.length ? b.sites.map((s) => s.host) : [b.shopHost]
    const context: Context = {
      id: b.id, databaseUrl: state.businessUrls[b.id], imageDir: path.join(state.mediaRoot, b.id), storefrontHosts: site ? [site.host] : hosts, adminHosts: [b.adminHost],
      brand: { name: b.name, tagline: TAGLINES[b.id], logoKey: state.logos[b.id] },
      ...(site ? { site: { id: site.key, brand: { name: site.name, tagline: site.tagline, logoKey: state.logos[site.key] }, settings: { whatsappNumber: site.whatsapp, phone: site.whatsapp }, offers: () => offersOf(b.id, site.key) } } : {}),
    }
    void store.run(context, () => handle(req, res))
  })
  await new Promise<void>((r) => server.listen(port, '127.0.0.1', r))
  return { server, async close() { server.closeAllConnections(); await new Promise((r) => server.close(r)); await app.close(); await Promise.all([...clients.values()].map((c) => c.$disconnect())); Object.assign(process.env, { NODE_ENV: nodeEnv ?? 'test' }) } }
}
