// ZP-1669, 31 Dec 2026: the six journeys Michael asked for (A to F), walked in a real browser on the real server, with two
// made-up businesses, sample AI and made-up credits. Nothing leaves this machine. It writes pictures and a list of what was
// checked; a line "NOT RIGHT" is a fault found, never hidden.
//   GRACE_MULTI_BUSINESS=true npx next build
//   npx tsx experiments/vs11-isolation/journeys.ts <folder for the pictures>
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, rename, rm, writeFile } from 'node:fs/promises'
import http from 'node:http'
import https from 'node:https'
import os from 'node:os'
import path from 'node:path'
import { chromium, type BrowserContext, type Page } from '@playwright/test'
import sharp from 'sharp'
import { codeAt, stepAt } from '../../src/lib/one-time-code'
import { SAMPLE_DOWN_ONCE } from '../../src/lib/studio/sample'
import { openDb } from './fixture'

const ROOT = path.resolve(__dirname, '../..'), ADMIN = process.env.VS11_ADMIN_URL ?? 'postgresql://grace:grace_ci_only@localhost:5432/postgres'
const APP = 4098, FRONT = 4444, out = path.resolve(process.argv[2] ?? '/tmp/journeys')
const M = { id: 'moyo', db: 'vs11_journey_moyo', office: 'office.moyo.example', style: 'style.moyo.example', tech: 'tech.moyo.example' }, K = { id: 'kuda', db: 'vs11_journey_kuda', office: 'office.kuda.example', shop: 'shop.kuda.example' }
const dbUrl = (name: string) => { const u = new URL(ADMIN); u.pathname = `/${name}`; return u.toString() }
const PASSWORD = 'mango tree by the gate', env: NodeJS.ProcessEnv = { ...process.env, NODE_ENV: 'production', GRACE_ENV: 'uat', GRACE_MULTI_BUSINESS: 'true', GRACE_IMAGE_STORAGE: 'local', PORT: String(APP), NEXT_TELEMETRY_DISABLED: '1',
  JWT_SECRET: 'a'.repeat(40), LOVES_HASH_SECRET: 'b'.repeat(40), MARKETING_TOKEN_KEY: 'c'.repeat(40), VYRA_SAMPLE_AI: 'true', OPENAI_API_KEY: '', ANTHROPIC_API_KEY: '', VYRA_DB_MOYO: dbUrl(M.db), VYRA_DB_KUDA: dbUrl(K.db) }
delete env.DATABASE_URL; delete env.DIRECT_URL
let server: ChildProcess, log = ''
const vyra = (file: string, args: string[] = [], more: Record<string, string> = {}) => { const r = spawnSync(process.execPath, ['--import', 'tsx', `server/${file}.ts`, ...args], { cwd: ROOT, env: { ...env, ...more }, encoding: 'utf8' }); if (r.status) throw new Error(`${file}: ${r.stdout}${r.stderr}`); return r.stdout }
async function start() {
  server = spawn(process.execPath, ['--import', 'tsx', 'server/vyra.ts'], { cwd: ROOT, env }); for (const s of [server.stdout!, server.stderr!]) s.on('data', (d) => { log += d })
  for (let i = 0; i < 100; i++) { if (await new Promise((r) => http.get({ port: APP, path: '/api/health' }, (x) => { x.resume(); r(x.statusCode === 200) }).on('error', () => r(false)))) return; await new Promise((r) => setTimeout(r, 200)) }
  throw new Error(`did not start: ${log}`)
}
const stop = () => new Promise<void>((r) => { if (server.exitCode !== null) return r(); server.once('exit', () => r()); server.kill('SIGTERM') })

const wrong: string[] = [], done: string[] = [], pictures: string[] = []; let now = '', letter = 'E', n = 0, checks = 0
const check = (ok: unknown, what: string) => { checks++; if (!ok) { wrong.push(`${now}: ${what}`); console.log(`   NOT RIGHT: ${what}`) } }
const open: Page[] = []
async function step(journey: string, name: string, fn: () => Promise<void>) {
  if (journey !== letter) { letter = journey; n = 0 } now = `${journey}: ${name}`; const from = Date.now(), before = wrong.length
  try { await fn() } catch (e) { wrong.push(`${now}: STOPPED: ${(e as Error).message.split('\n').slice(0, 3).join(' ')}`); console.log(`   STOPPED: ${(e as Error).message.slice(0, 700)}`); await Promise.all(open.map((p, i) => p.isClosed() ? null : p.screenshot({ path: `${out}/stopped-${journey}-${n}-${i}.png` }).catch(() => {}))) }
  const ok = wrong.length === before; done.push(`${ok ? 'ok ' : 'NOT'} ${now}`); console.log(`${ok ? '✓' : '✗'} ${now}: ${((Date.now() - from) / 1000).toFixed(1)} s`)
}

