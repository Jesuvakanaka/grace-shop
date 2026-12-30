// Runs the real Grace Shop production build for both made-up businesses from one program.
// The address picks the business; the choice travels with the request (src/lib/business-context.ts reads it).
// Code that does not know about businesses gets today's behaviour, with one help: globalThis.prisma, which src/lib/db.ts
// already honours, is a client that goes to the request's own database.
import { AsyncLocalStorage } from 'node:async_hooks'
import http from 'node:http'
import path from 'node:path'
import type { PrismaClient } from '@prisma/client'
import { openDb, type State } from './fixture'
import type { Business } from '../../src/lib/business-context'
import { REAL, type Logos } from './real-fixture'
import { settingsOf } from '../../src/lib/websites/own-details'
import { brandOf, readWebsites } from '../../src/lib/websites/store'
import { withLook } from '../../src/lib/websites/look'
import { refuseNonsense, withBaseHeaders } from '../../src/lib/security-headers'
import { frontDoor } from '../../src/lib/websites/front-door'

const ROOT = path.resolve(__dirname, '..', '..')
type Context = Business

export type Options = { listen?: string; env?: Record<string, string>; /** Answers an address no business has. */ other?: http.RequestListener }
export async function startRealApp(state: State & { logos: Logos }, port = 0, options: Options = {}) {
  const nodeEnv = process.env.NODE_ENV
  Object.assign(process.env, {
    NODE_ENV: 'production', GRACE_ENV: 'test', GRACE_MULTI_BUSINESS: 'true', NEXT_TELEMETRY_DISABLED: '1',
    DATABASE_URL: state.businessUrls.a, DIRECT_URL: state.businessUrls.a, // today's app has room for one database: A's
    GRACE_IMAGE_DIR: path.join(state.mediaRoot, 'shared'),
    GRACE_STOREFRONT_HOSTS: REAL.flatMap((b) => [b.shopHost, ...b.sites.map((s) => s.host)]).join(','), GRACE_ADMIN_HOSTS: REAL.map((b) => b.adminHost).join(','),
    JWT_SECRET: 'demo-only-session-secret-0123456789abcdef', MARKETING_TOKEN_KEY: 'demo-only-marketing-key-0123456789abcdef', LOVES_HASH_SECRET: 'demo-only-hearts-key-0123456789abcdef',
    // Made-up Studio work: no AI is ever asked from here, whatever keys this machine has.
    VYRA_SAMPLE_AI: 'true', OPENAI_API_KEY: '', ANTHROPIC_API_KEY: '',
    ...options.env,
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
  // Stands in for the central list of addresses: which website, and whose, each address is.
  const addresses = new Map(REAL.map((b) => [b.id, b.sites.length ? Object.fromEntries(b.sites.map((s) => [s.key, s.host])) : { b1: b.shopHost }]))
  const { default: next } = await import('next')
  const app = (next as unknown as (o: object) => { prepare(): Promise<void>; close(): Promise<void>; getRequestHandler(): (q: http.IncomingMessage, s: http.ServerResponse) => Promise<void> })({ dev: false, dir: ROOT, quiet: true })
  await app.prepare()
  const handle = app.getRequestHandler()
  const serve = async (req: http.IncomingMessage, res: http.ServerResponse) => {
    const host = (req.headers.host ?? '').toLowerCase().replace(/:\d+$/, '')
    const b = REAL.find((x) => x.shopHost === host || x.adminHost === host || x.sites.some((s) => s.host === host))
    if (!b && options.other) { options.other(req, res); return }
    if (!b) { res.writeHead(404, { 'content-type': 'text/plain' }).end('Not Found'); return }
    // Names, logos and numbers are read on every request, so what the owner saves shows at once.
    const all = await readWebsites(clients.get(b.id)!, addresses.get(b.id)!)
    const site = all.find((s) => s.host === host && !s.wholeCatalogue) // none in the back office
    const here = all.find((s) => s.host === host)
    const door = async () => ((req.url ?? '').startsWith('/_next/static/') ? { look: null } : frontDoor(clients.get(b.id)!, { url: req.url ?? '/', cookie: req.headers.cookie }, here ?? null, all, res))
    const tried = await store.run({ id: b.id } as Context, door)
    if (!tried) return
    const context: Context = {
      id: b.id, databaseUrl: state.businessUrls[b.id], imageDir: path.join(state.mediaRoot, b.id), storefrontHosts: site ? [site.host] : all.map((s) => s.host), adminHosts: [b.adminHost],
      brand: b.sites.length ? { name: b.name, tagline: '' } : withLook(brandOf(all[0]), tried.look), websites: addresses.get(b.id)!,
      ...(site ? { site: { id: site.id, brand: withLook(brandOf(site), tried.look), settings: settingsOf(site) } } : {}),
    }
    await store.run(context, () => handle(req, res))
  }
  const server = http.createServer((req, res) => {
    withBaseHeaders(res)
    if (refuseNonsense(req, res)) return
    serve(req, res).catch((error) => { console.error('[demo]', error); if (!res.headersSent) res.writeHead(500); res.end() })
  })
  await new Promise<void>((r) => server.listen(port, options.listen ?? '127.0.0.1', r))
  return { server, async close() { server.closeAllConnections(); await new Promise((r) => server.close(r)); await app.close(); await Promise.all([...clients.values()].map((c) => c.$disconnect())); Object.assign(process.env, { NODE_ENV: nodeEnv ?? 'test' }) } }
}
