// ZP-495, for each website of a customer: what a stranger can get out of the public pages, and what the browser is told.
// The real production build with two made-up businesses and three websites. Needs a build with GRACE_MULTI_BUSINESS=true.
//   node --import tsx --test experiments/vs11-isolation/public-safety.test.ts
import assert from 'node:assert'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { rm } from 'node:fs/promises'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { chromium, type Browser } from '@playwright/test'
import { openDb, teardown } from './fixture'
import { REAL, setupReal } from './real-fixture'
import { startRealApp } from './real-server'
import { BASE_HEADERS } from '../../src/lib/security-headers'

const [A, B] = REAL, SHOPS = [A.sites[0].host, A.sites[1].host, B.shopHost], OFFICES = [A.adminHost, B.adminHost]
let state: Awaited<ReturnType<typeof setupReal>>, app: Awaited<ReturnType<typeof startRealApp>>, browser: Browser, port = 0
// Things only the shop may know, put on every product. None of them may ever reach a stranger.
const PRIVATE = { unitCostUsd: 77.13, unitCostRmb: 561.29, wholesalePriceUsd: 88.17, currentQuantity: 8317, openingQuantity: 9241, notes: 'NOTE-ONLY-FOR-US', sourceFilename: 'supplier-list-guangzhou.xlsx', createdBy: 'zz-creator' }
const LEAK = /77\.13|561\.29|88\.17|8317|9241|NOTE-ONLY|guangzhou|zz-creator|Secret draft|Customer of|made-up-password|\$2[aby]\$|postgresql:|vs11_spike/i
const BROKEN = /at \w+ \(|node_modules|\/home\/|PrismaClient|Invalid `|ECONN|"stack"/

type Reply = { status: number; text: string; headers: http.IncomingHttpHeaders }
function call(host: string, url: string, o: { method?: string; body?: string; headers?: Record<string, string> } = {}): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: url, method: o.method ?? 'GET', headers: { host, ...(o.body ? { 'content-length': Buffer.byteLength(o.body) } : {}), ...o.headers } }, (res) => {
      const parts: Buffer[] = []; res.on('data', (d) => parts.push(d)).on('end', () => resolve({ status: res.statusCode!, text: Buffer.concat(parts).toString('latin1'), headers: res.headers }))
    })
    req.on('error', reject).end(o.body)
  })
}
before(async () => {
  await rm(path.join(__dirname, '..', '..', '.next', 'cache', 'fetch-cache'), { recursive: true, force: true })
  state = await setupReal()
  for (const b of REAL) { const db = openDb(state.businessUrls[b.id]); await db.product.updateMany({ data: PRIVATE }); await db.$disconnect() }
  app = await startRealApp(state); port = (app.server.address() as AddressInfo).port
  browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH } : {})
})
after(async () => { await browser?.close(); await app?.close(); await teardown() })

test('every answer tells the browser what is allowed: pages, files, pictures, questions, mistakes', async () => {
  const own = /img src="(\/api\/images\/public\/[^"?]+)/.exec((await call(SHOPS[0], '/p/piece-1')).text)?.[1]
  const file = /src="(\/_next\/static\/[^"]+\.js)/.exec((await call(SHOPS[0], '/')).text)![1]
  for (const host of [...SHOPS, ...OFFICES]) for (const url of ['/', '/p/piece-1', '/no-such-page', '/api/public/products', '/api/products', '/api/health', '/icon.svg', '/manifest.webmanifest', file, ...(own ? [own] : [])]) {
    const r = await call(host, url)
    for (const name of Object.keys(BASE_HEADERS)) { const v = r.headers[name.toLowerCase()]; assert.ok(v, `${host}${url} ${r.status}: ${name}`); assert.ok(!Array.isArray(v), name) }
    assert.strictEqual(r.headers['x-powered-by'], undefined, url)
    if (/text\/html/.test(r.headers['content-type'] ?? '')) {
      const policy = String(r.headers['content-security-policy']), nonce = /'nonce-([^']+)'/.exec(policy)?.[1]
      assert.ok(nonce, `${host}${url}: ${policy}`); assert.doesNotMatch(/script-src[^;]*/.exec(policy)![0], /unsafe|\*/)
      for (const [, tag] of r.text.matchAll(/<script([^>]*)>/g)) assert.ok(tag.includes(`nonce="${nonce}"`) || tag.includes('application/ld+json'), `${host}${url}: a script without the number: ${tag.slice(0, 120)}`)
    }
  }
  const [x, y] = [await call(SHOPS[0], '/'), await call(SHOPS[0], '/', { headers: { 'x-nonce': 'mine', 'content-security-policy': "script-src 'nonce-mine'" } })]
  assert.notStrictEqual(x.headers['content-security-policy'], y.headers['content-security-policy'], 'a new number each time'); assert.doesNotMatch(y.text, /nonce="mine"/)
})

test('search engines: a test copy hides every website; the live server shows the open ones, each its own pages', async () => {
  const see = async () => Promise.all(SHOPS.map(async (h) => ({ robots: (await call(h, '/robots.txt')).text, map: await call(h, '/sitemap.xml'), page: (await call(h, '/')).text })))
  for (const s of await see()) { assert.match(s.robots, /^User-agent: \*\nDisallow: \/\n$/); assert.strictEqual(s.map.status, 404); assert.match(s.page, /name="robots" content="noindex/) }
  process.env.GRACE_ENV = 'production'
  try {
    const all = await see()
    all.forEach((s, i) => {
      assert.match(s.robots, new RegExp(`Sitemap: https://${SHOPS[i]}/sitemap.xml`)); assert.strictEqual(s.map.status, 200); assert.doesNotMatch(s.page, /name="robots"/)
      const links = [...s.map.text.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]); assert.ok(links.length > 2); assert.ok(links.every((l) => l.startsWith(`https://${SHOPS[i]}/`)), links.join())
      assert.doesNotMatch(s.map.text, /draft/)
    })
    assert.notDeepStrictEqual(all[0].map.text.replaceAll(SHOPS[0], ''), all[1].map.text.replaceAll(SHOPS[1], ''), 'two websites of one shop show different products')
    for (const [i, s] of all.entries()) for (const [, l] of s.map.text.matchAll(/<loc>([^<]+)<\/loc>/g)) assert.strictEqual((await call(SHOPS[i], new URL(l).pathname)).status, 200, l)
    for (const o of OFFICES) { assert.strictEqual((await call(o, '/sitemap.xml')).status, 404); assert.match(String((await call(o, '/')).headers['x-robots-tag']), /noindex/) }
  } finally { process.env.GRACE_ENV = 'test' }
})