async function main() {
  await rm(out, { recursive: true, force: true }); await mkdir(out, { recursive: true }); await rm(path.join(ROOT, '.next/cache/fetch-cache'), { recursive: true, force: true })
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'vyra-journeys-')), photosM = path.join(tmp, 'moyo'), photosK = path.join(tmp, 'kuda'); await mkdir(photosM); await mkdir(photosK)
  env.VYRA_DIRECTORY = JSON.stringify([{ id: 'moyo', name: 'Moyo Trading', office: M.office, websites: { style: M.style, tech: M.tech }, photos: photosM }, { id: 'kuda', name: 'Kuda Wear', office: K.office, websites: { shop: K.shop }, photos: photosK }])
  env.VYRA_BILLING = JSON.stringify({ seller: { name: 'Vyra (made up)', address: '1 Example Road, Harare' }, accounts: [{ id: 'ecocash', name: 'EcoCash', to: '077 000 0000', holder: 'Vyra Example' }], test: true })
  const root = openDb(ADMIN); for (const d of [M.db, K.db]) { await root.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${d} WITH (FORCE)`); await root.$executeRawUnsafe(`CREATE DATABASE ${d}`) }
  const pem = path.join(tmp, 'k.pem'), cert = path.join(tmp, 'c.pem'); spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=moyo.example', '-keyout', pem, '-out', cert])
  const front = https.createServer({ key: readFileSync(pem), cert: readFileSync(cert) }, (req, res) => { req.pipe(http.request({ port: APP, path: req.url, method: req.method, headers: { ...req.headers, 'x-forwarded-proto': 'https' } }, (r) => { res.writeHead(r.statusCode!, r.headers); r.pipe(res) }).on('error', () => res.writeHead(502).end())) }); await new Promise<void>((r) => front.listen(FRONT, r))
  // The made-up addresses are on this machine, and nothing else can be reached, so no message can leave.
  const dm = openDb(dbUrl(M.db)), dk = openDb(dbUrl(K.db)), browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined, args: ['--no-proxy-server', `--host-resolver-rules=MAP *.moyo.example:443 127.0.0.1:${FRONT}, MAP *.kuda.example:443 127.0.0.1:${FRONT}, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`] })
  const screen = async (who: string, width = 360, height = 740): Promise<{ p: Page; c: BrowserContext }> => {
    const c = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, isMobile: width < 700, hasTouch: width < 1000, ignoreHTTPSErrors: true, acceptDownloads: true })
    // A phone hands a share to its own sheet; here it is written down instead.
    await c.addInitScript("window.shared = []; Object.defineProperty(navigator, 'share', { value: function (d) { window.shared.push(d); return Promise.resolve() }, configurable: true })")
    const p = await c.newPage(); p.on('pageerror', (e) => check(false, `${who}: the page broke: ${e.message}`)); p.on('response', (r) => { if (r.status() >= 500 && !(who !== 'owner' && r.status() === 503)) check(false, `${who}: ${r.status()} ${r.url()}`) }); p.setDefaultTimeout(20_000); open.push(p)
    return { p, c }
  }
  const shot = async (p: Page, name: string, id?: string) => {
    if (id) await p.getByTestId(id).first().evaluate((e) => e.scrollIntoView({ block: 'center', behavior: 'instant' as ScrollBehavior })); await p.waitForTimeout(500)
    const file = `${letter}-${String(++n).padStart(2, '0')}-${name}.png`; await p.screenshot({ path: `${out}/${file}` }); pictures.push(file)
    const over = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth); check(over <= 0, `${name} is ${over} wider than the screen`)
  }
  const picture = async (colour: string, shape: string, name = 'IMG_1.jpg') => ({ name, mimeType: 'image/jpeg', buffer: await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1500" height="2000"><rect width="1500" height="2000" fill="#e9e4da"/>${shape.replace(/FILL/g, colour)}</svg>`)).jpeg().toBuffer() })
  const dress = '<path d="M600 400h300l80 300-60 60 180 900H400l180-900-60-60z" fill="FILL"/>', mobile = '<rect x="500" y="400" width="500" height="1100" rx="70" fill="FILL"/><circle cx="600" cy="520" r="50" fill="#111"/><circle cx="600" cy="660" r="50" fill="#111"/>'
  const bag = '<rect x="420" y="700" width="660" height="820" rx="60" fill="FILL"/><path d="M560 700c0-260 380-260 380 0" stroke="FILL" stroke-width="50" fill="none"/>', bagSide = '<rect x="560" y="700" width="380" height="820" rx="60" fill="FILL"/><rect x="700" y="560" width="100" height="160" fill="FILL"/>'
  const MO = `https://${M.office}`, S = `https://${M.style}`, T = `https://${M.tech}`, KO = `https://${K.office}`, KS = `https://${K.shop}`

  await step('E', 'Vyra makes two businesses, each with its own database and photo folder', async () => {
    vyra('migrate')
    vyra('new-shop', [], { VYRA_SHOP: JSON.stringify({ id: 'moyo', owner: { username: 'chipo', fullName: 'Chipo Moyo' }, websites: [{ id: 'style', name: 'Moyo Style', sells: 'fashion' }, { id: 'tech', name: 'Moyo Tech', sells: 'other' }] }), VYRA_OWNER_PASSWORD: 'never-given-to-anybody' })
    vyra('new-shop', [], { VYRA_SHOP: JSON.stringify({ id: 'kuda', owner: { username: 'kuda', fullName: 'Kuda Sibanda' }, websites: [{ id: 'shop', name: 'Kuda Wear', sells: 'fashion' }] }), VYRA_OWNER_PASSWORD: 'never-given-to-anybody' }); await start()
  })
  /** A person's first sign-in: the link, an own password, then the code for the second step. */
  const firstSignIn = async (p: Page, shop: string, user: string, phone: string, pictures = false) => {
    let used = 0; const link = /https:\/\/\S+/.exec(vyra('new-login', [shop, user, phone, 'desk']))![0]; await p.goto(link)
    await p.locator('#join-phone').fill(phone); await p.locator('#join-password').fill(PASSWORD); if (pictures) await shot(p, 'link-from-vyra'); await p.getByTestId('join-save').click()
    await p.getByTestId('step-start').click(); await p.locator('#step-password').fill(PASSWORD); await p.getByTestId('step-submit').click(); const secret = (await p.getByTestId('step-key').innerText()).replace(/\s/g, '')
    const code = async () => { while (stepAt(Date.now()) <= used) await p.waitForTimeout(500); used = stepAt(Date.now()); return codeAt(secret, used) }
    await p.locator('#step-code').fill(await code()); await p.getByTestId('step-submit').click(); await p.getByTestId('step-codes').waitFor(); await p.getByTestId('step-codes-done').click(); await p.getByTestId('notice-private').first().waitFor()
    return code
  }
  const { p: o } = await screen('owner'); let code: () => Promise<string> = async () => ''
  await step('E', 'The owner signs in for the first time and sees what is still to do', async () => { code = await firstSignIn(o, 'moyo', 'chipo', '0775550140', true); await shot(o, 'home-both-websites-private') })
  await step('E', 'The owner starts the set-up of website 1 and stops half way', async () => {
    await o.goto(`${MO}/website/sites/style`); await o.getByTestId('site-save').waitFor(); await shot(o, 'set-up-nothing-done', 'get-ready')
    await o.locator('#site-tagline').fill('Clothes for every day'); await o.locator('#site-whatsapp').fill('0775550141'); await o.getByTestId('site-colours-picker').getByRole('button', { name: 'Red' }).first().click(); await o.getByTestId('site-save').click(); await o.waitForTimeout(1500)
    check((await o.locator('[data-testid^=ready-][data-done=false]').count()) > 0, 'something must still be open'); await shot(o, 'set-up-half-done', 'get-ready')
  })
  await step('E', 'The owner comes back later, signs in again and goes on where they stopped', async () => {
    await o.context().clearCookies(); await o.goto(MO); await o.getByTestId('login-username').fill('chipo'); await o.getByTestId('login-password').fill(PASSWORD); await o.getByTestId('login-submit').click(); await o.getByTestId('login-code').fill(await code()); await o.getByTestId('login-submit').click(); await o.getByTestId('bottom-nav').waitFor()
    await shot(o, 'home-says-what-is-left'); await o.goto(`${MO}/website/sites/style`); await o.getByTestId('site-save').waitFor()
    check((await o.locator('#site-tagline').inputValue()) === 'Clothes for every day' && /775550141/.test(await o.locator('#site-whatsapp').inputValue()), 'what was typed before must still be there')
    const empty = await o.evaluate(() => fetch('/api/website/sites/style', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ whatsappNumber: '12' }) }).then(async (r) => [r.status, await r.text()])); check(empty[0] === 400, `a number that cannot be right is refused: ${empty.join(' ').slice(0, 200)}`)
    await o.locator('#site-terms').fill('Pay with EcoCash, card or cash.\nCollect at our shop, or ask about delivery.\nExchange within 7 days with your receipt.'); await o.getByTestId('site-save').click(); await o.locator('[data-testid=ready-terms][data-done=true]').waitFor()
    check((await o.getByTestId('ready-number').getByRole('link').getAttribute('href'))?.includes('Test%20from'), 'the test message to the owner\'s own number'); await o.getByTestId('ready-arrived').click(); await o.locator('[data-testid=ready-number][data-done=true]').waitFor(); await shot(o, 'set-up-almost-done', 'get-ready')
  })
  await step('E', 'Website 2: its own words, number and colour', async () => {
    await o.goto(`${MO}/website/sites/tech`); await o.getByTestId('site-save').waitFor(); await o.locator('#site-tagline').fill('Phones that work'); await o.locator('#site-whatsapp').fill('0775550142'); await o.getByTestId('site-colours-picker').getByRole('button', { name: 'Blue' }).first().click()
    await o.locator('#site-terms').fill('Pay with EcoCash, card or cash.\nCollect at our shop.\nSeven days to bring it back if it does not work.'); await o.getByTestId('site-save').click(); await o.locator('[data-testid=ready-terms][data-done=true]').waitFor(); await o.getByTestId('ready-arrived').click(); await o.locator('[data-testid=ready-number][data-done=true]').waitFor(); await shot(o, 'website-2-own-details')
  })

  type Extra = { sizes?: string; colours?: string; description?: string; brand?: string; model?: string; ram?: string; storage?: string; quantity?: string; preview?: string; refused?: RegExp }
  /** The owner adds a product on the phone: photos, name, price, where it shows, and the details customers choose by. */
  const add = async (sites: string[], name: string, price: string, category: string, files: Awaited<ReturnType<typeof picture>>[], x: Extra = {}) => {
    await o.goto(`${MO}/`); await o.getByTestId('bottom-nav-action').click(); await o.getByRole('link', { name: /Add product/ }).first().click(); await o.getByTestId('add-form').waitFor()
    await o.getByTestId('add-photo-file').setInputFiles(files); await o.getByText('Add more photos').waitFor(); await o.getByTestId('add-photo-list').locator('img').nth(files.length - 1).waitFor(); await o.locator('#add-name').fill(name); await o.locator('#add-price').fill(price); await o.locator('#add-quantity').fill(x.quantity ?? '4')
    const own = o.locator('#add-category'); if (await own.count()) { const has = (await own.locator('option').allInnerTexts()).find((t) => t.trim() === category); await own.selectOption(has ? { label: has } : 'new') } if (await o.locator('#add-new-category').isVisible()) await o.locator('#add-new-category').fill(category)
    for (const id of ['style', 'tech']) await o.getByTestId(`add-site-${id}`).setChecked(sites.includes(id))
    if (x.brand) { await o.locator('#add-brand').fill(x.brand); await o.locator('#add-model').fill(x.model!); await o.locator('#add-ram').selectOption(x.ram!); await o.locator('#add-storage').selectOption(x.storage!) }
    if (x.sizes || x.colours || x.description) { if (!(await o.locator('#add-description').isVisible())) await o.getByTestId('add-more-toggle').click(); if (x.description) await o.locator('#add-description').fill(x.description); if (x.sizes) await o.locator('#add-sizes').fill(x.sizes); if (x.colours) await o.locator('#add-colours').fill(x.colours) }
    if (x.preview) { await shot(o, `${x.preview}-form`, 'add-save'); await o.getByTestId('add-preview').click(); await o.getByTestId('preview-name').waitFor(); await shot(o, `${x.preview}-what-customers-will-see`); check((await o.getByTestId('preview-name').innerText()).includes(name) && (await o.getByTestId('preview-price').innerText()).includes(price), 'the look before saving shows the name and price'); if (x.colours) check((await o.getByTestId('preview-colours').innerText()).includes(x.colours.split(',')[0]), 'the look shows the colours'); await o.getByRole('button', { name: 'Close' }).click() }
    if (x.refused) { await o.getByTestId('add-save').click(); await o.getByText(x.refused).first().waitFor(); await shot(o, 'product-refused-says-what-is-missing'); return { id: 0, slug: null as string | null } }
    await o.getByTestId('add-save').click(); await o.getByTestId('add-done').waitFor(); if (x.preview) await shot(o, `${x.preview}-saved`)
    return (await dm.product.findFirstOrThrow({ where: { productName: name }, orderBy: { id: 'desc' } }))
  }
  let trousersId = 0, shirtId = 0, shirtSlug = ''
  let bagId = 0, dressId = 0, scarfId = 0, bagSlug = '', dressSlug = ''
  await step('A', 'The owner makes a product: two photos, price, colours, both websites, and looks before saving', async () => {
    const b = await add(['style', 'tech'], 'Canvas laptop bag', '30', 'Bags', [await picture('#5b6b3a', bag, 'front.jpg'), await picture('#5b6b3a', bagSide, 'side.jpg')], { colours: 'Olive, Black', description: 'Strong canvas. Fits a 15 inch laptop.', quantity: '5', preview: 'bag' }); bagId = b.id; bagSlug = b.slug!
    check((await dm.productImage.count({ where: { productId: b.id } })) === 2 || (await dm.websiteOffer.findFirstOrThrow({ where: { productId: b.id } })).imageKeys.length === 2, 'both photos are kept'); check((await dm.websiteOffer.count({ where: { productId: b.id, live: true, approvedBy: 'chipo' } })) === 2, 'it is approved for both websites by the owner')
    check((await readdir(path.join(photosM))).length > 0 && (await readdir(photosK)).length === 0, 'the photos are in this business\'s own folder only')
  })
  await step('A', 'More products for both websites', async () => {
    const d = await add(['style'], 'Red wrap dress', '35', 'Dresses', [await picture('#a3202c', dress)], { sizes: 'S, M, L', colours: 'Red, Navy', description: 'Cotton, lined.' }); dressId = d.id; dressSlug = d.slug!
    scarfId = (await add(['style'], 'Blue scarf', '12', 'Scarves', [await picture('#2c4f9e', '<rect x="300" y="800" width="900" height="300" rx="40" fill="FILL"/>')])).id
    for (const [ram, storage, price, colour] of [['8', '128', '120', '#23456b'], ['8', '256', '140', '#3a3a3a'], ['12', '256', '165', '#7a5c1e']]) await add(['tech'], 'Kite 7 phone', price, 'Phones', [await picture(colour, mobile)], { brand: 'Kite', model: 'Kite 7', ram, storage })
    await add(['tech'], 'Pebble earbuds', '25', 'Sound', [await picture('#444444', '<circle cx="600" cy="1000" r="160" fill="FILL"/><circle cx="950" cy="1000" r="160" fill="FILL"/>')], { brand: 'Pebble', model: 'Buds 2', ram: '', storage: '' })
    await add(['tech'], 'Zed 5 phone', '90', 'Phones', [await picture('#8a2b2b', mobile)], { brand: 'Zed', model: 'Zed 5', ram: '4', storage: '64', quantity: '0' })
  })
  /** The last steps before a website opens: agree, look at it privately, open it. */
  const openSite = async (id: string, host: string) => {
    const { p: stranger, c } = await screen('stranger'); await stranger.goto(host); check(await stranger.getByText('This shop opens soon.').count(), 'a stranger must not see it yet'); if (id === 'style') await shot(stranger, 'stranger-sees-nothing-yet')
    await o.goto(`${MO}/website/sites/${id}`); await o.getByTestId('ready-agree').waitFor(); await o.getByTestId('agree-yes').click(); await o.locator('[data-testid=ready-agree][data-done=true]').waitFor()
    const [look] = await Promise.all([o.context().waitForEvent('page'), o.getByTestId('ready-look').click()]); await look.waitForLoadState(); await look.waitForTimeout(1500); open.push(look); await shot(look, `${id}-private-look`); await look.close(); await o.bringToFront(); await o.reload()
    await o.locator('[data-testid=ready-seen][data-done=true]').waitFor(); await shot(o, `${id}-ready-to-open`, 'get-ready'); await o.getByTestId('ready-open').click(); await o.getByRole('button', { name: 'Open it', exact: true }).click(); await o.getByTestId('just-opened').waitFor(); await shot(o, `${id}-opened`)
    await stranger.goto(host); check(!(await stranger.getByText('opens soon').count()), 'a stranger must see it now'); await c.close()
  }
  letter = 'E'; n = 20
  await step('E', 'Everything needed is there: website 1 opens', async () => { n = Math.max(n, 20); await openSite('style', S) })
  await step('E', 'Website 2 has no free trial: it says so, a made-up payment is written down, then it opens', async () => {
    await o.goto(`${MO}/website/sites/tech`); await o.getByTestId('ready-plan').waitFor(); await shot(o, 'tech-needs-a-plan', 'ready-plan'); check((await o.getByTestId('ready-plan').getAttribute('data-done')) === 'false', 'the second website has no free trial')
    await o.getByTestId('ready-plan').getByRole('link').click(); await o.getByTestId('bill-new').click(); await o.getByTestId('pay-website:tech-essential').click(); await o.getByTestId('pay-website:style-none').click(); await o.getByTestId('pay-total').waitFor(); await o.getByTestId('pay-make').click(); await o.getByTestId('bill-how').waitFor()
    const number = /V-MOYO-\d+/.exec(o.url())![0], day = new Date(Date.now() + 2 * 3600_000).toISOString().slice(0, 10); vyra('bills', ['moyo', 'paid', number, '15.00', 'USD', 'ecocash', day, 'MADE-UP-1', 'desk']); await openSite('tech', T)
  })

  const { p: cu } = await screen('customer')
  const waText = async (p: Page, sel = 'a[href*="wa.me"]:visible') => decodeURIComponent((await p.locator(sel).first().getAttribute('href')) ?? '')
  await step('A', 'A customer looks around website 1, opens the bag, chooses a colour and gets the WhatsApp message ready', async () => {
    letter = 'A'; n = Math.max(n, 10)
    await cu.goto(`${S}/`); await cu.waitForTimeout(1500); await shot(cu, 'customer-home-website-1'); await cu.goto(`${S}/p/${bagSlug}`); await cu.waitForTimeout(1500); await shot(cu, 'customer-product')
    const black = cu.getByRole('button', { name: 'Black', exact: true }).first(); if (await black.count()) { await black.click(); await cu.waitForTimeout(300) } else check(false, 'the customer cannot choose a colour on this page')
    await shot(cu, 'customer-chose-black'); const text = (await cu.locator(`a[href*="wa.me"][href*="${bagSlug}"]`).evaluateAll((l) => l.map((a) => decodeURIComponent((a as HTMLAnchorElement).href)))).find((t) => /Black/.test(t)) ?? await waText(cu, `a[href*="wa.me"][href*="${bagSlug}"]:visible`); check(text.includes('263775550141') && text.includes('Canvas laptop bag') && /Black/.test(text) && text.includes(M.style), `the message goes to website 1's number, with the product, colour and link: ${text.slice(0, 300)}`)
    check((await cu.evaluate(() => fetch('https://wa.me').then(() => 'reached', () => 'blocked'))) === 'blocked', 'nothing can leave this machine')
  })
  await step('A', 'A change nobody approved takes two products off; the owner sees why, says yes to both at once: one comes back, one is told why not', async () => {
    // A helper's change that did not pass an approver, however it reached the database.
    await dm.product.update({ where: { id: dressId }, data: { sizes: 'S, M', colours: 'Red', updatedBy: 'tariro' } })
    // And one that lost its category, which every product on a website needs.
    await dm.product.update({ where: { id: scarfId }, data: { categoryId: null, updatedBy: 'tariro' } })
    check((await dm.websiteOffer.findUniqueOrThrow({ where: { websiteId_productId: { websiteId: 'style', productId: dressId } } })).needsApproval, 'the dress waits'); check((await dm.product.findUniqueOrThrow({ where: { id: dressId } })).currentQuantity === 4, 'its stock is untouched')
    await o.goto(`${MO}/`); await o.getByTestId('notice-approve').waitFor(); await shot(o, 'home-says-two-products-wait'); check(/Moyo Style: 2 products wait for you/.test(await o.getByTestId('notice-approve').innerText()), 'the first screen tells the owner'); await o.getByTestId('notice-approve').click()
    await o.getByTestId('site-waiting-note').waitFor(); await shot(o, 'owner-is-told-two-wait', 'site-waiting-note'); await o.getByTestId('site-which-waiting').click(); await o.getByTestId('site-approve-all').waitFor(); await shot(o, 'owner-sees-what-waits-and-why', 'site-approve-all'); check(/tariro changed.*sizes.*colours/i.test(await o.getByTestId(`site-why-${dressId}`).innerText()) && /category/i.test(await o.getByTestId(`site-why-${scarfId}`).innerText()), `the list says who changed what: ${(await o.getByTestId('site-products').innerText()).replace(/\n/g, ' | ').slice(0, 300)}`)
    // While the owner's list is open, the helper changes the dress once more. The owner's yes was for what the screen shows, so it must not count.
    check(/Sizes now: S, M/.test(await o.getByTestId(`site-why-${dressId}`).innerText()), 'the list shows the sizes the owner is saying yes to'); await dm.product.update({ where: { id: dressId }, data: { sizes: 'S', updatedBy: 'tariro' } })
    await o.getByTestId('site-approve-all').click(); await o.getByTestId('site-approve-results').waitFor(); await shot(o, 'a-yes-for-something-that-changed-meanwhile-is-not-taken', 'site-approve-results'); const old = await o.getByTestId('site-approve-results').innerText()
    check(/Red wrap dress: This changed after you looked at it/.test(old) && /0 on show again, 2 not yet/.test(old), `the old yes is refused with a reason: ${old.replace(/\n/g, ' | ').slice(0, 300)}`); check(!(await dm.websiteOffer.findUniqueOrThrow({ where: { websiteId_productId: { websiteId: 'style', productId: dressId } } })).live, 'the dress is still off')
    await o.getByText('Sizes now: S.', { exact: false }).first().waitFor(); await shot(o, 'the-list-now-shows-the-newer-change', 'site-approve-all')
    await o.getByTestId('site-approve-all').click(); await o.getByText('Red wrap dress: on show again').waitFor(); await shot(o, 'one-shown-again-one-told-why-not', 'site-approve-results'); const said = await o.getByTestId('site-approve-results').innerText(); check(/Red wrap dress: on show again/.test(said) && /Blue scarf: .*category/i.test(said), `each product gets its own answer: ${said.replace(/\n/g, ' | ').slice(0, 300)}`)
    check((await dm.websiteOffer.findUniqueOrThrow({ where: { websiteId_productId: { websiteId: 'style', productId: dressId } } })).live, 'the dress is on show again'); check(!(await dm.websiteOffer.findUniqueOrThrow({ where: { websiteId_productId: { websiteId: 'style', productId: scarfId } } })).live, 'the scarf that is not complete stays off')
    await cu.goto(`${S}/p/${dressSlug}`); await cu.waitForTimeout(1200); check((await cu.getByText('Red wrap dress').count()) > 0, 'the customer sees the dress again'); await shot(cu, 'customer-sees-the-dress-again')
  })

  await step('B', 'Website 2 gets its own price and its own photo for the same bag', async () => {
    await o.goto(`${MO}/website/sites/tech`); await o.getByTestId(`site-product-${bagId}`).click(); await o.getByTestId('offer-form').waitFor(); await o.locator('#offer-price').fill('28'); await o.locator('#offer-title').fill('Laptop bag, 15 inch')
    await o.getByTestId('offer-photo-file').setInputFiles([await picture('#1d1d1d', bag, 'black.jpg')]); await o.waitForTimeout(2500); for (const i of [0, 1]) { const b = o.getByTestId(`offer-photo-${i}`); if ((await b.getAttribute('aria-pressed')) === 'true') await b.click() } await shot(o, 'own-price-and-photo-for-website-2', 'offer-save'); await o.getByTestId('offer-save').click(); await o.getByTestId('offer-form').waitFor({ state: 'detached' })
    const a = await dm.websiteOffer.findUniqueOrThrow({ where: { websiteId_productId: { websiteId: 'style', productId: bagId } } }), b = await dm.websiteOffer.findUniqueOrThrow({ where: { websiteId_productId: { websiteId: 'tech', productId: bagId } } })
    check(Number(a.priceUsd) === 30 && Number(b.priceUsd) === 28 && b.title === 'Laptop bag, 15 inch', `the two prices: ${a.priceUsd} and ${b.priceUsd}`); check(a.imageKeys.join() !== b.imageKeys.join() && b.imageKeys.length === 1, `the two sets of photos differ: ${a.imageKeys.length} and ${b.imageKeys.length}`)
    await cu.goto(`${S}/p/${bagSlug}`); await cu.waitForTimeout(1200); check(await cu.getByText('$30').count(), 'website 1 shows $30'); await shot(cu, 'website-1-shows-30')
    await cu.goto(`${T}/p/${bagSlug}`); await cu.waitForTimeout(1200); check((await cu.getByText('$28').count()) > 0 && (await cu.getByText('Laptop bag, 15 inch').count()) > 0, 'website 2 shows its own name and $28'); await shot(cu, 'website-2-shows-28-own-photo')
  })
  await step('B', 'The bag comes off website 1; website 2 still shows it; the stock is the same', async () => {
    await o.goto(`${MO}/website/sites/style`); await o.getByTestId(`site-product-${bagId}`).click(); await o.getByTestId('offer-form').waitFor(); await o.getByTestId('offer-live').click(); await shot(o, 'taking-it-off-website-1'); await o.getByTestId('offer-save').click(); await o.getByTestId('offer-form').waitFor({ state: 'detached' })
    const r1 = await cu.goto(`${S}/p/${bagSlug}`); check(r1?.status() === 404, `website 1 no longer has the page: ${r1?.status()}`); await shot(cu, 'website-1-no-longer-has-it'); await cu.goto(`${S}/shop`).catch(() => null); check(!(await cu.getByText('Canvas laptop bag').count()), 'not in website 1\'s list')
    const r2 = await cu.goto(`${T}/p/${bagSlug}`); check(r2?.status() === 200 && (await cu.getByText('$28').count()) > 0, 'website 2 still shows it'); await shot(cu, 'website-2-still-has-it')
    check((await dm.product.findUniqueOrThrow({ where: { id: bagId } })).currentQuantity === 5, 'five are still in stock'); check((await dm.stockMovement.count({ where: { productId: bagId } })) <= 1, 'no stock was moved')
    await o.goto(`${MO}/website/sites/style`); await o.getByTestId(`site-product-${bagId}`).click(); await o.getByTestId('offer-history-toggle').click(); await o.getByTestId('offer-history').waitFor(); await shot(o, 'what-happened-before', 'offer-history'); check(/Taken off/.test(await o.getByTestId('offer-history').innerText()), 'the history says it was taken off')
  })

  await step('C', 'A customer on website 2 searches, filters by storage, and sees a sold-out product marked', async () => {
    await cu.goto(`${T}/`); await cu.waitForTimeout(1500); await shot(cu, 'customer-home-website-2'); await cu.goto(`${T}/search?q=phone`); await cu.getByTestId('search-results').waitFor(); await shot(cu, 'search-phone')
    check(/Sold out/i.test(await cu.getByTestId('search-results').innerText()), 'the phone with none left says sold out'); const before = await cu.getByTestId('search-card').count()
    await cu.getByTestId('search-filters').click(); await cu.getByRole('dialog').getByText('256 GB', { exact: true }).first().click(); await shot(cu, 'filters'); await cu.getByTestId('search-show').click(); await cu.waitForTimeout(1200); await shot(cu, 'only-256-gb')
    const after = await cu.getByTestId('search-card').count(); check(before === 4 && after === 2, `four phones, two with 256 GB: ${before} and ${after}`)
  })
  await step('C', 'The customer opens the Kite 7, chooses 12 GB and 256 GB, shares it and gets the message ready', async () => {
    await cu.getByTestId('search-card').first().click(); await cu.getByTestId('versions').waitFor(); await shot(cu, 'versions', 'versions'); check((await cu.getByTestId('versions').locator('a').count()) === 3, 'three versions of the same model')
    await cu.getByTestId('versions').getByRole('link', { name: /12\s*GB/ }).click(); await cu.waitForURL(/\/p\//); await cu.waitForTimeout(1200); check(await cu.getByText('$165').count(), 'the price of the chosen version'); await shot(cu, 'chosen-12-256')
    await cu.getByRole('button', { name: 'Share' }).first().click(); await cu.waitForTimeout(400); const shared = await cu.evaluate(() => (window as unknown as { shared: { url: string; title: string }[] }).shared); check(shared.length === 1 && shared[0].url.includes(M.tech) && shared[0].url.includes('/p/') && /Kite 7/.test(shared[0].title), `what is shared: ${JSON.stringify(shared)}`)
    const text = await waText(cu, '[data-testid=product-ask]:visible'); check(text.includes('263775550142') && /Kite 7/.test(text) && /12\s*GB/.test(text) && /256\s*GB/.test(text) && text.includes(M.tech), `the message goes to website 2's number with model, memory and storage: ${text.slice(0, 300)}`); check(!text.includes('263775550141'), 'not to website 1\'s number')
  })
  await step('C', 'Several products in one message', async () => {
    await cu.getByTestId('list-add').first().click(); await cu.goto(`${T}/search?q=earbuds`); await cu.getByTestId('search-card').first().click(); await cu.getByTestId('list-add').first().waitFor(); await cu.getByTestId('list-add').first().click(); await cu.getByTestId('list-open').first().click(); await cu.getByTestId('list-send').waitFor(); await shot(cu, 'list-of-two')
    const text = await waText(cu, '[data-testid=list-send]'); check(text.includes('263775550142') && /Kite 7/.test(text) && /Pebble earbuds/.test(text) && /190/.test(await cu.getByTestId('list-total').innerText()), `one message with both and the total: ${text.slice(0, 400)}`)
  })
  await step('C', 'The same pages on a tablet and on a computer', async () => {
    for (const [name, w, h] of [['tablet', 820, 1180], ['computer', 1366, 800]] as const) { const { p, c } = await screen('customer', w, h); await p.goto(`${T}/search?q=phone`); await p.getByTestId('search-results').waitFor(); await p.waitForTimeout(800); await shot(p, `website-2-${name}`); await p.goto(`${S}/`); await p.waitForTimeout(1500); const got = p.getByRole('button', { name: 'Got it' }); if (await got.count()) { await got.click(); await p.waitForTimeout(600) } await shot(p, `website-1-${name}`); await c.close() }
  })

  await step('D', 'Studio: made-up credits are written down for this business; the owner agrees and sends a photo', async () => {
    await o.goto(`${MO}/capture`); await o.getByTestId('agree-yes').click(); await o.getByTestId('capture-form').waitFor(); await shot(o, 'studio-no-credits-yet'); await o.getByTestId('studio-credits').locator('button').first().click(); await o.getByTestId('ask-500').click(); await o.getByTestId('ask-go').click(); await o.getByTestId('ask-open').waitFor(); await o.getByTestId('ask-bill').click(); await o.getByTestId('bill-how').waitFor()
    const number = /V-MOYO-\d+/.exec(o.url())![0], day = new Date(Date.now() + 2 * 3600_000).toISOString().slice(0, 10); vyra('bills', ['moyo', 'paid', number, '5.00', 'USD', 'ecocash', day, 'MADE-UP-2', 'desk']); await o.goto(`${MO}/capture`); await o.getByTestId('studio-available').waitFor(); check(/500/.test(await o.getByTestId('studio-available').innerText()), 'the 500 made-up credits are there')
    await o.getByTestId('capture-subject-PRODUCT').click(); await o.getByTestId('capture-reference-input').setInputFiles([await picture('#6b4a23', mobile)]); await o.waitForTimeout(700); await o.locator('#capture-price').fill('95'); await shot(o, 'studio-photo-and-price', 'capture-submit'); await o.getByTestId('capture-submit').click()
  })
  const left = async (d = dm) => (await d.studioAccount.findUnique({ where: { id: 1 } }))?.available ?? 0
  await step('D', 'The sample AI makes the photos; a second check marks one; the owner says no to it with a reason and gets a new one free', async () => {
    await o.getByTestId('capture-review').click({ timeout: 60_000 }); await o.getByTestId('capture-remake-1').waitFor({ timeout: 60_000 }); const had = await left(); check(had === 420, `420 credits must be left, not ${had}`); await shot(o, 'studio-result-with-a-mark')
    check((await dm.studioCheck.count()) > 0, 'every made photo was looked at by the second check'); check(await o.getByText(/Sample: here a second check/).count(), 'the mark tells the owner what to compare')
    await o.getByTestId('capture-remake-1').click(); await o.locator('#again-words').fill('There is one lens too many'); await shot(o, 'studio-say-what-is-wrong'); await o.getByTestId('again-go').click(); await o.getByTestId('again').waitFor({ state: 'detached' }); await o.getByTestId('capture-remake-1').waitFor(); await o.waitForTimeout(800); check((await left()) === had, 'the correction was free')
  })
  await step('D', 'The owner must say they looked, then approves, downloads the photos and puts the product on website 2', async () => {
    await o.getByTestId('capture-to-websites').click(); await o.waitForTimeout(1200); check(/\/capture\//.test(o.url()) && (await dm.product.count({ where: { productName: 'Sample product' } })) === 0, 'it cannot be used before the owner says they looked'); await shot(o, 'studio-marked-must-look-first', 'capture-looked'); await o.getByTestId('capture-looked').check()
    await o.getByTestId('capture-to-websites').click(); await o.waitForURL(/website\/products/); await o.getByTestId('add-form').waitFor(); await o.getByTestId('add-site-tech').check(); const c = o.locator('#add-category'); if (await c.count() && !(await c.inputValue())) await c.selectOption({ index: 1 }); await shot(o, 'studio-product-form'); await o.getByTestId('add-save').click(); await o.getByText(/is changed|Changed|saved/i).first().waitFor()
    await o.goto(`${MO}/capture`); await o.getByTestId('capture-archive').waitFor(); await shot(o, 'studio-download', 'capture-archive'); const [file] = await Promise.all([o.waitForEvent('download'), o.getByTestId('capture-archive').click()]); const where = path.join(tmp, 'studio.zip'); check(!(await file.failure()), `the download: ${await file.failure()}`); await file.saveAs(where); const list = spawnSync('python3', ['-I', '-m', 'zipfile', '-l', where], { encoding: 'utf8' }).stdout; check((list.match(/\.(webp|png|jpg)/g) ?? []).length >= 3, `the finished photos are in the download: ${list.slice(0, 300)}`)
    await cu.goto(`${T}/search?q=Sample`); await cu.waitForTimeout(1200); check(await cu.getByText('Sample product').count(), 'the Studio product is on website 2'); await shot(cu, 'studio-product-on-website-2')
  })

  await step('D', 'The AI service does not answer: the owner is told in plain words, nothing is lost, and Retry finishes the work', async () => {
    const before = await left(); await o.goto(`${MO}/capture`); await o.getByTestId('capture-form').waitFor(); await o.getByTestId('capture-subject-PRODUCT').click(); await o.getByTestId('capture-reference-input').setInputFiles([await picture('#2b2b2b', mobile, 'case.jpg')]); await o.waitForTimeout(700); await o.locator('#capture-price').fill('20'); await o.locator('#capture-notes').fill(`Black case. ${SAMPLE_DOWN_ONCE}`); await o.getByTestId('capture-submit').click()
    await o.getByTestId('capture-error').first().waitFor({ timeout: 60_000 }); const words = await o.getByTestId('capture-error').first().innerText(); await shot(o, 'studio-the-service-did-not-answer', 'capture-error')
    check(!/503|Unavailable|Error|undefined/.test(words) && words.length > 10, `plain words for the owner: ${words}`); const failed = await dm.captureDraft.findFirstOrThrow({ orderBy: { id: 'desc' } }); check(failed.status === 'FAILED' && !!failed.error && (await dm.product.count({ where: { productName: 'Sample product' } })) === 1, `the work is kept as not finished, and no product is made from it: ${failed.status}, ${failed.generatedKeys.length} photos so far`)
    const during = await left(); check(during >= before - 80 && during <= before, `no more than this product's credits are set aside: ${before} then ${during}`)
    await o.getByTestId('capture-retry').first().click(); await o.getByTestId('capture-review').first().waitFor({ timeout: 90_000 }); await o.waitForTimeout(1500); const done = await dm.captureDraft.findUniqueOrThrow({ where: { id: failed.id } }); check(done.status !== 'FAILED' && done.generatedKeys.length === 3, `after Retry it is made: ${done.status}, ${done.generatedKeys.length} photos`)
    check((await left()) === before - 80, `it was paid for once: ${before} then ${await left()}`); await shot(o, 'studio-after-retry-it-is-made')
  })

  // ZP-982, VS10 pilot criteria: change and remove items in one website's selection; websites never mix; one tap is counted once; no sale, no stock change; the fashion feed comes back where the customer was.
  const person = async () => { const c = await browser.newContext({ viewport: { width: 360, height: 740 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, ignoreHTTPSErrors: true, userAgent: 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36' }); await c.addInitScript("Object.defineProperty(Navigator.prototype, 'webdriver', { get: function () { return false } })"); const p = await c.newPage(); p.setDefaultTimeout(20_000); p.on('pageerror', (e) => check(false, `customer: the page broke: ${e.message}`)); open.push(p); return { p, c } }
  const { p: sel, c: selC } = await person(), taps = () => dm.analyticsEvent.count({ where: { type: 'whatsapp_enquire' } })
  await step('G', 'A customer builds a selection on website 2, changes colour and number, removes one and puts it back', async () => {
    for (const q of ['Laptop bag', 'Kite 7', 'earbuds']) { await sel.goto(`${T}/search?q=${encodeURIComponent(q)}`); await sel.getByRole('button', { name: /^Add .* to your list$/ }).first().click(); await sel.waitForTimeout(400) }
    await sel.goto(`${T}/list`); await sel.getByTestId('list-send').waitFor(); check((await sel.getByTestId('list-line').count()) === 3, `three products in the list: ${await sel.getByTestId('list-line').count()}`); await shot(sel, 'selection-of-three')
    const line = (name: RegExp) => sel.getByTestId('list-line').filter({ hasText: name }); await line(/Laptop bag/).getByLabel('Colour').selectOption('Black'); await line(/earbuds/).getByRole('button', { name: 'One more' }).click(); await sel.waitForTimeout(400)
    const total = async () => (await sel.getByTestId('list-total').innerText()).replace(/\s+/g, ' '), first = await total(); const kite = (await line(/Kite 7/).innerText()).split('\n')[0]
    await line(/Kite 7/).getByRole('button', { name: /^Remove/ }).click(); await sel.getByTestId('list-undo').waitFor(); const without = await total(); await shot(sel, 'one-removed-can-be-put-back', 'list-undo'); await sel.getByTestId('list-undo').click(); await sel.waitForTimeout(400); const again = await total()
    check(first === again && first !== without && (await sel.getByTestId('list-line').count()) === 3, `the total follows: ${first}, then ${without}, then ${again}`); await line(/Kite 7/).getByRole('button', { name: /^Remove/ }).click(); await sel.waitForTimeout(400)
    const text = await waText(sel, '[data-testid=list-send]'); check(text.includes('263775550142') && /Laptop bag, 15 inch/.test(text) && /Black/.test(text) && /Pebble earbuds/.test(text) && /2/.test(text) && !/Kite 7/.test(text) && /\$78/.test(await total()), `the message has the bag in Black and two earbuds, not the phone (${kite}), total $78: ${text.slice(0, 400)} | ${await total()}`); await shot(sel, 'selection-changed')
  })
  await step('G', 'The selection belongs to that website only; website 1 keeps its own', async () => {
    await sel.goto(`${S}/list`); await sel.getByTestId('list-empty').waitFor(); await shot(sel, 'website-1-has-its-own-empty-list'); check(!(await sel.getByText(/Laptop bag|earbuds/).count()), 'nothing of website 2 is in website 1\'s list')
    await sel.goto(`${S}/p/${dressSlug}`); await sel.waitForTimeout(1500); const got = sel.getByRole('button', { name: 'Got it' }); if (await got.count()) await got.click(); await sel.getByRole('button', { name: /Add .*to your list|Add to list/ }).first().click(); await sel.waitForTimeout(400)
    await sel.goto(`${S}/list`); await sel.getByTestId('list-send').waitFor(); const one = await waText(sel, '[data-testid=list-send]'); check((await sel.getByTestId('list-line').count()) === 1 && one.includes('263775550141') && /Red wrap dress/.test(one) && !/earbuds|Laptop/.test(one), `website 1's message goes to its own number with its own product: ${one.slice(0, 300)}`)
    await sel.goto(`${T}/list`); await sel.getByTestId('list-send').waitFor(); check((await sel.getByTestId('list-line').count()) === 2 && !(await sel.getByText('Red wrap dress').count()), 'website 2 still has its two, and not the dress')
    await sel.goto(`${KS}/list`).catch(() => null); check(!(await sel.getByText(/Laptop bag|earbuds|Red wrap dress/).count()), 'the other business sees none of it')
  })
  await step('G', 'One tap on Send is counted once, for that website; nothing is sold and no stock moves', async () => {
    const stock = async () => JSON.stringify(await dm.product.findMany({ select: { id: true, currentQuantity: true }, orderBy: { id: 'asc' } })), before = { taps: await taps(), stock: await stock(), sales: await dm.sale.count(), moves: await dm.stockMovement.count() }
    await sel.goto(`${T}/list`); await sel.getByTestId('list-send').waitFor(); await sel.getByTestId('list-send').evaluate((a: HTMLAnchorElement) => { a.addEventListener('click', (e) => e.preventDefault()); a.click() }); await sel.waitForTimeout(500); await sel.goto(`${T}/`); await sel.waitForTimeout(3000)
    check((await taps()) === before.taps + 1, `one tap, one count: ${before.taps} then ${await taps()}`); check((await dk.analyticsEvent.count({ where: { type: 'whatsapp_enquire' } })) === 0, 'the other business counted nothing')
    check((await stock()) === before.stock && (await dm.sale.count()) === before.sales && (await dm.stockMovement.count()) === before.moves, 'no sale was written and no stock moved')
  })
  await step('G', 'The fashion feed comes back to where the customer was', async () => {
    for (const [name, colour] of [['Green skirt', '#2e7d4f'], ['Yellow top', '#c9a227'], ['Grey coat', '#6f6f6f']]) await add(['style'], name, '22', 'Dresses', [await picture(colour, dress)])
    const { p: f, c } = await screen('customer', 1366, 800); await f.goto(`${S}/`); await f.waitForTimeout(1500); const got = f.getByRole('button', { name: 'Got it' }); if (await got.count()) { await got.click(); await f.waitForTimeout(500) }
    for (let i = 0; i < 2; i++) { await f.keyboard.press('ArrowDown'); await f.waitForTimeout(1200) } const at = await f.evaluate(() => location.hash); check(/^#look-/.test(at), `the address remembers the look: ${at}`); await shot(f, 'feed-third-look')
    await f.goto(`${S}/privacy`); await f.waitForTimeout(800); await f.goBack(); await f.waitForTimeout(2000); const back = await f.evaluate(() => { const el = document.getElementById(location.hash.slice(1)); const r = el?.getBoundingClientRect(); return { hash: location.hash, top: r ? Math.round(r.top) : null, height: innerHeight } })
    check(back.hash === at && back.top !== null && Math.abs(back.top) < back.height / 2, `back at the same look, on the screen: ${JSON.stringify(back)} (was ${at})`); await shot(f, 'feed-back-at-the-same-look'); await c.close()
  })
  await step('G', 'The fashion website has search too: by word, size and colour, and the product opens from it', async () => {
    await add(['style'], 'Navy shirt', '28', 'Tops', [await picture('#1f2f55', dress)], { sizes: 'M, XL', colours: 'Navy, White' }); trousersId = (await add(['style'], 'Linen trousers', '32', 'Trousers', [await picture('#b9a37a', dress)], { sizes: 'S, M', colours: 'Sand' })).id
    await cu.goto(`${S}/`); await cu.waitForTimeout(1500); const got = cu.getByRole('button', { name: 'Got it' }); if (await got.count()) { await got.click(); await cu.waitForTimeout(500) }
    await cu.getByRole('link', { name: 'Search products' }).first().click(); await cu.getByTestId('search-results').waitFor(); await cu.waitForTimeout(800); const all = await cu.getByTestId('search-card').count(); await shot(cu, 'fashion-search')
    await cu.getByTestId('search-filters').click(); const d = cu.getByRole('dialog'); check((await d.getByText('Size', { exact: true }).count()) === 1 && (await d.getByText('Colour', { exact: true }).count()) === 1, 'sizes and colours can be chosen')
    check(!(await d.getByText('Storage', { exact: true }).count()) && !(await d.getByText('Memory (RAM)', { exact: true }).count()), 'no phone questions on a clothes website')
    await d.getByText('M', { exact: true }).first().click(); await shot(cu, 'fashion-filters'); await cu.getByTestId('search-show').click(); await cu.waitForTimeout(1200)
    const m = await cu.getByTestId('search-results').innerText(); check((await cu.getByTestId('search-card').count()) === 2 && /Linen trousers/.test(m) && /Navy shirt/.test(m), `size M gives the trousers and the shirt out of ${all}: ${m.replace(/\s+/g, ' ').slice(0, 120)}`)
    check(/size=m/.test(cu.url()), `the choice is in the address, so it can be shared: ${cu.url()}`); await shot(cu, 'fashion-size-m')
    await cu.goto(`${S}/search?size=m&colour=white`); await cu.getByTestId('search-results').waitFor(); check((await cu.getByTestId('search-card').count()) === 1, 'size M and white gives only the shirt')
    await cu.goto(`${S}/search?q=trouser`); await cu.getByTestId('search-results').waitFor(); check((await cu.getByTestId('search-card').count()) === 1, 'a typed word finds the trousers'); await shot(cu, 'fashion-search-word')
    await cu.getByTestId('search-card').first().click(); await cu.waitForURL(/\/p\/linen-trousers/); await cu.waitForTimeout(1500); check(/Linen trousers/.test(await cu.locator('body').innerText()), 'the trousers open from the search'); await shot(cu, 'fashion-product-from-search')
    await cu.goto(`${S}/search?q=kite`); await cu.waitForTimeout(1000); check((await cu.getByTestId('search-card').count()) === 0, 'website 2\'s phones are not found on website 1')
  })
  await step('G', 'A size is finished: the owner taps it, customers see it crossed out and cannot choose it; the website stays as approved and no stock moves', async () => {
    const stock = async () => JSON.stringify(await dm.product.findMany({ select: { id: true, currentQuantity: true }, orderBy: { id: 'asc' } })), before = await stock(), moves = await dm.stockMovement.count()
    await o.goto(`${MO}/website/products/${trousersId}`); await o.getByTestId('add-form').waitFor(); if (!(await o.locator('#add-sizes').isVisible())) await o.getByTestId('add-more-toggle').click()
    const out = o.getByTestId('add-sizes-out'); await out.waitFor(); await out.getByRole('button', { name: 'M', exact: true }).click(); check(/Customers see M crossed out/.test(await o.getByTestId('add-sizes-out-note').innerText()), 'the owner is told what customers will see'); await shot(o, 'owner-marks-size-finished', 'add-sizes-out')
    await o.getByTestId('add-save').click(); await o.getByTestId('add-done').waitFor()
    const row = await dm.product.findUniqueOrThrow({ where: { id: trousersId }, select: { sizes: true, sizesOut: true } }); check(row.sizes === 'S, M' && row.sizesOut === 'M', `kept: ${JSON.stringify(row)}`)
    check((await dm.websiteOffer.findFirstOrThrow({ where: { productId: trousersId, websiteId: 'style' } })).live, 'the website still shows the trousers: nothing needs a new yes')
    await cu.goto(`${S}/p/linen-trousers`); await cu.waitForTimeout(2500); const m = cu.getByRole('button', { name: 'M, sold out' }).first(); await m.waitFor(); await m.click({ force: true }); await cu.waitForTimeout(300)
    check((await m.getAttribute('aria-pressed')) === null && (await m.getAttribute('aria-disabled')) === 'true', 'a tap on the finished size chooses nothing')
    const sm = cu.getByRole('button', { name: 'S', exact: true }).first(); await sm.click(); check((await sm.getAttribute('aria-pressed')) === 'true', 'the other size can be chosen'); await shot(cu, 'customer-sees-size-finished')
    await cu.goto(`${S}/search?size=m`); await cu.getByTestId('search-results').waitFor(); const found = await cu.getByTestId('search-results').innerText(); check((await cu.getByTestId('search-card').count()) === 1 && /Navy shirt/.test(found), `looking for size M now finds only the shirt: ${found.replace(/\s+/g, ' ').slice(0, 80)}`)
    check((await stock()) === before && (await dm.stockMovement.count()) === moves, 'no stock changed')
  })
  await step('G', 'The owner says what trousers must have; a product without it is refused with the reason, and goes on once it has it', async () => {
    await o.goto(`${MO}/website/categories`); const rowOf = o.locator('[data-testid=category-row][data-slug=trousers]'); await rowOf.waitFor(); await rowOf.getByTestId('category-edit').click()
    const must = o.getByTestId('category-must-have'); await must.waitFor(); await must.getByLabel('Sizes').check(); await must.getByLabel('At least two photos').check(); await shot(o, 'owner-sets-what-a-category-must-have', 'category-must-have')
    await o.getByTestId('category-save').click(); await rowOf.getByTestId('category-must-list').waitFor(); check(/sizes, at least two photos/.test(await rowOf.getByTestId('category-must-list').innerText()), 'the list of categories shows the checks')
    const count = await dm.product.count()
    await add(['style'], 'Wide trousers', '34', 'Trousers', [await picture('#555577', dress)], { refused: /Trousers must have sizes and at least two photos before a website shows them/ })
    check((await dm.product.count()) === count, 'nothing half-made was kept'); check((await dm.websiteOffer.findFirstOrThrow({ where: { productId: trousersId, websiteId: 'style' } })).live, 'the trousers already on the website stay')
    const made = await add(['style'], 'Wide trousers', '34', 'Trousers', [await picture('#555577', dress), await picture('#777755', dress, 'back.jpg')], { sizes: 'M, L' })
    check((await dm.websiteOffer.findFirstOrThrow({ where: { productId: made.id, websiteId: 'style' } })).live, 'with sizes and two photos it goes on the website')
    await cu.goto(`${S}/search?q=wide`); await cu.getByTestId('search-results').waitFor(); check((await cu.getByTestId('search-card').count()) === 1, 'a customer finds it')
    check((await dk.category.count({ where: { NOT: { mustHave: { isEmpty: true } } } })) === 0, 'the other business has no such check')
  })
  await step('G', 'The owner counts each size and colour; the product is the sum; a customer sees what is finished in the colour they chose, and never a number', async () => {
    const made = await add(['style'], 'Striped shirt', '26', 'Tops', [await picture('#335c7a', dress)], { sizes: 'S, M', colours: 'Blue, White' }); shirtId = made.id; shirtSlug = made.slug!
    await o.goto(`${MO}/website/products/${made.id}`); await o.getByTestId('add-form').waitFor(); if (!(await o.locator('#add-sizes').isVisible())) await o.getByTestId('add-more-toggle').click()
    await o.getByTestId('add-count-each').check(); const boxes = o.getByTestId('add-count'); check((await boxes.count()) === 4, 'four boxes: two sizes in two colours')
    for (const [label, n] of [['S · Blue', '2'], ['S · White', '0'], ['M · Blue', '0'], ['M · White', '0']]) await o.locator(`[data-testid=add-count][data-variant="${label}"]`).fill(n)
    check(/^2 in all/.test(await o.getByTestId('add-count-total').innerText()) && (await o.locator('#add-quantity').inputValue()) === '2' && (await o.locator('#add-quantity').isDisabled()), 'the number of the product is the sum, and is no longer typed'); await shot(o, 'owner-counts-each-size-and-colour', 'add-counts')
    await o.getByTestId('add-save').click(); await o.getByTestId('add-done').waitFor()
    const kept = await dm.product.findUniqueOrThrow({ where: { id: made.id }, select: { currentQuantity: true, variants: { select: { quantity: true } } } }); check(kept.currentQuantity === 2 && kept.variants.length === 4, `kept: ${JSON.stringify(kept)}`)
    await cu.goto(`${S}/p/${made.slug}`); await cu.waitForTimeout(2500); const mOut = cu.getByRole('button', { name: 'M, sold out' }).first(); await mOut.waitFor(); check((await cu.getByRole('button', { name: 'White, sold out' }).count()) > 0, 'M and White are finished everywhere')
    check(!/\b2 left\b|in stock: 2/i.test(await cu.locator('body').innerText()) && !/"quantity"|"variants"/.test(await cu.content()), 'the page tells no count'); await shot(cu, 'customer-sees-what-is-finished-by-count')
    // More arrive: three M in Blue and one S in White. Only M in White is still finished, and that shows once White is chosen.
    await o.goto(`${MO}/website/products/${made.id}`); await o.getByTestId('add-form').waitFor(); if (!(await o.locator('#add-sizes').isVisible())) await o.getByTestId('add-more-toggle').click()
    await o.locator('[data-testid=add-count][data-variant="M · Blue"]').fill('3'); await o.locator('[data-testid=add-count][data-variant="S · White"]').fill('1'); await o.getByTestId('add-save').click(); await o.getByTestId('add-done').waitFor()
    check((await dm.product.findUniqueOrThrow({ where: { id: made.id } })).currentQuantity === 6, 'the stock is now 6'); check((await dm.stockMovement.count({ where: { productId: made.id, movementType: 'ADJUSTMENT' } })) >= 2, 'each change of the counts is in the stock history')
    await cu.goto(`${S}/p/${made.slug}`); await cu.waitForTimeout(2500); check(!(await cu.getByRole('button', { name: 'M, sold out' }).count()), 'M can be chosen again')
    const mChip = cu.getByRole('button', { name: 'M', exact: true }).first(); await mChip.click(); await cu.waitForTimeout(300); check((await mChip.getAttribute('aria-pressed')) === 'true' && (await cu.getByRole('button', { name: 'White, sold out' }).count()) > 0, 'with M chosen, White is finished')
    await mChip.click(); await cu.waitForTimeout(300); await cu.getByRole('button', { name: 'White', exact: true }).first().click(); await cu.waitForTimeout(300); check((await cu.getByRole('button', { name: 'M, sold out' }).count()) > 0, 'with White chosen, M is finished'); await shot(cu, 'customer-chose-white-m-is-finished')
    check((await dk.productVariant.count()) === 0, 'the other business has no counts')
  })
  await step('G', 'One size costs more: the owner types the difference, the customer\'s price follows the choice, and the list and its total use it', async () => {
    await o.goto(`${MO}/website/products/${shirtId}`); await o.getByTestId('add-form').waitFor(); if (!(await o.locator('#add-sizes').isVisible())) await o.getByTestId('add-more-toggle').click()
    await o.getByTestId('add-price-each').check(); check(/The product costs \$26/.test(await o.getByTestId('add-price-each-hint').innerText()), 'the owner is told what the difference is added to')
    await o.locator('[data-testid=add-diff][data-variant="M · Blue"]').fill('abc'); await o.getByTestId('add-save').click(); await o.getByText(/Say how much more or less M · Blue costs/).first().waitFor()
    await o.locator('[data-testid=add-diff][data-variant="M · Blue"]').fill('4'); await shot(o, 'owner-says-one-size-costs-more', 'add-counts')
    await o.getByTestId('add-preview').click(); await o.getByTestId('preview-price').waitFor(); check((await o.getByTestId('preview-price').innerText()).trim() === 'From $26', `the owner's preview says where the price begins: ${await o.getByTestId('preview-price').innerText()}`); check(/M in White/.test(await o.getByTestId('preview-pairs-out').innerText()), 'the preview names what is finished'); await shot(o, 'owner-preview-shows-from-and-finished'); await o.getByTestId('preview').getByRole('button', { name: 'Close' }).click(); await o.waitForTimeout(300)
    await o.getByTestId('add-save').click(); await o.getByTestId('add-done').waitFor()
    const offer = await dm.websiteOffer.findFirstOrThrow({ where: { productId: shirtId, websiteId: 'style' } }), last = await dm.websiteOfferEvent.findFirstOrThrow({ where: { productId: shirtId, websiteId: 'style' }, orderBy: { id: 'desc' } })
    check(offer.live && last.kind === 'APPROVED' && JSON.stringify((last.shown as { facts?: { pricesBySize?: unknown } }).facts?.pricesBySize) === '[["M","Blue",4]]', `the owner's change stays on show and is in the record: ${last.kind} ${JSON.stringify((last.shown as { facts?: object }).facts).slice(0, 200)}`)
    check((await dm.product.findUniqueOrThrow({ where: { id: shirtId } })).currentQuantity === 6, 'the stock is as it was')
    const { p: buyer, c } = await screen('customer'); await buyer.goto(`${S}/p/${shirtSlug}`); await buyer.waitForTimeout(2500)
    check(/^From \$26$/.test((await buyer.getByTestId('price-from').first().innerText()).trim()), `before choosing, the price says where it begins: ${await buyer.getByTestId('price-from').first().innerText()}`); await shot(buyer, 'customer-price-before-choosing')
    await buyer.getByRole('button', { name: 'Blue', exact: true }).first().click(); await buyer.getByRole('button', { name: 'M', exact: true }).first().click(); await buyer.waitForTimeout(300)
    check((await buyer.getByTestId('price-chosen').first().innerText()).trim() === '$30', `M in Blue costs $30: ${await buyer.getByTestId('price-chosen').first().innerText()}`); await shot(buyer, 'customer-price-follows-the-choice')
    // ZP-982: sharing from the fashion design hands over this website's own link to this product, and the link opens it.
    await buyer.getByRole('button', { name: /^Share the Striped shirt/ }).first().click(); await buyer.waitForTimeout(400); const sharedF = await buyer.evaluate(() => (window as unknown as { shared: { url: string; title?: string; text?: string }[] }).shared)
    check(sharedF.length === 1 && sharedF[0].url.includes(M.style) && sharedF[0].url.includes(`/p/${shirtSlug}`) && !sharedF[0].url.includes(M.tech) && /Striped shirt/.test(`${sharedF[0].title} ${sharedF[0].text}`), `what the fashion website shares: ${JSON.stringify(sharedF)}`)
    if (sharedF[0]) { const { p: friend, c: fc } = await screen('customer'); const r = await friend.goto(sharedF[0].url); await friend.waitForTimeout(2000); check(r?.status() === 200 && /Striped shirt/.test(await friend.locator('body').innerText()), `the shared link opens the shirt for someone else (${r?.status()})`); await shot(friend, 'shared-link-opens-the-product'); await fc.close() }
    await buyer.getByRole('button', { name: 'S', exact: true }).first().click(); await buyer.waitForTimeout(300); check((await buyer.getByTestId('price-chosen').first().innerText()).trim() === '$26', 'S in Blue costs $26')
    await buyer.getByRole('button', { name: 'M', exact: true }).first().click(); await buyer.getByRole('button', { name: /^Add (.* )?to (your )?list$/ }).first().click(); await buyer.waitForTimeout(600)
    await buyer.goto(`${S}/search?q=striped`); await buyer.getByTestId('search-results').waitFor(); const cardText = await buyer.getByTestId('search-card').first().innerText(); check(/From \$26/.test(cardText), `the card says where the price begins: ${cardText.replace(/\s+/g, ' ').slice(0, 80)}`)
    await buyer.goto(`${S}/search?q=striped&min=29`); await buyer.getByTestId('search-results').waitFor(); check(await buyer.getByTestId('search-card').count() === 1, 'asked for $29 or more, the shirt is still found, because M in Blue costs $30'); await shot(buyer, 'card-says-from-and-the-price-filter-finds-it')
    await buyer.goto(`${S}/list`); await buyer.getByTestId('list-send').waitFor(); const text = await buyer.locator('main').innerText(); check(/\$30/.test(text) && !/\$26/.test(text), `the list shows $30 for it: ${text.replace(/\s+/g, ' ').slice(0, 160)}`)
    const href = await buyer.getByTestId('list-send').getAttribute('href') ?? ''; check(/Size%3A%20M/.test(href) && /%2430/.test(href), `the message names the size and its price: ${decodeURIComponent(href).slice(0, 200)}`); await shot(buyer, 'list-uses-the-price-of-the-size'); await c.close()
  })
  await step('G', 'A $20 product whose sizes cost $25 and $30 says "From $25" everywhere; when Small is gone the list asks to choose again and never quotes a wrong price', async () => {
    const made = await add(['style', 'tech'], 'Plain tee', '20', 'Tops', [await picture('#7a5c33', dress)], { sizes: 'S, M', quantity: '6' }), slug = made.slug!
    const openForm = async () => { await o.goto(`${MO}/website/products/${made.id}`); await o.getByTestId('add-form').waitFor(); if (!(await o.locator('#add-sizes').isVisible())) await o.getByTestId('add-more-toggle').click() }
    await openForm(); await o.getByTestId('add-price-each').check(); await o.locator('[data-testid=add-diff][data-variant="S"]').fill('5'); await o.locator('[data-testid=add-diff][data-variant="M"]').fill('10')
    await o.getByTestId('add-preview').click(); await o.getByTestId('preview-price').waitFor(); check((await o.getByTestId('preview-price').innerText()).trim() === 'From $25', `the owner's preview: ${await o.getByTestId('preview-price').innerText()}`); await shot(o, 'owner-preview-from-25'); await o.getByTestId('preview').getByRole('button', { name: 'Close' }).click(); await o.waitForTimeout(300)
    await o.getByTestId('add-save').click(); await o.getByTestId('add-done').waitFor()
    const { p: buyer, c } = await screen('customer')
    for (const [site, name] of [[S, 'fashion'], [T, 'technology']] as const) {
      await buyer.goto(`${site}/search?q=plain%20tee`); await buyer.getByTestId('search-results').waitFor(); const card = (await buyer.getByTestId('search-card').first().innerText()).replace(/\s+/g, ' ')
      check(/From \$25/.test(card) && !/\$20/.test(card), `the ${name} card: ${card.slice(0, 80)}`); await shot(buyer, `${name}-card-from-25`)
      await buyer.goto(`${site}/search?q=plain%20tee&max=22`); await buyer.waitForTimeout(2000); check(/\$22 or less/.test(await buyer.locator('main').innerText()) && await buyer.getByTestId('search-card').count() === 0, `asked for $22 or less on the ${name} website, it is not found: nothing of it costs that`)
      await buyer.goto(`${site}/p/${slug}`); await buyer.waitForTimeout(2500); const from = (await buyer.getByTestId('price-from').first().innerText()).trim(); check(from === 'From $25', `the ${name} product page: ${from}`)
    }
    await buyer.goto(`${S}/p/${slug}`); await buyer.waitForTimeout(2500); await buyer.getByRole('button', { name: 'S', exact: true }).first().click(); await buyer.waitForTimeout(300)
    check((await buyer.getByTestId('price-chosen').first().innerText()).trim() === '$25', 'Small costs $25'); await shot(buyer, 'product-page-small-25')
    await buyer.evaluate(() => localStorage.clear()); await buyer.reload(); await buyer.waitForTimeout(2500); await buyer.getByRole('button', { name: 'S', exact: true }).first().click(); await buyer.getByRole('button', { name: /^Add (.* )?to (your )?list$/ }).first().click(); await buyer.waitForTimeout(600)
    await buyer.goto(`${S}/list`); await buyer.getByTestId('list-send').waitFor(); await buyer.getByRole('button', { name: 'One more' }).click(); await buyer.waitForTimeout(400)
    const sendText = async () => decodeURIComponent((await buyer.getByTestId('list-send').getAttribute('href')) ?? '')
    const first = await sendText(); check(/wa\.me\/263775550141\?/.test(first) && /Size: S, Quantity: 2, \$25 each/.test(first) && /Total: \$50/.test(first) && first.includes(`${S}/p/${slug}`), `two of Small: ${first.slice(0, 260)}`)
    check((await buyer.getByTestId('list-total').innerText()).replace(/\s+/g, ' ') === 'Total $50', 'the total on the screen is $50'); await shot(buyer, 'list-two-small-total-50')
    // Search: size and price must both be true of one choice. Medium costs $30, so "Medium up to $26" and "$26 to $29" find nothing.
    const cards = async (q: string) => { await buyer.goto(`${S}/search?q=plain%20tee&${q}`); await buyer.waitForTimeout(1500); return buyer.getByTestId('search-card').count() }
    const [mTo26, between, sTo26] = [await cards('size=m&max=26'), await cards('min=26&max=29'), await cards('size=s&max=26')]
    check(mTo26 === 0 && between === 0 && sTo26 === 1, `Medium up to $26: ${mTo26}; $26 to $29: ${between}; Small up to $26: ${sTo26}`); await shot(buyer, 'search-small-up-to-26')
    // Found by Medium, the card says what Medium costs: $30, not "From $25".
    await cards('size=m'); const byM = (await buyer.getByTestId('search-card').first().innerText()).replace(/\s+/g, ' '); check(/\$30/.test(byM) && !/From|\$25/.test(byM), `the card when Medium is asked for: ${byM.slice(0, 80)}`); await shot(buyer, 'search-medium-card-30')
    await buyer.goto(`${S}/list`); await buyer.getByTestId('list-send').waitFor()
    // The owner has no Small left.
    await openForm(); await o.getByTestId('add-sizes-out').getByRole('button', { name: 'S', exact: true }).click(); await o.getByTestId('add-save').click(); await o.getByTestId('add-done').waitFor()
    await buyer.reload(); await buyer.getByTestId('list-line-gone').waitFor(); const page = (await buyer.locator('main').innerText()).replace(/\s+/g, ' ')
    check(/You chose size S\. That is not available any more/.test(page), `the list says what is gone: ${page.slice(0, 200)}`)
    check(!/\$40|\$20|\$25|\$50/.test(page) && !(await buyer.getByTestId('list-total').count()), `no price for what is gone, and no total: ${page.slice(0, 200)}`)
    check(!(await buyer.getByTestId('list-send').count()) && await buyer.getByTestId('list-must-choose').isVisible(), 'it cannot be sent until the customer chooses again'); await shot(buyer, 'list-small-is-gone-choose-again')
    // Or the customer asks without choosing: the seller is told so in words, and no price of Small is said.
    await buyer.getByTestId('list-line-ask-anyway').click(); await buyer.getByTestId('list-send').waitFor(); const open = await sendText()
    check(/Size: not chosen yet/.test(open) && !/null|Size: S|\$20|\$25|\$40|\$50/.test(open) && /wa\.me\/263775550141\?/.test(open), `asked without choosing: ${open.slice(0, 260)}`); await shot(buyer, 'list-asked-without-choosing')
    await buyer.getByLabel('Size').selectOption('M'); await buyer.getByTestId('list-send').waitFor(); const second = await sendText()
    check(/Size: M, Quantity: 2, \$30 each/.test(second) && /Total: \$60/.test(second) && !/null|Size: S/.test(second) && /wa\.me\/263775550141\?/.test(second), `after choosing Medium: ${second.slice(0, 260)}`)
    check((await buyer.getByTestId('list-total').innerText()).replace(/\s+/g, ' ') === 'Total $60' && !(await buyer.getByTestId('list-line-gone').count()), 'the total is $60 and the notice is gone'); await shot(buyer, 'list-medium-chosen-total-60')
    // With Small gone, $30 is the only price left: no "From" any more.
    await buyer.goto(`${S}/search?q=plain%20tee`); await buyer.getByTestId('search-results').waitFor(); const cardNow = (await buyer.getByTestId('search-card').first().innerText()).replace(/\s+/g, ' '); check(/\$30/.test(cardNow) && !/From|\$25|\$20/.test(cardNow), `the card now: ${cardNow.slice(0, 80)}`)
    check((await dm.product.findUniqueOrThrow({ where: { id: made.id } })).currentQuantity === 6, 'nothing was sent and the stock is as it was'); await c.close()
  })
  await step('G', 'A first visit to the fashion website shows the products and no help window; the help opens from the menu', async () => {
    const { p: fresh, c } = await screen('customer'), help = fresh.locator('dialog[open]').filter({ hasText: /How to use/ })
    await fresh.goto(`${S}/`); await fresh.waitForTimeout(3500); check(!(await help.count()) && !(await fresh.getByRole('button', { name: 'Got it' }).count()), 'nothing opens by itself on a first visit'); await shot(fresh, 'first-visit-no-help-window')
    await fresh.getByRole('button', { name: /menu/i }).first().click(); await fresh.getByRole('link', { name: /How to use/ }).first().click(); await help.waitFor(); await shot(fresh, 'help-opened-from-the-menu')
    await fresh.getByRole('button', { name: 'Got it' }).click(); await fresh.waitForTimeout(400); check(!(await help.count()), 'it closes again'); await c.close()
  })
  await step('G', 'A small phone (320 wide): the main pages fit, and everything to tap is big enough for a thumb', async () => {
    const signedIn = await o.context().storageState()
    // Buttons, boxes and menus: at least 40 high and 40 wide, on every page and all the way down. The one exception is named
    // below: three controls of the fashion feed, and nothing else.
    const small = (pg: Page, feed = false) => pg.evaluate((feed) => [...document.querySelectorAll('button, select, input:not([type=hidden]):not([type=file]), a[href]')].filter((e) => {
      const b = e.getBoundingClientRect(), st = getComputedStyle(e); if (!b.width || !b.height || st.visibility === 'hidden' || st.display === 'none' || Number(st.opacity) === 0) return false // the whole page, however far down
      if (e.closest('[aria-hidden=true], dialog:not([open]), .sr-only')) return false
      if ((e as HTMLInputElement).type === 'checkbox' || (e as HTMLInputElement).type === 'radio') { const l = e.closest('label'); const lb = l?.getBoundingClientRect(); return !lb || lb.height < 40 }
      if (e.tagName === 'A' && st.display.startsWith('inline') && !st.display.includes('flex') && !st.display.includes('block')) return false
      if (e.tagName === 'BUTTON' && st.display === 'inline' ) return false
      // Only these three controls of the fashion feed may be 36 (the design Grace Shop also uses), and only there.
      const name = e.getAttribute('aria-label') ?? '', words = (e.textContent ?? '').trim()
      const least = feed && e.tagName === 'BUTTON' && (/^Collection: /.test(name) || name === 'Next photo' || name === 'Previous photo' || /^More: /.test(name || words)) ? 36 : 40
      return b.height < least || b.width < least
    }).map((e) => `${e.tagName.toLowerCase()} "${(e.getAttribute('aria-label') || e.getAttribute('data-testid') || e.textContent || '').trim().slice(0, 24)}" ${Math.round(e.getBoundingClientRect().width)}x${Math.round(e.getBoundingClientRect().height)}`).slice(0, 20), feed)
    const see = async (pg: Page, url: string, label: string, wait?: string) => {
      const r = await pg.goto(url); check((r?.status() ?? 0) < 400, `${label} answers ${r?.status()}`); if (wait) await pg.getByTestId(wait).first().waitFor(); await pg.waitForTimeout(1200)
      const tiny = await small(pg, label === 'fashion-home' || label === 'fashion-product'); check(!tiny.length, `${label} at 320 wide: too small to tap: ${tiny.join(' | ')}`); await shot(pg, `small-phone-${label}`)
    }
    const { p, c } = await screen('customer', 320, 568)
    await see(p, `${S}/`, 'fashion-home'); await see(p, `${S}/p/${shirtSlug}`, 'fashion-product'); await see(p, `${S}/search?q=shirt`, 'fashion-search', 'search-results'); await see(p, `${S}/list`, 'fashion-list')
    await see(p, `${T}/`, 'technology-home'); await see(p, `${T}/search?q=phone`, 'technology-search', 'search-results'); const phone = await p.getByTestId('search-card').first().getAttribute('href'); await see(p, `${T}${phone}`, 'technology-product'); await c.close()
    const oc = await browser.newContext({ viewport: { width: 320, height: 568 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, ignoreHTTPSErrors: true, storageState: signedIn }), op = await oc.newPage(); op.on('pageerror', (e) => check(false, `owner at 320 wide: the page broke: ${e.message}`)); op.setDefaultTimeout(20_000); open.push(op)
    for (const [path, label, wait] of [['/', 'owner-home', ''], ['/website/add', 'owner-add-product', 'add-form'], [`/website/products/${shirtId}`, 'owner-change-product', 'add-form'], ['/website/sites', 'owner-websites', ''], ['/website/sites/style', 'owner-one-website', ''], ['/website/categories', 'owner-categories', ''], ['/capture', 'owner-studio', '']] as const) await see(op, `${MO}${path}`, label, wait || undefined)
    await oc.close()
  })
  await step('G', 'Typing kept by the form never puts a withdrawn product back or approves an unseen price or photo: after a reload and after a refused save the websites show as they are, the owner confirms they looked, and ticking again on purpose works', async () => {
    const offer = { websiteId_productId: { websiteId: 'style', productId: shirtId } }, was = await dm.websiteOffer.findUniqueOrThrow({ where: offer }), wasText = (await dm.product.findUniqueOrThrow({ where: { id: shirtId } })).publicDescription
    const otherPhoto = (await dm.productImage.findFirstOrThrow({ where: { productId: { not: shirtId } } })).imageKey
    const state = async () => { const [a, p, yes, others] = await Promise.all([dm.websiteOffer.findUniqueOrThrow({ where: offer }), dm.product.findUniqueOrThrow({ where: { id: shirtId } }), dm.websiteOfferEvent.count({ where: { productId: shirtId, kind: 'APPROVED' } }), dm.websiteOffer.findMany({ where: { productId: shirtId, websiteId: { not: 'style' } }, orderBy: { websiteId: 'asc' } })]); return { live: a.live, waiting: a.needsApproval, price: Number(a.priceUsd), photos: a.imageKeys.join(), text: p.publicDescription, stock: p.currentQuantity, approvals: yes, others: JSON.stringify(others.map((x) => [x.websiteId, x.live, x.needsApproval, Number(x.priceUsd), x.title, x.imageKeys.join()])) } }
    const same = (a: object, b: object) => JSON.stringify(a) === JSON.stringify(b)
    const more = async () => { await o.getByTestId('add-form').waitFor(); if (!(await o.locator('#add-description').isVisible())) await o.getByTestId('add-more-toggle').click() }
    const openAndType = async (text: string) => { await o.evaluate(() => sessionStorage.clear()); await o.goto(`${MO}/website/products/${shirtId}`); await more(); await o.locator('#add-description').fill(text); await o.waitForTimeout(300) }
    const typed = () => o.locator('#add-description').inputValue(), ticked = () => o.getByTestId('add-site-style').isChecked(), notice = () => o.getByTestId('add-sites-moved').count()
    const words = async () => (await o.locator('main').innerText()).replace(/\s+/g, ' ')
    const saveNow = async () => { await o.getByTestId('add-save').click(); await o.getByTestId('add-done').waitFor() }

    // 1. Reload after a withdrawal. The owner types with the fashion website ticked; another session takes the shirt off it; the tab is reloaded.
    await openAndType('Typed before it was taken off.'); check(await ticked(), 'the fashion website is ticked when the form opens')
    await dm.websiteOffer.update({ where: offer, data: { live: false } }); const off = await state()
    await o.reload(); await more()
    check(await typed() === 'Typed before it was taken off.', 'after the reload what was typed is still there')
    check(!(await ticked()), 'after the reload the old tick does NOT come back: the website shows as it is now, not ticked')
    check((await notice()) === 1 && /something changed for this product on Moyo Style/.test(await words()), 'the owner is told which website changed')
    check(await o.getByTestId('add-save').isDisabled(), 'saving waits until the owner says they looked'); await shot(o, 'draft-after-reload-withdrawn-not-ticked')
    if (await notice()) await o.getByTestId('add-sites-looked').check()
    await saveNow(); const a1 = await state()
    check(same(a1, { ...off, text: 'Typed before it was taken off.' }), `saved: the description is kept and nothing else moved (still off, no approval, same stock, other websites as before): ${JSON.stringify(a1)}`)

    // 2. Ticking it again on purpose puts it back, as the owner now chose.
    await openAndType('Back on show on purpose.'); check(!(await ticked()), 'opened again, it is not ticked'); await o.getByTestId('add-site-style').check(); await saveNow(); const a2 = await state()
    check(a2.live && !a2.waiting && a2.approvals === a1.approvals + 1 && a2.stock === a1.stock && a2.others === a1.others, `ticked on purpose: on show again, with one new approval: ${JSON.stringify(a2)}`)

    // 3. A refused save, then a waiting price. A helper's $65 waits on the fashion website while the owner's form is open.
    await openAndType('Typed while a price was waiting.')
    await dm.websiteOffer.update({ where: offer, data: { priceUsd: 65, live: false, needsApproval: true } }); const waiting = await state()
    await o.getByTestId('add-save').click(); await o.getByTestId('add-open-again').waitFor()
    check(/changed while you were here\. Nothing was saved/.test(await words()) && await o.getByTestId('add-save').isDisabled(), 'the save is refused and the old form cannot be saved again')
    check(same(await state(), waiting), 'nothing was written: no approval, not on show, same description and stock'); await shot(o, 'draft-save-refused-price-waiting')
    await o.getByTestId('add-open-again').click(); await more(); const seen = await words()
    check(await typed() === 'Typed while a price was waiting.', 'opened again, what was typed is still there')
    check((await notice()) === 1 && /its own price, \$65/.test(seen) && (await o.getByTestId('add-site-waiting').count()) === 1, `the form shows the $65 and says it waits for the owner: ${seen.slice(Math.max(0, seen.indexOf('its own')), seen.indexOf('its own') + 50)}`)
    check(await o.getByTestId('add-save').isDisabled() && same(await state(), waiting), 'still nothing approved, and saving waits until the owner says they looked'); await shot(o, 'draft-opened-again-sees-65-waiting')
    await o.getByTestId('add-sites-looked').check(); await saveNow(); const a3 = await state()
    check(a3.live && !a3.waiting && a3.price === 65 && a3.text === 'Typed while a price was waiting.' && a3.approvals === waiting.approvals + 1 && a3.stock === waiting.stock && a3.others === waiting.others, `having seen it, the owner's save is the yes for $65: ${JSON.stringify(a3)}`)

    // 4. Reload after a photo change that waits. Not saved: nothing is approved by looking.
    await openAndType('Typed while a photo was waiting.')
    await dm.websiteOffer.update({ where: offer, data: { imageKeys: [otherPhoto], live: false, needsApproval: true } }); const photoWaits = await state()
    await o.reload(); await more(); const seen2 = await words()
    check(await typed() === 'Typed while a photo was waiting.' && (await notice()) === 1 && /its own (price, \$65 and its own )?photos|own photos/.test(seen2), `after the reload the typing is kept and the form says the website has its own photos: ${seen2.slice(Math.max(0, seen2.indexOf('It has')), seen2.indexOf('It has') + 70)}`)
    check(await o.getByTestId('add-save').isDisabled() && same(await state(), photoWaits), 'nothing is approved or written by reloading'); await shot(o, 'draft-after-reload-photo-waiting')
    // The changed photo itself is in the form, beside the website it is for: the owner sees it before any yes.
    const shownPhoto = o.getByTestId('add-site-photos-style').locator('img'), src = (await shownPhoto.first().getAttribute('src').catch(() => null)) ?? ''
    check((await shownPhoto.count()) === 1 && src.includes(path.basename(otherPhoto).replace(/\.[a-z]+$/, '')), `the form shows the photo that waits: ${src.slice(0, 120)}`)
    check(await shownPhoto.first().evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0).catch(() => false), 'and the picture really loads'); await shot(o, 'draft-changed-photo-is-shown', 'add-site-photos-style')
    check(same(await state(), photoWaits), 'looking at it approves nothing: not on show, no approval, same stock and other websites')
    // Only now, having seen it and said so, the owner's save is the yes for that photo.
    await o.getByTestId('add-sites-looked').check(); await saveNow(); const a4 = await state()
    check(a4.live && !a4.waiting && a4.photos === otherPhoto && a4.approvals === photoWaits.approvals + 1 && a4.stock === photoWaits.stock && a4.others === photoWaits.others && a4.text === 'Typed while a photo was waiting.', `after the explicit yes it is on show with the photo the owner saw: ${JSON.stringify(a4)}`)

    // 5. Review of 1 Jan 04:34: the tab is reloaded TWICE. After the first reload the owner does not say they looked, types
    // some more, and reloads again. The question must still be there, whatever changed: a waiting price, a waiting photo,
    // a refused save before it, or a taking-off. Nothing is approved until the box is ticked; then exactly one approval.
    const twice = async (name: string, change: () => Promise<unknown>, viaRefusal: boolean) => {
      await openAndType(`${name}: first words.`); await change(); const before = await state()
      if (viaRefusal) { await o.getByTestId('add-save').click(); await o.getByTestId('add-open-again').waitFor(); check(same(await state(), before), `${name}: the refused save wrote nothing`); await o.getByTestId('add-open-again').click() } else await o.reload()
      await more(); check((await notice()) === 1 && await o.getByTestId('add-save').isDisabled(), `${name}: first reload, the owner is asked to look and cannot save yet`)
      for (const n of [2, 3]) {
        await o.locator('#add-description').fill(`${name}: words after reload ${n - 1}.`); await o.waitForTimeout(300); await o.reload(); await more()
        check(await typed() === `${name}: words after reload ${n - 1}.`, `${name}: reload ${n}, the newest typing is kept`)
        check((await notice()) === 1, `${name}: reload ${n}, the owner is STILL asked to look (they never said they did)`)
        check(await o.getByTestId('add-save').isDisabled(), `${name}: reload ${n}, saving is still not possible`)
        await o.getByTestId('add-save').click({ force: true, timeout: 2000 }).catch(() => null); await o.waitForTimeout(400)
        check(same(await state(), before), `${name}: reload ${n}, nothing approved or written: ${JSON.stringify(await state())}`)
      }
      await shot(o, `twice-${name.replace(/\s+/g, '-')}-still-asked`)
      // Second lock: were the button ever enabled by a fault in the page, the server itself refuses, because the form
      // only sends what the owner has said they saw.
      await o.getByTestId('add-save').evaluate((b: HTMLButtonElement) => { b.disabled = false; b.click() }); const refusedByServer = await o.getByTestId('add-open-again').waitFor({ timeout: 8000 }).then(() => true, () => false)
      check(refusedByServer && same(await state(), before), `${name}: with the button forced open, the server refuses and nothing is approved or written`)
      await o.reload(); await more(); check(await typed() === `${name}: words after reload 2.` && (await notice()) === 1, `${name}: after that refusal the typing is kept and the owner is still asked`)
      if (await notice()) await o.getByTestId('add-sites-looked').check()
      await saveNow(); return { before, after: await state() }
    }
    // The shirt is also on the second website of this business, with its own price and photo: that offer must never move.
    await dm.websiteOffer.create({ data: { websiteId: 'tech', productId: shirtId, title: 'Shirt on the second website', priceUsd: 33, imageKeys: [otherPhoto], live: true } })
    check(/"tech",true,false,33,"Shirt on the second website"/.test((await state()).others), `the shirt is on the second website too, at its own $33: ${(await state()).others}`)
    const price = await twice('waiting price', () => dm.websiteOffer.update({ where: offer, data: { priceUsd: 70, live: false, needsApproval: true } }), false)
    check(price.after.live && !price.after.waiting && price.after.price === 70 && price.after.approvals === price.before.approvals + 1 && price.after.stock === price.before.stock && price.after.others === price.before.others, `waiting price: after the explicit yes, exactly one approval, $70 on show, stock and the other website unchanged: ${JSON.stringify(price.after)}`)
    const photo = await twice('waiting photo', () => dm.websiteOffer.update({ where: offer, data: { imageKeys: was.imageKeys, live: false, needsApproval: true } }), false)
    check(photo.after.live && !photo.after.waiting && photo.after.photos === was.imageKeys.join() && photo.after.approvals === photo.before.approvals + 1 && photo.after.stock === photo.before.stock && photo.after.others === photo.before.others, `waiting photo: after the explicit yes, exactly one approval: ${JSON.stringify(photo.after)}`)
    const refused = await twice('refused save', () => dm.websiteOffer.update({ where: offer, data: { priceUsd: 75, live: false, needsApproval: true } }), true)
    check(refused.after.live && refused.after.price === 75 && refused.after.approvals === refused.before.approvals + 1 && refused.after.stock === refused.before.stock && refused.after.others === refused.before.others, `refused save then two reloads: after the explicit yes, exactly one approval: ${JSON.stringify(refused.after)}`)
    const taken = await twice('taken off', () => dm.websiteOffer.update({ where: offer, data: { live: false } }), false)
    check(!taken.after.live && taken.after.approvals === taken.before.approvals && taken.after.stock === taken.before.stock && taken.after.others === taken.before.others, `taken off: it stays off, no approval: ${JSON.stringify(taken.after)}`)

    // 6. Review of 1 Jan 06:52: the owner ticks "I have looked", types, then takes the tick back and reloads at once.
    // Taking it back must count straight away: after the reload the question is there again and nothing can be saved.
    const tookBack = async (name: string, change: () => Promise<unknown>) => {
      await openAndType(`${name}: first words.`); await change(); const before = await state()
      await o.reload(); await more(); check((await notice()) === 1, `${name}: after the reload the owner is asked to look`)
      await o.getByTestId('add-sites-looked').check(); await o.locator('#add-description').fill(`${name}: typed after ticking.`); await o.waitForTimeout(300)
      await o.getByTestId('add-sites-looked').uncheck(); check(await o.getByTestId('add-save').isDisabled(), `${name}: tick taken back, saving is not possible`)
      for (const n of [1, 2]) {
        await o.reload(); await more()
        check(await typed() === `${name}: typed after ticking.`, `${name}: reload ${n} after taking the tick back, the typing is kept`)
        check((await notice()) === 1 && !(await o.getByTestId('add-sites-looked').isChecked().catch(() => true)), `${name}: reload ${n}, the owner is asked again and the box is empty`)
        check(await o.getByTestId('add-save').isDisabled(), `${name}: reload ${n}, saving is not possible`)
        await o.getByTestId('add-save').evaluate((b: HTMLButtonElement) => { b.disabled = false; b.click() }); const refusedByServer = await o.getByTestId('add-open-again').waitFor({ timeout: 8000 }).then(() => true, () => false)
        check(refusedByServer && same(await state(), before), `${name}: reload ${n}, a forced press is refused by the server and nothing is approved or written: ${JSON.stringify(await state())}`)
      }
      await shot(o, `took-back-${name.replace(/\s+/g, '-')}-asked-again`)
      await o.reload(); await more(); if (await notice()) await o.getByTestId('add-sites-looked').check()
      await saveNow(); return { before, after: await state() }
    }
    const tb1 = await tookBack('tick taken back, price', () => dm.websiteOffer.update({ where: offer, data: { priceUsd: 80, live: false, needsApproval: true } }))
    check(tb1.after.live && !tb1.after.waiting && tb1.after.price === 80 && tb1.after.approvals === tb1.before.approvals + 1 && tb1.after.stock === tb1.before.stock && tb1.after.others === tb1.before.others, `tick taken back, price: ticked again on purpose, exactly one approval; stock and the second website (price, title, photos) unchanged: ${JSON.stringify(tb1.after)}`)
    const tb2 = await tookBack('tick taken back, photo', () => dm.websiteOffer.update({ where: offer, data: { imageKeys: [otherPhoto], live: false, needsApproval: true } }))
    check(tb2.after.live && !tb2.after.waiting && tb2.after.photos === otherPhoto && tb2.after.approvals === tb2.before.approvals + 1 && tb2.after.stock === tb2.before.stock && tb2.after.others === tb2.before.others, `tick taken back, photo: ticked again on purpose, exactly one approval; stock and the second website unchanged: ${JSON.stringify(tb2.after)}`)
    check(/"tech",true,false,33,"Shirt on the second website"/.test((await state()).others), `after all four cases the second website still has its own offer, untouched: ${(await state()).others}`)
    await dm.websiteOffer.delete({ where: { websiteId_productId: { websiteId: 'tech', productId: shirtId } } })
    // Put back as it was, so the next steps find the shop as before.
    // (As an approver, in one transaction: a change of the description by anybody else would itself take the shirt off its website.)
    await dm.$transaction(async (tx) => { await tx.$executeRaw`SELECT set_config('vyra.approver', 'owner', true)`; await tx.product.update({ where: { id: shirtId }, data: { publicDescription: wasText } }); await tx.websiteOffer.update({ where: offer, data: { title: was.title, priceUsd: was.priceUsd, imageKeys: was.imageKeys, live: was.live, needsApproval: was.needsApproval } }) })
    const end = await state(); check(end.live && !end.waiting, `the shirt is on show again as before: ${JSON.stringify(end)}`); await o.evaluate(() => sessionStorage.clear())
  })
  // ZP-1672 / ZP-1673: the points of the two demonstration lists that no step walked yet. Made-up data; nothing is sent.
  await step('G', 'Fashion website, the awkward cases: a link to a product that is off, a photo that is missing, and choosing a size with the keyboard alone', async () => {
    const { p, c } = await screen('customer', 1366, 800)
    // A link somebody kept to a product that is no longer shown, and one to nothing at all.
    for (const [slug, what] of [[bagSlug, 'a product taken off this website'], ['no-such-product-at-all', 'an address that never was']] as const) {
      const r = await p.goto(`${S}/p/${slug}`); const said = (await p.locator('body').innerText()).replace(/\s+/g, ' ')
      check(r?.status() === 404 && !/Canvas laptop bag|\$\d/.test(said), `${what}: answers 404 and shows no name or price: ${r?.status()}`)
      check(!/Error|undefined|stack|Internal/i.test(said) && (await p.locator('a[href]:visible').count()) > 0, `${what}: plain words and a way on: ${said.slice(0, 120)}`)
    }
    await shot(p, 'fashion-link-to-product-that-is-off')
    // A photo whose file is gone: the page still opens, says what it is, and shows a plain tile, never a broken picture.
    const key = (await dm.productImage.findFirstOrThrow({ where: { productId: shirtId }, orderBy: { sortOrder: 'asc' } })).imageKey, base = path.basename(key).replace(/\.[a-z]+$/, '')
    const files = (await readdir(photosM, { recursive: true })).filter((f) => String(f).includes(base)).map((f) => path.join(photosM, String(f)))
    check(files.length > 0, `the shirt's photo is ${files.length} file(s) on the disk`)
    for (const f of files) await rename(f, `${f}.away`)
    try {
      const r = await p.goto(`${S}/p/${shirtSlug}?nocache=${Date.now()}`); await p.waitForTimeout(2500)
      const pics = await p.evaluate(() => [...document.querySelectorAll('img')].filter((i) => { const b = i.getBoundingClientRect(); return b.width > 40 && b.height > 40 && getComputedStyle(i).visibility !== 'hidden' && getComputedStyle(i).display !== 'none' && Number(getComputedStyle(i).opacity) > 0 && i.complete && i.naturalWidth === 0 }).length)
      const said = (await p.locator('body').innerText()).replace(/\s+/g, ' ')
      check(r?.status() === 200 && /Striped shirt/.test(said) && /\$26/.test(said), `with its photo missing the page still opens with name and price: ${r?.status()}`)
      check(pics === 0, `no broken picture is shown: ${pics}`); check((await p.locator('a[href*="wa.me"]').count()) > 0, 'the customer can still ask about it'); await shot(p, 'fashion-product-photo-missing')
    } finally { for (const f of files) await rename(`${f}.away`, f) }
    // Keyboard only: reach a size, choose it, and reach the WhatsApp button.
    await p.goto(`${S}/p/${shirtSlug}`); await p.waitForTimeout(2500); const got = p.getByRole('button', { name: 'Got it' }); if (await got.count()) await got.click()
    const focus = () => p.evaluate(() => { const e = document.activeElement as HTMLElement | null; const s = e && getComputedStyle(e); return e ? { tag: e.tagName, text: (e.getAttribute('aria-label') || e.textContent || '').trim().slice(0, 40), href: (e as HTMLAnchorElement).href || '', pressed: e.getAttribute('aria-pressed') ?? e.getAttribute('aria-checked'), ring: !!s && (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0 || s.boxShadow !== 'none') } : null })
    let size = null as Awaited<ReturnType<typeof focus>>, ask = null as Awaited<ReturnType<typeof focus>>, tabs = 0
    for (; tabs < 80 && !size; tabs++) { await p.keyboard.press('Tab'); const f = await focus(); if (f?.tag === 'BUTTON' && f.text === 'M') size = f }
    check(!!size, `Tab reaches the size M button (after ${tabs} presses)`); check(!!size?.ring, 'where the keyboard is can be seen on it')
    await p.keyboard.press('Enter'); await p.waitForTimeout(300); const chosen = await focus(); check(chosen?.pressed === 'true', `Enter chooses it: ${JSON.stringify(chosen)}`)
    for (let i = 0; i < 80 && !ask; i++) { await p.keyboard.press('Tab'); const f = await focus(); if (f?.tag === 'A' && f.href.includes('wa.me')) ask = f }
    check(!!ask && decodeURIComponent(ask.href).includes('Size: M'), `Tab reaches the WhatsApp button, and its message has the size: ${decodeURIComponent(ask?.href ?? '').slice(0, 200)}`); await shot(p, 'fashion-keyboard-size-chosen')
    await c.close()
  })
  await step('G', 'Electronics website, the awkward cases: nothing matches and one tap shows everything again; brand with price, condition, warranty and what is in the box; a phone taken off leaves the list by itself', async () => {
    const { p, c } = await person()
    const cardsOf = async (q: string) => { await p.goto(`${T}/search?${q}`); await p.waitForTimeout(1500); return (await p.getByTestId('search-card').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ')) }
    // Nothing matches: said plainly, and one tap brings everything back.
    const none = await cardsOf('q=zzqqxx&storage=256'); const said = (await p.locator('main').innerText()).replace(/\s+/g, ' ')
    check(none.length === 0 && /Nothing matches/.test(said) && (await p.getByTestId('search-reset').count()) === 1, `nothing matches, and it says so: ${said.slice(0, 120)}`); await shot(p, 'electronics-nothing-matches')
    await p.getByTestId('search-reset').click(); await p.getByTestId('search-results').waitFor(); const all = await p.getByTestId('search-card').count(); check(all >= 4 && !/storage=|q=zz/.test(p.url()), `"Show all products" shows them all again: ${all} at ${new URL(p.url()).search || '(no filters)'}`)
    // Brand with a price: only that brand, only up to that price, and always in dollars.
    const kite = await cardsOf('brand=kite&max=150'); check(kite.length === 2 && kite.every((t) => /Kite 7/.test(t) && /\$1[24]0\b/.test(t)), `Kite up to $150: ${kite.join(' | ').slice(0, 200)}`)
    check((await cardsOf('brand=kite&min=160')).length === 1 && (await cardsOf('brand=kite&min=200')).length === 0, 'Kite from $160 is one phone; from $200 none')
    // The owner writes down condition, warranty and what is in the box for the 12 GB phone. Only what they typed is shown.
    const phone = await dm.product.findFirstOrThrow({ where: { productName: { startsWith: 'Kite 7' }, sellingPriceUsd: 165 } })
    await o.goto(`${MO}/website/products/${phone.id}`); await o.getByTestId('add-form').waitFor(); if (!(await o.locator('#add-in-box').isVisible())) await o.getByTestId('add-more-toggle').click()
    await o.locator('#add-condition').selectOption('used'); await o.locator('#add-warranty').fill('3 months'); await o.locator('#add-in-box').fill('Charger and cable'); await o.getByTestId('add-save').click(); await o.getByTestId('add-done').waitFor()
    const used = await cardsOf('condition=used'); check(used.length === 1 && /12\s*GB/.test(used[0]) && /Used/.test(used[0]) && /Warranty: 3 months/.test(used[0]), `condition "used": ${used.join(' | ').slice(0, 160)}`)
    check((await cardsOf('warranty=1')).length === 1 && (await cardsOf('q=cable')).length === 1 && (await cardsOf('q=cable&condition=new')).length === 0, 'with a warranty: one; the word "cable" finds it by what is in the box; not as new')
    await p.getByTestId('search-card').first().waitFor({ state: 'detached' }).catch(() => null); await p.goto(`${T}/search?q=cable`); await p.getByTestId('search-card').first().click(); await p.waitForURL(/\/p\//); await p.waitForTimeout(1200); const page = (await p.locator('main').innerText()).replace(/\s+/g, ' ')
    check(/Charger and cable/.test(page) && /3 months/.test(page) && /Used/.test(page) && /\$165/.test(page), `its page says what the owner typed: ${page.slice(0, 200)}`); await shot(p, 'electronics-condition-warranty-in-the-box')
    // It is on a customer's list; then the owner takes it off website 2. The list drops it by itself and says so; the rest stays.
    await p.getByRole('button', { name: /^Add (.* )?to (your )?list$/ }).first().click(); await p.waitForTimeout(500)
    await p.goto(`${T}/search?q=earbuds`); await p.getByRole('button', { name: /^Add .* to your list$/ }).first().click(); await p.waitForTimeout(500)
    await p.goto(`${T}/list`); await p.getByTestId('list-send').waitFor(); const before = await waText(p, '[data-testid=list-send]'); check((await p.getByTestId('list-line').count()) === 2 && /Kite 7 phone, 12\s*GB \/ 256\s*GB/.test(before) && /Pebble earbuds/.test(before), `the list names the exact phone: ${before.slice(0, 200)}`)
    const stock = phone.currentQuantity, off = await o.evaluate(async (id) => (await fetch(`/api/website/edit-product/${id}?from=websites`, { method: 'DELETE' })).status, phone.id); check(off === 200, `the owner takes it off the websites: ${off}`)
    await p.reload(); await p.getByTestId('list-send').waitFor(); const after = await waText(p, '[data-testid=list-send]'), told = (await p.locator('main').innerText()).replace(/\s+/g, ' ')
    check((await p.getByTestId('list-line').count()) === 1 && !/Kite 7/.test(after) && /Pebble earbuds/.test(after) && /Kite 7 phone, 12\s*GB \/ 256\s*GB is not on this website any more/.test(told), `it left the list and the customer is told which one: ${told.slice(0, 160)}`); await shot(p, 'electronics-list-after-phone-taken-off')
    check((await p.goto(`${T}/p/${new URL(before.match(/https?:\/\/\S*kite\S*/i)?.[0] ?? 'https://x/p/none').pathname.split('/').pop()}`))?.status() === 404, 'its old link answers 404')
    check((await dm.product.findUniqueOrThrow({ where: { id: phone.id } })).currentQuantity === stock, 'its stock is as it was')
    // Put back on show for the steps that follow.
    await o.goto(`${MO}/website/products/${phone.id}`); await o.getByTestId('add-form').waitFor(); await o.getByTestId('add-site-tech').check(); await o.getByTestId('add-save').click(); await o.getByTestId('add-done').waitFor(); check((await cardsOf('brand=kite')).length === 3, 'ticked again by the owner, it is back: three Kite phones')
    await c.close()
  })
  await step('G', 'Electronics website with the keyboard alone: search, open the filters, tick one, close with Escape, open a phone, add it to the list and reach Send', async () => {
    // A narrow window, where the filters open as a panel over the page: the harder case for a keyboard.
    const { p, c } = await screen('customer', 420, 800)
    const at = () => p.evaluate(() => { const e = document.activeElement as HTMLElement | null; const s = e && getComputedStyle(e); return e ? { tag: e.tagName, id: e.getAttribute('data-testid') ?? '', text: (e.getAttribute('aria-label') || e.textContent || (e as HTMLInputElement).placeholder || e.closest('label')?.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 50), href: (e as HTMLAnchorElement).href || '', ring: !!s && ((s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0) || s.boxShadow !== 'none') || [...(e.closest('label')?.querySelectorAll('*') ?? [])].some((x) => { const t = getComputedStyle(x); return (t.outlineStyle !== 'none' && parseFloat(t.outlineWidth) > 0) || t.boxShadow !== 'none' }), inDialog: !!e.closest('[role=dialog], dialog') || e === document.body } : null })
    type At = NonNullable<Awaited<ReturnType<typeof at>>>
    const tabTo = async (what: string, is: (f: At) => boolean, most = 60, key = 'Tab') => { let seen: At | null = null; const trail: string[] = []; for (let i = 0; i < most && !seen; i++) { await p.keyboard.press(key); const f = await at(); if (f) { trail.push(`${f.tag}:${f.id || f.text.slice(0, 16)}`); if (is(f)) seen = f } } check(!!seen, `the keyboard reaches ${what}${seen ? '' : ` (went past: ${trail.slice(0, 14).join(', ')})`}`); if (seen) check(seen.ring, `where the keyboard is can be seen on ${what}`); return seen }
    await p.goto(`${T}/search`); await p.getByTestId('search-results').waitFor(); await p.waitForTimeout(800)
    // Type in the search box and press Enter.
    const box = await tabTo('the search box', (f) => f.tag === 'INPUT'); if (box) { await p.keyboard.type('kite'); await p.keyboard.press('Enter'); await p.waitForTimeout(1500) }
    check(/q=kite/.test(p.url()) && (await p.getByTestId('search-card').count()) === 3, `typing "kite" and Enter finds the three Kite phones: ${new URL(p.url()).search}`)
    // Open the filters, tick 256 GB with Space, show the results, all without a mouse.
    const filters = await tabTo('the Filters button', (f) => f.id === 'search-filters'); if (filters) await p.keyboard.press('Enter'); await p.waitForTimeout(600)
    check((await p.getByRole('dialog').count()) === 1, 'Enter opens the filters'); const first = await at(); check((!!first?.inDialog && first.tag !== 'BODY') || !!(await tabTo('something inside the filters', (f) => f.inDialog, 3)), `the keyboard is inside the filters once they open: ${JSON.stringify(first)}`)
    const tick = await tabTo('the 256 GB box', (f) => f.inDialog && /256\s*GB/.test(f.text), 60); if (tick) await p.keyboard.press('Space'); await p.waitForTimeout(600)
    let stayed = true; for (let i = 0; i < 40; i++) { await p.keyboard.press('Tab'); const f = await at(); if (f && !f.inDialog) stayed = false } check(stayed, 'Tab stays inside the open filters (or leaves the page altogether, as a browser does) and never lands on the page behind')
    await p.keyboard.press('Escape'); await p.waitForTimeout(600); const back = await at()
    check((await p.getByRole('dialog').count()) === 0 && back?.id === 'search-filters', `Escape closes the filters and the keyboard is back on the Filters button: ${JSON.stringify(back)}`)
    check(/storage=256/.test(p.url()) && (await p.getByTestId('search-card').count()) === 2, `the tick counted: two Kite phones with 256 GB: ${new URL(p.url()).search}`); await shot(p, 'keyboard-electronics-filtered')
    // Open the first phone, add it to the list, go to the list and reach Send.
    const card = await tabTo('a product in the results', (f) => f.tag === 'A' && /\/p\//.test(f.href)); if (card) await p.keyboard.press('Enter'); await p.waitForURL(/\/p\//).catch(() => null); await p.waitForTimeout(1500)
    const addIt = await tabTo('"Add to list" on the product page', (f) => f.tag === 'BUTTON' && /^Add .*to (your )?list$/.test(f.text), 80); if (addIt) await p.keyboard.press('Enter'); await p.waitForTimeout(600)
    const see = await tabTo('the link to the list', (f) => f.tag === 'A' && /\/list$/.test(f.href), 80, 'Shift+Tab') ?? await tabTo('the link to the list, going forward', (f) => f.tag === 'A' && /\/list$/.test(f.href), 80); if (see) await p.keyboard.press('Enter'); await p.waitForURL(/\/list$/).catch(() => null); await p.waitForTimeout(1500)
    check((await p.getByTestId('list-line').count()) === 1, 'the phone is on the list')
    const more = await tabTo('"One more"', (f) => f.tag === 'BUTTON' && f.text === 'One more'); if (more) await p.keyboard.press('Enter'); await p.waitForTimeout(400)
    const send = await tabTo('Send on WhatsApp', (f) => f.id === 'list-send'); const text = decodeURIComponent(send?.href ?? '')
    check(/Kite 7 phone/.test(text) && /Quantity: 2/.test(text) && text.includes('263775550142'), `the draft has the phone, two of it, to website 2's number: ${text.slice(0, 220)}`); await shot(p, 'keyboard-electronics-list-send')
    await c.close()
  })
  await step('G', 'Tablet and computer: the customer\'s pages of both websites and the owner\'s main pages fit, with nothing cut off or wider than the screen', async () => {
    const signedIn = await o.context().storageState()
    for (const [name, w, h] of [['tablet', 820, 1180], ['computer', 1366, 800]] as const) {
      const { p, c } = await screen('customer', w, h)
      const look = async (url: string, label: string, wait?: string) => {
        const r = await p.goto(url); check((r?.status() ?? 0) < 400, `${label} on a ${name} answers ${r?.status()}`); if (wait) await p.getByTestId(wait).first().waitFor(); await p.waitForTimeout(900)
        const got = p.getByRole('button', { name: 'Got it' }); if (await got.count() && await got.first().isVisible()) { await got.first().click(); await p.waitForTimeout(500) }
        // Nothing a person must tap may sit outside the screen to the left or right.
        const outside = await p.evaluate(() => [...document.querySelectorAll('a[href], button, input, select, textarea')].filter((e) => { const b = e.getBoundingClientRect(), st = getComputedStyle(e); if (!b.width || !b.height || st.visibility === 'hidden' || st.display === 'none' || Number(st.opacity) === 0) return false; let x: Element | null = e; while (x) { const cs = getComputedStyle(x); if (cs.position === 'fixed' && (x as HTMLElement).getBoundingClientRect().right <= 0) return false; if (/(auto|scroll|hidden)/.test(cs.overflowX) && x !== document.documentElement && x !== document.body) return false; x = x.parentElement } return b.right > innerWidth + 1 || b.left < -1 }).map((e) => (e.getAttribute('data-testid') || e.getAttribute('aria-label') || e.textContent || e.tagName).trim().slice(0, 30)).slice(0, 5))
        check(!outside.length, `${label} on a ${name}: outside the screen: ${outside.join(' | ')}`); await shot(p, `${name}-${label}`)
      }
      await look(`${S}/p/${shirtSlug}`, 'fashion-product'); check(await p.getByTestId('price-from').count() + await p.getByTestId('price-chosen').count() > 0, `the price is on the fashion product page on a ${name}`)
      await look(`${S}/search?q=shirt`, 'fashion-search', 'search-results')
      await look(`${S}/list`, 'fashion-list')
      await look(`${T}/`, 'technology-home')
      await p.goto(`${T}/search?q=phone`); const phone = await p.getByTestId('search-card').first().getAttribute('href'); check(!!phone, 'a phone is found')
      await look(`${T}${phone}`, 'technology-product')
      await c.close()
      const oc = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, ignoreHTTPSErrors: true, storageState: signedIn }), op = await oc.newPage(); op.on('pageerror', (e) => check(false, `owner on a ${name}: the page broke: ${e.message}`)); op.setDefaultTimeout(20_000); open.push(op)
      for (const [path, label, wait] of [['/', 'owner-home', ''], ['/products', 'owner-stock', ''], ['/website/add', 'owner-add-product', 'add-form'], [`/website/products/${shirtId}`, 'owner-change-product', 'add-form'], ['/website/sites', 'owner-websites', ''], ['/website/categories', 'owner-categories', ''], ['/capture', 'owner-studio', ''], ['/settings/your-plan', 'owner-plan', '']] as const) {
        const r = await op.goto(`${MO}${path}`); check((r?.status() ?? 0) < 400 && !/\/login/.test(op.url()), `${label} on a ${name} opens (${r?.status()} ${op.url()})`); if (wait) await op.getByTestId(wait).first().waitFor(); await op.waitForTimeout(900); await shot(op, `${name}-${label}`)
      }
      await oc.close()
    }
  })
  await selC.close()

  const { p: k, c: kc } = await screen('owner')
  await step('F', 'A second business signs in: it sees only its own website and no product of the first', async () => {
    await firstSignIn(k, 'kuda', 'kuda', '0775550160'); await shot(k, 'second-business-home'); await k.goto(`${KO}/products`); await k.waitForTimeout(1500); await shot(k, 'second-business-has-no-products'); check(!(await k.getByText(/Kite 7|Canvas laptop bag|Red wrap dress/).count()), 'none of the first business\'s products')
    check((await dk.product.count()) === 0 && (await dm.product.count()) >= 9, `products: ${await dk.product.count()} and ${await dm.product.count()}`); check((await dk.user.count()) === 1 && (await dm.user.findFirst({ where: { username: 'kuda' } })) === null && (await dk.user.findFirst({ where: { username: 'chipo' } })) === null, 'each business has only its own people')
  })
  await step('F', 'The second owner\'s sign-in opens nothing in the first business; photos, credits and enquiries stay apart', async () => {
    const mine = await kc.cookies(); const { p: thief, c } = await screen('thief'); await c.addCookies(mine.map((x) => ({ ...x, domain: M.office }))); const tried: Record<string, number> = {}
    await thief.goto(`${MO}/login`).catch(() => null); for (const u of ['/api/website/sites/style', `/api/website/edit-product/${bagId}`, '/api/products', '/api/studio/archive', '/api/sales']) tried[u] = await thief.evaluate((w) => fetch(w).then((r) => r.status), u)
    check(Object.values(tried).every((s) => s === 401 || s === 403), `the first business refuses the second owner's sign-in: ${JSON.stringify(tried)}`); await thief.goto(`${MO}/products`); await thief.waitForTimeout(1000); await shot(thief, 'other-business-asks-to-sign-in'); check(await thief.getByTestId('login-username').count(), 'it asks to sign in'); await c.close()
    const key = (await dm.websiteOffer.findFirstOrThrow({ where: { websiteId: 'tech', live: true } })).imageKeys[0].split('/').pop()!
    const at = async (host: string) => (await cu.goto(`${host}/api/images/public/${key}`).catch(() => null))?.status() ?? 0; check((await at(T)) === 200 && [404, 503].includes(await at(KS)) && (await at(KO)) !== 200, `a photo of the first business: ${await at(T)} on its own website, ${await at(KS)} on the other's`)
    check((await readdir(photosK)).length === 0, 'no file of the first business is in the second\'s folder')
    // Who can reach which photo. The owner's own Studio photo is never public; a photo of a product that is off every website is not public either.
    const ownPhoto = (await dm.captureDraft.findFirstOrThrow({ orderBy: { id: 'asc' } })).referenceKeys[0].split('/').pop()!, offPhoto = (await dm.productImage.findFirstOrThrow({ where: { productId: scarfId } })).imageKey.split('/').pop()!
    const get = async (p: Page, url: string) => (await p.goto(url).catch(() => null))?.status() ?? 0; const { p: nobody, c: nc } = await screen('stranger')
    const reach = { 'own Studio photo, public address': await get(nobody, `${T}/api/images/public/${ownPhoto}`), 'own Studio photo, not signed in': await get(nobody, `${MO}/api/images/${ownPhoto}`), 'own Studio photo, the other owner': await get(k, `${KO}/api/images/${ownPhoto}`), 'photo of a product off the website, public address': await get(nobody, `${S}/api/images/public/${offPhoto}`), 'the same photo, its owner signed in': await get(o, `${MO}/api/images/${offPhoto}`), 'the same photo, the other owner': await get(k, `${KO}/api/images/${offPhoto}`) }
    await nc.close(); check(reach['own Studio photo, public address'] === 404 && [401, 404].includes(reach['own Studio photo, not signed in']) && reach['own Studio photo, the other owner'] === 404 && reach['photo of a product off the website, public address'] === 404 && reach['the same photo, its owner signed in'] === 200 && reach['the same photo, the other owner'] === 404, `who reaches which photo: ${JSON.stringify(reach)}`)
    check((await left(dm)) === 340 && (await left(dk)) === 0 && (await dk.captureDraft.count()) === 0, `credits: ${await left(dm)} and ${await left(dk)}`); await k.goto(`${KO}/capture`); await k.waitForTimeout(1500); await shot(k, 'second-business-studio-has-no-credits')
    // A program's browser is never counted as a visitor. For this one check it says it is a person's.
    const pc = await browser.newContext({ viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true, ignoreHTTPSErrors: true, userAgent: 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36' }), person = await pc.newPage(); await pc.addInitScript("Object.defineProperty(Navigator.prototype, 'webdriver', { get: function () { return false } })"); await person.goto(`${T}/p/${bagSlug}`); await person.waitForTimeout(1500)
    await person.locator('[data-testid=product-ask]:visible').first().evaluate((a: HTMLAnchorElement) => { a.addEventListener('click', (e) => e.preventDefault()); a.click() }); await person.waitForTimeout(500); await person.goto(`${T}/`); await person.waitForTimeout(2500); await pc.close()
    const asked = (d: typeof dm) => d.analyticsEvent.count({ where: { type: 'whatsapp_enquire' } }); check((await asked(dm)) > 0 && (await asked(dk)) === 0, `enquiries counted: ${await asked(dm)} for the first, ${await asked(dk)} for the second`)
    await k.goto(`${KO}/website/sites/shop`); await k.getByTestId('site-save').waitFor(); await shot(k, 'second-business-own-website'); check((await dk.website.count()) === 1 && (await dm.website.count()) === 2, 'websites stay apart')
  })

  await browser.close(); front.closeAllConnections(); front.close(); await stop(); await dm.$disconnect(); await dk.$disconnect(); for (const d of [M.db, K.db]) await root.$executeRawUnsafe(`DROP DATABASE ${d} WITH (FORCE)`); await root.$disconnect(); await rm(tmp, { recursive: true, force: true })
  const bad = log.split('\n').filter((l) => /error|unhandled/i.test(l)); if (bad.length) console.log(`The server said:\n${[...new Set(bad)].slice(0, 12).join('\n')}`)
  const report = `${done.join('\n')}\n\n${done.length} steps, ${checks} checks, ${pictures.length} pictures. ${wrong.length ? `NOT RIGHT:\n${wrong.join('\n')}` : 'Nothing wrong.'}\n`
  await writeFile(path.join(out, 'result.txt'), report); console.log(`\n${report}`); process.exitCode = wrong.length ? 1 : 0
}
main().catch(async (e) => { console.error(e); if (server) await stop(); process.exit(1) })
