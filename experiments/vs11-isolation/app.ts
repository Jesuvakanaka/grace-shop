// ZP-975 demo app: one program serving every site. A request's business comes only from the address it arrived on
// (looked up in the control database), and everything after that uses that business's own database and photo folder.
import http from 'node:http'
import path from 'node:path'
import { Readable } from 'node:stream'
import type { PrismaClient } from '@prisma/client'
import { normalizeHost } from '../../src/lib/host-routing'
import { buildWhatsAppLink } from '../../src/lib/site-settings/whatsapp'
import { ImageRejectedError, saveProductImage } from '../../src/lib/storage/images'
import { imageKeyFromFileName, type ImageStorage } from '../../src/lib/storage/keys'
import { LocalImageStorage } from '../../src/lib/storage/local'
import { hashToken, openDb, type State } from './fixture'

type Role = 'OWNER' | 'STAFF' | 'VIEWER'
type Site = { siteKey: string; businessId: string; host: string }
type Business = { id: string; db: PrismaClient; media: ImageStorage }
type SiteInfo = { site_key: string; name: string; tagline: string; colour: string; whatsapp: string }
type Offer = { product_id: number; title: string; price: number; image_key: string; sizes: string | null; stock: number }

class Refused extends Error { constructor(readonly status: number, message: string) { super(message) } }
const esc = (v: unknown) => String(v).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
const money = (n: number) => `$${n.toFixed(2)}`
const imageUrl = (key: string) => `/media/${key.split('/').pop()}`

export type AppOptions = {
  /** What a cached catalogue is filed under. Overridden only by the test that proves the checks can catch a leak. */
  cacheKey?: (s: Site) => string
}