test('strange addresses and questions: never a breakdown, never a private word', async () => {
  const odd = ['%00', '..%2f..%2f.env', '%2e%2e/%2e%2e/package.json', "' OR 1=1--", '<script>alert(1)</script>', '{{7*7}}', '${7*7}', 'a'.repeat(3000), '%F0%9F%91%97', '-1', '0x10', '1e309', 'null', 'undefined', '__proto__', 'constructor', '%0d%0aset-cookie:x=1', '%', '%E0%A4%A']
  const at = (s: string) => (/%|^[\w-]+$/.test(s) ? s : encodeURIComponent(s))
  const urls = [
    ...odd.flatMap((o) => [`/p/${at(o)}`, `/collections/${at(o)}`, `/review/${at(o)}`, `/${at(o)}`, `/api/images/public/${at(o)}`, `/api/videos/public/${at(o)}`, `/api/public/${at(o)}`]),
    ...odd.flatMap((o) => ['category', 'page', 'pageSize', 'sort', 'new', 'ids'].map((k) => `/api/public/products?${k}=${at(o)}`)),
    ...odd.flatMap((o) => [`/?c=${at(o)}`, `/search?q=${at(o)}`, `/list?items=${at(o)}`, `/p/piece-1?preview=${at(o)}`, `/api/public/brand-icon?size=${at(o)}`, `/api/public/marketing/unsubscribe?t=${at(o)}`]),
    '/api/public/products?include=notes', '/api/public/products?select=unitCostUsd', '/api/public/products?includeItemNumber=1', '/p/draft-a', '/p/draft-b', '/p/draft-a?preview=x', '/api/products', '/api/dashboard', '/api/sales', '/api/debtors', '/api/website/settings',
    '/api/marketing/contacts/export', '/api/business/export', '/api/business/bills', '/api/auth/session', '/api/auth/quick-login', '/products', '/sales', '/settings', '/vyra-help', '/.env', '/.git/config', '/package.json', '/server/vyra.ts', '/_next/static/../../.env', '/_next/static/%2e%2e/%2e%2e/.env',
    '/_next/image?url=%2Fapi%2Fproducts&w=640&q=75', '/_next/image?url=http%3A%2F%2F169.254.169.254%2F&w=640&q=75', '/_next/image?url=http%3A%2F%2Flocalhost%3A5432%2F&w=640&q=75', '/api/public/marketing/feed.xml', '/api/public/marketing/feed.csv', '//evil.example/x', '/site/../api/products',
  ]
  const looked: string[] = []
  for (const host of SHOPS) for (const url of urls) {
    const r = await call(host, url, { headers: { 'x-forwarded-for': `198.51.${looked.length >> 8 & 255}.${looked.length & 255}` } }); looked.push(url)
    assert.ok(r.status < 500, `${host}${url.slice(0, 90)}: ${r.status} ${r.text.slice(0, 200)}`); assert.doesNotMatch(r.text, LEAK, `${host}${url.slice(0, 90)}`); assert.doesNotMatch(r.text, BROKEN, `${host}${url.slice(0, 90)}`)
    assert.strictEqual(r.headers['set-cookie']?.some((c) => c.startsWith('x=')), undefined); assert.doesNotMatch(String(r.headers.location ?? ''), /^(?:[a-z]+:)?[\\/]{2}/i, 'never sent to another address')
  }
  console.log(`# ${looked.length} strange requests`)
})

