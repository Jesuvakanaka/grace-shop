// ZP-975: the server for real shops: one program, several businesses, each with its own database and photo storage.
// Needs a build made with GRACE_MULTI_BUSINESS=true. Next's own server.js cannot do this: it knows no businesses.
//   GRACE_MULTI_BUSINESS=true NODE_ENV=production node --import tsx server/vyra.ts
import { AsyncLocalStorage } from 'node:async_hooks'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { BUSINESS_STORE, type Business } from '../src/lib/business-context'
import { refuseNonsense, withBaseHeaders } from '../src/lib/security-headers'
import { staffList } from '../src/lib/support/staff'
import { readDirectory, type DirectoryEntry } from './directory'

const SECRETS = ['JWT_SECRET', 'LOVES_HASH_SECRET', 'MARKETING_TOKEN_KEY']
const ROOT = path.resolve(__dirname, '..')

export async function startVyra(port: number, listen = '0.0.0.0') {
  const env = process.env
  const businesses = readDirectory(env)
  if (env.GRACE_MULTI_BUSINESS !== 'true') throw new Error('GRACE_MULTI_BUSINESS must be true.')
  for (const s of SECRETS) if ((env[s] ?? '').length < 32) throw new Error(`${s} is missing or shorter than 32 characters.`)
  staffList(env) // a mistake in the list of Vyra's people stops the start, not a sign-in later
  const gcs = env.GRACE_IMAGE_STORAGE === 'gcs'
  if (!gcs && env.GRACE_IMAGE_STORAGE !== 'local') throw new Error('GRACE_IMAGE_STORAGE must be gcs or local.')
  // Nothing may fall back to one shop's database or photos.
  for (const s of ['DATABASE_URL', 'DIRECT_URL', 'GRACE_IMAGE_BUCKET', 'GRACE_IMAGE_DIR']) delete env[s]
  const all = (pick: (b: DirectoryEntry) => string[]) => businesses.flatMap(pick).join(',')
  env.GRACE_STOREFRONT_HOSTS = all((b) => Object.values(b.websites))
  env.GRACE_ADMIN_HOSTS = all((b) => [b.office])

  const byHost = new Map(businesses.flatMap((b) => [b.office, ...Object.values(b.websites)].map((h) => [h, b] as const)))
  const base = new Map(businesses.map((b): [string, Business] => [b.id, {
    id: b.id, databaseUrl: b.databaseUrl, brand: { name: b.name, tagline: '' }, websites: b.websites, storefrontHosts: Object.values(b.websites), adminHosts: [b.office],
    ...(gcs ? { imageBucket: b.photos } : { imageDir: path.resolve(b.photos) }),
  }]))
  const store = new AsyncLocalStorage<Business>()
  ;(globalThis as Record<symbol, unknown>)[BUSINESS_STORE] = store
  // After the settings above: these read them when they load. The app's own client is used, so a business has one pool.
  const [{ default: next }, { prisma }, { brandOf, readWebsites }, { withLook }, { frontDoor }, { settingsOf }] = await Promise.all([import('next'), import('../src/lib/db'), import('../src/lib/websites/store'), import('../src/lib/websites/look'), import('../src/lib/websites/front-door'), import('../src/lib/websites/own-details')])
  const app = (next as unknown as (o: object) => { prepare(): Promise<void>; close(): Promise<void>; getRequestHandler(): (q: http.IncomingMessage, s: http.ServerResponse) => Promise<void> })({ dev: false, dir: ROOT, quiet: true })
  await app.prepare()
  const handle = app.getRequestHandler()

  async function serve(req: http.IncomingMessage, res: http.ServerResponse) {
    const url = req.url ?? '/'
    if (url === '/api/health') return void res.writeHead(200, { 'content-type': 'application/json' }).end('{"status":"ok"}')
    const host = (req.headers.host ?? '').toLowerCase().replace(/:\d+$/, '')
    const entry = byHost.get(host)
    if (!entry) return void res.writeHead(404, { 'content-type': 'text/plain' }).end('Not Found')
    const business = base.get(entry.id)!
    if (url.startsWith('/_next/static/')) return store.run(business, () => handle(req, res)) // the same files for everyone
    // Read on every request, so what the owner saves shows at once.
    const websites = await store.run(business, () => readWebsites(prisma, entry.websites))
    const own = websites.find((w) => w.wholeCatalogue)
    const site = websites.find((w) => w.host === host && !w.wholeCatalogue)
    if (host !== entry.office && !websites.some((w) => w.host === host)) return void res.writeHead(404, { 'content-type': 'text/plain' }).end('Not Found') // an address with no website yet
    const here = host === entry.office ? null : websites.find((w) => w.host === host)!
    const tried = await store.run(business, () => frontDoor(prisma, { url, cookie: req.headers.cookie }, here, websites, res))
    if (!tried) return
    await store.run({
      ...business, brand: own ? withLook(brandOf(own), tried.look) : business.brand, storefrontHosts: site ? [host] : business.storefrontHosts,
      ...(site ? { site: { id: site.id, brand: withLook(brandOf(site), tried.look), settings: settingsOf(site) } } : {}),
    }, () => handle(req, res))
  }
  const server = http.createServer((req, res) => {
    withBaseHeaders(res)
    if (refuseNonsense(req, res)) return
    serve(req, res).catch((error: unknown) => {
      console.error('[vyra]', byHost.get((req.headers.host ?? '').toLowerCase().replace(/:\d+$/, ''))?.id ?? '-', error)
      if (!res.headersSent) res.writeHead(503, { 'content-type': 'text/plain', 'retry-after': '10' })
      res.end('This shop is not available right now. Please try again in a minute.')
    })
  })
  // Node hangs up after 5 quiet seconds, which can cross with the next request on the same line. Google hangs up first this way.
  server.keepAliveTimeout = 620_000
  await new Promise<void>((r) => server.listen(port, listen, r))
  return {
    port: (server.address() as AddressInfo).port,
    async close() {
      const done = new Promise((r) => server.close(r)) // requests under way may finish
      server.closeIdleConnections()
      await Promise.race([done, new Promise((r) => setTimeout(r, 8000).unref())])
      server.closeAllConnections()
      await app.close()
    },
  }
}

if (require.main === module) {
  startVyra(Number(process.env.PORT ?? 8080)).then(
    (app) => {
      console.log(`Vyra is ready on port ${app.port}.`)
      for (const s of ['SIGTERM', 'SIGINT'] as const) process.once(s, () => void app.close().finally(() => process.exit(0)))
    },
    (error: unknown) => { console.error('Vyra did not start:', error instanceof Error ? error.message : error); process.exit(1) },
  )
}