export function createApp(state: State, options: AppOptions = {}) {
  const cacheKey = options.cacheKey ?? ((s) => `${s.businessId}/${s.siteKey}`)
  const control = openDb(state.controlUrl)
  const open = new Map<string, Business>()
  const cache = new Map<string, { site: SiteInfo; offers: Offer[] }>()

  function business(id: string): Business {
    let b = open.get(id)
    if (!b) {
      const url = state.businessUrls[id]
      if (!url) throw new Refused(503, 'This shop is not available right now.')
      b = { id, db: openDb(url), media: new LocalImageStorage(path.join(state.mediaRoot, id)) }
      open.set(id, b)
    }
    return b
  }

  async function siteForHost(hostHeader: string | undefined): Promise<Site> {
    const host = normalizeHost(hostHeader)
    const rows = host ? await control.$queryRaw<Site[]>`SELECT site_key AS "siteKey", business_id AS "businessId", host FROM site WHERE host = ${host} AND live` : []
    if (!rows[0]) throw new Refused(404, 'Not found') // never a default shop
    return rows[0]
  }

  /** Checked on every request, so taking someone's access away works at once. */
  async function member(req: Request, site: Site, roles: Role[]): Promise<string> {
    const token = /(?:^|;) *vs11=([^;]+)/.exec(req.headers.get('cookie') ?? '')?.[1]
    if (!token) throw new Refused(401, 'Please sign in.')
    const [s] = await control.$queryRaw<{ username: string }[]>`SELECT username FROM session WHERE token_hash = ${hashToken(token)} AND expires_at > now()`
    if (!s) throw new Refused(401, 'Please sign in.')
    await requireRole(s.username, site.businessId, roles)
    return s.username
  }
  async function requireRole(username: string, businessId: string, roles: Role[]) {
    const [m] = await control.$queryRaw<{ role: Role }[]>`SELECT role FROM member WHERE username = ${username} AND business_id = ${businessId} AND revoked_at IS NULL`
    if (!m || !roles.includes(m.role)) throw new Refused(403, 'You do not have access to do this.')
  }

  async function catalogue(site: Site) {
    const key = cacheKey(site)
    let hit = cache.get(key)
    if (!hit) {
      const { db } = business(site.businessId)
      const [info] = await db.$queryRaw<SiteInfo[]>`SELECT * FROM vs11_site WHERE site_key = ${site.siteKey}`
      const offers = await db.$queryRaw<Offer[]>`
        SELECT o.product_id, o.title, o.price_usd::float8 AS price, o.image_key, o.sizes, p."currentQuantity" AS stock
        FROM vs11_offer o JOIN "Product" p ON p.id = o.product_id WHERE o.site_key = ${site.siteKey} AND o.live ORDER BY o.product_id`
      hit = { site: info, offers }
      cache.set(key, hit)
    }
    return hit
  }
  const forget = async (businessId: string) => {
    const sites = await control.$queryRaw<Site[]>`SELECT site_key AS "siteKey", business_id AS "businessId", host FROM site WHERE business_id = ${businessId}`
    for (const s of sites) cache.delete(cacheKey(s))
  }

  async function exportCsv(site: Site): Promise<string> {
    const rows = await business(site.businessId).db.product.findMany({ orderBy: { id: 'asc' } })
    // Quoted, and never starting with a character a spreadsheet would run as a formula.
    const cell = (v: unknown) => `"${String(v).replace(/^[=+\-@\t\r]/, "'$&").replaceAll('"', '""')}"`
    return ['id,item,name,stock', ...rows.map((p) => [p.id, p.itemNumber, p.productName, p.currentQuantity].map(cell).join(','))].join('\n')
  }

  /** The job runner. The business comes from the job's own row, and the person's access is checked again when it runs. */
  async function runJobs() {
    const jobs = await control.$queryRaw<{ id: number; business_id: string; site_key: string; requested_by: string }[]>`
      UPDATE job SET status = 'RUNNING' WHERE status = 'QUEUED' RETURNING id, business_id, site_key, requested_by`
    for (const j of jobs) {
      try {
        await requireRole(j.requested_by, j.business_id, ['OWNER'])
        const [site] = await control.$queryRaw<Site[]>`SELECT site_key AS "siteKey", business_id AS "businessId", host FROM site WHERE site_key = ${j.site_key} AND business_id = ${j.business_id}`
        if (!site) throw new Refused(403, 'That site does not belong to this business.')
        const csv = await exportCsv(site)
        await control.$executeRaw`UPDATE job SET status = 'DONE', result = ${csv} WHERE id = ${j.id}`
      } catch (e) {
        await control.$executeRaw`UPDATE job SET status = 'REFUSED', result = ${e instanceof Refused ? e.message : 'Failed'} WHERE id = ${j.id}`
      }
    }
  }

  async function page(site: Site, title: string, body: string, status = 200) {
    const { site: s } = await catalogue(site)
    return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} · ${esc(s.name)}</title><style>
:root{--c:${s.colour}}*{box-sizing:border-box}body{margin:0;font:16px/1.45 system-ui,sans-serif;color:#1d1d22;background:#faf9f8}
header{background:var(--c);color:#fff;padding:18px 16px}header a{color:inherit;text-decoration:none;font-size:22px;font-weight:700}header p{margin:2px 0 0;opacity:.9}
main{max-width:860px;margin:0 auto;padding:16px 16px 96px}h1{font-size:22px;margin:4px 0 14px}.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:14px}
.card{background:#fff;border-radius:12px;overflow:hidden;box-shadow:0 1px 4px #0002}.card img{width:100%;aspect-ratio:6/7;object-fit:cover;display:block}.card div{padding:10px 12px 12px}
.price{font-weight:700}.muted{color:#5d5d66;font-size:14px}label{display:block;margin:12px 0 4px;font-weight:600}.pick{font-weight:600;display:flex;gap:8px;align-items:center;min-height:44px;margin:0}
input,select{font:inherit;width:100%;min-height:44px;padding:8px 10px;border:1px solid #b9b9c2;border-radius:8px;background:#fff}input[type=checkbox]{width:22px;min-height:22px}
button,.button{font:inherit;font-weight:700;min-height:48px;padding:10px 18px;border:0;border-radius:10px;background:var(--c);color:#fff;display:inline-block;text-decoration:none}
.bar{position:fixed;left:0;right:0;bottom:0;background:#fff;border-top:1px solid #ddd;padding:10px 16px}.bar button,form>button{width:100%}form>button{margin-top:18px}
pre{white-space:pre-wrap;background:#e7f6e4;border-radius:12px;padding:14px;font:inherit}.note{background:#fff4d6;border-radius:10px;padding:10px 12px}</style>
<header><a href="/">${esc(s.name)}</a><p>${esc(s.tagline)}</p></header><main>${body}</main></html>`, { status, headers: { 'content-type': 'text/html; charset=utf-8' } })
  }

  async function handle(req: Request, site: Site): Promise<Response> {
    const url = new URL(req.url)
    const route = `${req.method} ${url.pathname}`
    const b = business(site.businessId)
    if (req.method === 'POST' && req.headers.get('origin') && normalizeHost(new URL(req.headers.get('origin')!).host) !== site.host) throw new Refused(403, 'Wrong address.')

    if (route === 'GET /') {
      const { offers } = await catalogue(site)
      return page(site, 'Shop', `<form method="post" action="/enquiry"><div class="grid">${offers.map((o) => `<article class="card"><img src="${imageUrl(o.image_key)}" alt="${esc(o.title)}"><div>
<div style="padding:0">${esc(o.title)}</div><span class="price">${money(o.price)}</span> <span class="muted">${o.stock > 0 ? 'In stock' : 'Sold out'}</span>
${o.sizes ? `<select name="size-${o.product_id}" aria-label="Size for ${esc(o.title)}">${o.sizes.split(', ').map((x) => `<option>${esc(x)}</option>`).join('')}</select>` : ''}
<label class="pick"><input type="checkbox" name="item" value="${o.product_id}"> Add to enquiry</label></div></article>`).join('')}</div><div class="bar"><button>Preview WhatsApp enquiry</button></div></form>`)
    }
    if (route === 'GET /search') {
      const q = (url.searchParams.get('q') ?? '').toLowerCase()
      const { offers } = await catalogue(site)
      return Response.json(offers.filter((o) => o.title.toLowerCase().includes(q)).map((o) => ({ id: o.product_id, title: o.title, price: o.price, photo: imageUrl(o.image_key) })))
    }
    if (route === 'POST /enquiry') { // a preview only: nothing is sent, stored or taken from stock
      const form = await req.formData()
      const { site: s, offers } = await catalogue(site)
      const ids = [...new Set(form.getAll('item').map(Number))]
      if (!ids.length) throw new Refused(400, 'Choose at least one product.')
      const lines = ids.map((id) => {
        const o = offers.find((x) => x.product_id === id)
        if (!o) throw new Refused(400, 'One of these products is not on this site.')
        const size = String(form.get(`size-${id}`) ?? '')
        if (o.sizes && !o.sizes.split(', ').includes(size)) throw new Refused(400, 'Choose a size.')
        return `${o.title}${o.sizes ? `, size ${size}` : ''}, ${money(o.price)}`
      })
      const text = [`Hi ${s.name}, I'd like to ask about:`, ...lines.map((l, i) => `${i + 1}. ${l}`), 'Are these available?'].join('\n')
      const link = buildWhatsAppLink({ contacts: { whatsappNumber: s.whatsapp, enquiryTemplate: '', generalEnquiryMessage: text } })
      return page(site, 'Your enquiry', `<h1>Your enquiry</h1><p>To ${esc(s.name)} on ${esc(s.whatsapp)}</p><pre>${esc(text)}</pre><p class="note">Preview only. Nothing has been sent, paid or reserved.</p><a class="button" data-link href="${esc(link)}">Open in WhatsApp</a>`)
    }
    if (req.method === 'GET' && url.pathname.startsWith('/media/')) {
      const key = imageKeyFromFileName(url.pathname.slice('/media/'.length))
      const { offers } = await catalogue(site)
      const image = key && offers.some((o) => o.image_key === key) ? await b.media.get(key) : null
      if (!image) throw new Refused(404, 'Not found')
      return new Response(image.stream, { headers: { 'content-type': image.contentType, 'x-content-type-options': 'nosniff' } })
    }

    // Back office. Every route below checks the person's role in this address's business first.
    if (route === 'GET /admin') {
      await member(req, site, ['OWNER', 'STAFF', 'VIEWER'])
      const rows = await b.db.$queryRaw<{ product_id: number; site_key: string; title: string; price: number; live: boolean; stock: number }[]>`
        SELECT o.product_id, o.site_key, o.title, o.price_usd::float8 AS price, o.live, p."currentQuantity" AS stock FROM vs11_offer o JOIN "Product" p ON p.id = o.product_id ORDER BY 1, 2`
      return page(site, 'Products', `<h1>Products</h1><p><a class="button" href="/admin/new">Add a product</a></p>${rows.map((r) => `<p>#${r.product_id} ${esc(r.title)}<br><span class="muted">${esc(r.site_key)} · ${money(r.price)} · ${r.live ? 'Live' : 'Withdrawn'} · ${r.stock} in stock</span></p>`).join('')}`)
    }
    if (route === 'GET /admin/new') {
      await member(req, site, ['OWNER', 'STAFF'])
      return page(site, 'Add a product', `<h1>Add a product</h1><form method="post" action="/admin/products" enctype="multipart/form-data"><label for="p">Photo</label><input id="p" name="photo" type="file" accept="image/*" required>
<label for="n">Name</label><input id="n" name="name" required maxlength="80"><label for="i">Item number</label><input id="i" name="item" required maxlength="40"><label for="r">Price (USD)</label><input id="r" name="price" inputmode="decimal" required><label for="q">How many in stock</label><input id="q" name="qty" inputmode="numeric" required><button>Save and publish on this site</button></form>`)
    }
    if (route === 'POST /admin/products') {
      const who = await member(req, site, ['OWNER', 'STAFF'])
      const f = await req.formData()
      const name = String(f.get('name') ?? '').trim(), item = String(f.get('item') ?? '').trim()
      const price = Number(f.get('price') || NaN), qty = Number(f.get('qty') || NaN), photo = f.get('photo')
      if (!name || name.length > 80 || !item || item.length > 40 || !(price >= 0 && price < 1e6) || !Number.isInteger(qty) || qty < 0 || qty > 1e6 || !(photo instanceof File)) throw new Refused(400, 'Check the photo, name, item number, price and stock.')
      if (await b.db.product.findUnique({ where: { itemNumber: item } })) throw new Refused(409, 'That item number is already used.')
      const img = await saveProductImage(new Uint8Array(await photo.arrayBuffer()), b.media)
      await b.db.$transaction(async (tx) => {
        const p = await tx.product.create({ data: { itemNumber: item, productName: name, openingQuantity: qty, currentQuantity: qty, createdBy: who } })
        if (qty) await tx.stockMovement.create({ data: { productId: p.id, movementDate: new Date(), movementType: 'OPENING_BALANCE', quantity: qty, closingBalance: qty, createdBy: who } })
        await tx.$executeRaw`INSERT INTO vs11_offer VALUES (${site.siteKey}, ${p.id}, ${name}, ${price}, ${img.key}, NULL, true)`
      })
      await forget(b.id)
      return new Response(null, { status: 303, headers: { location: '/' } })
    }
    const change = /^POST \/admin\/offers\/(\d{1,9})\/(withdraw|price)$/.exec(route)
    if (change) { // changes this site's listing only
      await member(req, site, ['OWNER', 'STAFF'])
      const id = Number(change[1])
      const price = change[2] === 'price' ? Number((await req.formData()).get('price') || NaN) : null
      if (price !== null && !(price >= 0 && price < 1e6)) throw new Refused(400, 'Check the price.')
      const n = price === null
        ? await b.db.$executeRaw`UPDATE vs11_offer SET live = false WHERE site_key = ${site.siteKey} AND product_id = ${id}`
        : await b.db.$executeRaw`UPDATE vs11_offer SET price_usd = ${price} WHERE site_key = ${site.siteKey} AND product_id = ${id}`
      if (!n) throw new Refused(404, 'Not found')
      await forget(b.id)
      return Response.json({ ok: true })
    }
    if (route === 'GET /admin/export.csv') {
      await member(req, site, ['OWNER'])
      return new Response(await exportCsv(site), { headers: { 'content-type': 'text/csv; charset=utf-8' } })
    }
    if (route === 'POST /admin/jobs/export') {
      const who = await member(req, site, ['OWNER'])
      const [j] = await control.$queryRaw<{ id: number }[]>`INSERT INTO job (business_id, site_key, requested_by, kind) VALUES (${site.businessId}, ${site.siteKey}, ${who}, 'EXPORT') RETURNING id`
      return Response.json(j, { status: 202 })
    }
    const job = /^GET \/admin\/jobs\/(\d{1,9})$/.exec(route)
    if (job) {
      await member(req, site, ['OWNER'])
      const [j] = await control.$queryRaw<{ status: string; result: string | null }[]>`SELECT status, result FROM job WHERE id = ${Number(job[1])} AND business_id = ${site.businessId}`
      if (!j) throw new Refused(404, 'Not found')
      return Response.json(j)
    }
    throw new Refused(404, 'Not found')
  }

  const server = http.createServer(async (inc, out) => {
    let res: Response
    try {
      const site = await siteForHost(inc.headers.host)
      const headers = new Headers()
      for (const [k, v] of Object.entries(inc.headers)) if (typeof v === 'string') headers.set(k, v)
      const body = inc.method === 'GET' || inc.method === 'HEAD' ? undefined : (Readable.toWeb(inc) as ReadableStream)
      // The address used from here on is the registered one, not whatever the visitor sent.
      const target = new URL(`http://${site.host}`)
      const [p, q] = (inc.url ?? '/').split('?', 2)
      target.pathname = p; target.search = q ?? ''
      res = await handle(new Request(target, { method: inc.method, headers, body, duplex: 'half' } as RequestInit), site)
    } catch (e) {
      const known = e instanceof Refused ? e : e instanceof ImageRejectedError ? new Refused(400, e.message) : null
      if (!known) console.error(e)
      res = new Response(known?.message ?? 'Something went wrong.', { status: known?.status ?? 500, headers: { 'content-type': 'text/plain; charset=utf-8' } })
    }
    res.headers.set('cache-control', 'no-store')
    out.writeHead(res.status, Object.fromEntries(res.headers))
    out.end(Buffer.from(await res.arrayBuffer()))
  })
  return {
    server, runJobs,
    async close() {
      server.closeAllConnections()
      await new Promise((r) => server.close(r))
      await Promise.all([control, ...[...open.values()].map((x) => x.db)].map((d) => d.$disconnect()))
    },
  }
}