test('ordinary public pages and what a phone asks behind them carry no private word', async () => {
  for (const host of SHOPS) for (const url of ['/', '/shop', '/new', '/collections', '/about', '/visit', '/search', '/list', '/privacy', '/terms', '/p/piece-1', '/p/piece-2', '/p/piece-3', '/api/public/products', '/manifest.webmanifest']) for (const headers of [{}, { rsc: '1' }, { rsc: '1', 'next-router-prefetch': '1' }] as Record<string, string>[]) {
    const r = await call(host, url, { headers: { ...headers, 'x-forwarded-for': `203.0.113.${url.length}` } }); assert.ok(r.status < 500, `${host}${url} ${r.status}`); assert.doesNotMatch(r.text, LEAK, `${host}${url} ${JSON.stringify(headers)}: ${LEAK.exec(r.text)?.[0]}`)
  }
})

test('tricks with headers and methods do not open the back office', async () => {
  const [shop, other] = [SHOPS[0], SHOPS[2]]
  for (const headers of [{ 'x-middleware-subrequest': 'src/middleware:src/middleware:src/middleware:src/middleware:src/middleware' }, { 'x-forwarded-host': A.adminHost }, { 'x-original-url': '/api/products' }, { 'x-rewrite-url': '/api/products' }, { 'x-middleware-rewrite': '/api/products' }, { 'x-invoke-path': '/api/products' }] as Record<string, string>[])
    for (const url of ['/api/products', '/products', '/api/business/bills', '/']) { const r = await call(shop, url, { headers }); assert.doesNotMatch(r.text, LEAK); if (url !== '/') assert.ok([401, 403, 404].includes(r.status), `${url} ${JSON.stringify(headers)} ${r.status}`) }
  for (const method of ['PUT', 'PATCH', 'DELETE', 'OPTIONS', 'TRACE', 'POST']) for (const url of ['/', '/p/piece-1', '/api/public/products', '/api/public/reviews', '/api/public/loves']) { const r = await call(shop, url, { method, body: method === 'TRACE' ? undefined : '{"a":1}', headers: { 'content-type': 'application/json' } }); assert.ok(r.status < 500, `${method} ${url} ${r.status}`); assert.doesNotMatch(r.text, LEAK) }
  // Another shop's picture is not served here.
  const mine = [...(await call(other, '/api/public/products')).text.matchAll(/\/api\/images\/public\/[0-9a-f]{32}[^"\s?]*/g)].map((m) => m[0]); assert.ok(mine.length)
  for (const url of mine.slice(0, 3)) { assert.strictEqual((await call(other, url)).status, 200); assert.strictEqual((await call(shop, url)).status, 404) }
})

test('one visitor who asks without end is slowed down, and others are not', async () => {
  const send = (ip: string, url: string, body?: string) => call(SHOPS[0], url, { method: body ? 'POST' : 'GET', body, headers: { 'x-forwarded-for': ip, 'user-agent': 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/140 Mobile Safari/537.36', ...(body ? { 'content-type': 'application/json', origin: `http://${SHOPS[0]}`, 'sec-fetch-site': 'same-origin' } : {}) } })
  for (const [url, body] of [['/api/public/products'], ['/api/public/events', '{"v":1,"events":[]}'], ['/api/public/loves', '{"slug":"piece-1","on":true,"device":"x"}'], ['/api/public/reviews', '{"token":"x"}']] as [string, string?][]) {
    const got = new Set<number>(); for (let i = 0; i < 40 && !got.has(429); i++) for (const r of await Promise.all(Array.from({ length: 50 }, () => send('192.0.2.7', url, body)))) got.add(r.status)
    assert.ok(got.has(429), `${url}: ${[...got]}`); assert.notStrictEqual((await send('192.0.2.8', url, body)).status, 429, url)
  }
})

test('in a real browser every page works under these rules: nothing blocked, no error', async () => {
  const seen: Record<string, number> = {}
  for (const host of [...SHOPS, ...OFFICES]) for (const phone of [true, false]) {
    const c = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 800 } }), wrong: string[] = [], base = `http://${host}:${port}`, office = OFFICES.includes(host)
    const p = await c.newPage(); let url = ''
    p.on('console', (m) => { if (m.type() === 'error' && !/status of 40[134]/.test(m.text())) wrong.push(`${url}: ${m.text().slice(0, 300)}`) }); p.on('pageerror', (e) => wrong.push(`${url}: ${e.message}`))
    if (office) { await p.goto(base); await p.getByTestId('login-username').fill('owner'); await p.getByTestId('login-password').fill(REAL.find((b) => b.adminHost === host)!.password); await p.getByTestId('login-submit').click(); await p.getByTestId('login-username').waitFor({ state: 'detached' }) }
    const todo = ['/', ...(office ? ['/website/sites', '/website/add', '/website/settings', '/capture', '/settings/your-plan', '/settings/team', '/settings/help', '/settings/your-data', '/settings/password', '/insights', '/marketing', '/reports', '/products', '/daily-log', '/import'] : ['/about', '/visit', '/privacy', '/list', '/no-such-page'])], done = new Set<string>()
    while (todo.length && done.size < 45) {
      url = todo.shift()!; if (done.has(url)) continue; done.add(url)
      await p.goto(base + url, { waitUntil: 'load' }); await p.waitForTimeout(350)
      for (const href of await p.$$eval('a[href^="/"]', (as) => as.map((a) => a.getAttribute('href')!.split('#')[0]))) if (!/^\/(api|_next|site)|logout|preview=/.test(href) && !done.has(href)) todo.push(href)
    }
    assert.deepStrictEqual(wrong, [], host); seen[`${host} ${phone ? 'phone' : 'computer'}`] = done.size; await c.close()
  }
  console.log(`# pages opened: ${JSON.stringify(seen)}`)
})

test('a shared link shows its own product, price and the way to ask before any script has come, and the same afterwards', async () => {
  const dress = async (js: boolean) => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, javaScriptEnabled: js, extraHTTPHeaders: {} })
    await page.goto(`http://${SHOPS[0]}:${port}/p/piece-2`, { waitUntil: 'networkidle' })
    return page
  }
  const before = await dress(false), card = before.getByTestId('first-look'), name = (await card.locator('h2').innerText()).trim()
  assert.ok(await card.isVisible()); assert.match(await card.innerText(), /\$\d|Ask/); assert.match(await before.title(), new RegExp(name))
  assert.ok(await card.getByRole('link', { name: 'Ask on WhatsApp' }).isVisible()); assert.ok((await card.locator('img').first().getAttribute('src')))
  await before.close()
  const later = await dress(true), sheet = later.locator('dialog.vy-details-sheet[open]')
  await sheet.waitFor(); assert.match(await sheet.innerText(), new RegExp(name))
  await later.waitForFunction(() => document.querySelector('[data-testid="first-look"]')?.className === 'sr-only')
  await sheet.getByRole('button', { name: 'Close details' }).click(); await sheet.waitFor({ state: 'hidden' })
  assert.match((await later.locator('article[data-feed-slide]').evaluateAll((els) => els.find((e) => Math.abs(e.getBoundingClientRect().top) < 5)?.getAttribute('aria-label'))) ?? '', new RegExp(name), 'the feed stands on that product')
  // Every photo further down comes too, once the page is loaded.
  assert.ok(await later.evaluate(() => 'feedMore' in document.documentElement.dataset))
  await later.close()
})

test('a first visit shows the product and no help window; the help opens from the menu', async () => {
  const p = await browser.newPage({ viewport: { width: 390, height: 844 } }), help = p.locator('dialog[open]').filter({ hasText: /How to use/ })
  await p.goto(`http://${SHOPS[0]}:${port}/`, { waitUntil: 'load' }); await p.waitForFunction(() => 'feedMore' in document.documentElement.dataset); await p.waitForTimeout(2500)
  assert.strictEqual(await help.count(), 0, 'nothing opens by itself')
  await p.getByRole('button', { name: /menu/i }).first().click(); await p.getByRole('link', { name: /How to use/ }).first().click()
  await help.waitFor(); await p.close()
})
