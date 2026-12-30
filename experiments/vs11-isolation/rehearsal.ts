// ZP-1675: the whole first visit, done by a program on phone screens: from an empty database to two open websites, daily work,
// helpers, AI photos, help from Vyra, a late payment and leaving. It uses the real server and Vyra's own scripts, and types what
// a person would type. Made-up data, sample AI, no message sent. It finds screens that do not work; its minutes are a
// computer's, so they say nothing about a real owner.
//   GRACE_MULTI_BUSINESS=true npx next build
//   npx tsx experiments/vs11-isolation/rehearsal.ts <folder for the pictures>
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import http from 'node:http'
import https from 'node:https'
import os from 'node:os'
import path from 'node:path'
import { chromium, type BrowserContext, type Page } from '@playwright/test'
import sharp from 'sharp'
import { codeAt, stepAt } from '../../src/lib/one-time-code'
import { openDb } from './fixture'

const ROOT = path.resolve(__dirname, '../..'), ADMIN = process.env.VS11_ADMIN_URL ?? 'postgresql://grace:grace_ci_only@localhost:5432/postgres', DB = 'vs11_spike_visit'
const APP = 4097, FRONT = 4443, OFFICE = 'office.moyo.example', STYLE = 'style.moyo.example', TECH = 'tech.moyo.example', out = path.resolve(process.argv[2] ?? '/tmp/rehearsal')
const dbUrl = () => { const u = new URL(ADMIN); u.pathname = `/${DB}`; return u.toString() }
const PASSWORD = 'mango tree by the gate', PHONE = '0775550140', env: NodeJS.ProcessEnv = { ...process.env, NODE_ENV: 'production', GRACE_ENV: 'uat', GRACE_MULTI_BUSINESS: 'true', GRACE_IMAGE_STORAGE: 'local', PORT: String(APP), NEXT_TELEMETRY_DISABLED: '1',
  JWT_SECRET: 'a'.repeat(40), LOVES_HASH_SECRET: 'b'.repeat(40), MARKETING_TOKEN_KEY: 'c'.repeat(40), VYRA_SAMPLE_AI: 'true', OPENAI_API_KEY: '', ANTHROPIC_API_KEY: '', VYRA_DB_MOYO: dbUrl() }
delete env.DATABASE_URL; delete env.DIRECT_URL
let server: ChildProcess, log = ''
const vyra = (file: string, args: string[] = [], more: Record<string, string> = {}) => { const r = spawnSync(process.execPath, ['--import', 'tsx', `server/${file}.ts`, ...args], { cwd: ROOT, env: { ...env, ...more }, encoding: 'utf8' }); if (r.status) throw new Error(`${file}: ${r.stdout}${r.stderr}`); return r.stdout }
async function start() {
  server = spawn(process.execPath, ['--import', 'tsx', 'server/vyra.ts'], { cwd: ROOT, env }); for (const s of [server.stdout!, server.stderr!]) s.on('data', (d) => { log += d })
  for (let i = 0; i < 100; i++) { if (await new Promise((r) => http.get({ port: APP, path: '/api/health' }, (x) => { x.resume(); r(x.statusCode === 200) }).on('error', () => r(false)))) return; await new Promise((r) => setTimeout(r, 200)) }
  throw new Error(`did not start: ${log}`)
}
const stop = () => new Promise<void>((r) => { if (server.exitCode !== null) return r(); server.once('exit', () => r()); server.kill('SIGTERM') })

const wrong: string[] = [], times: [string, number][] = []; let shots = 0, now = ''
const check = (ok: unknown, what: string) => { if (!ok) { wrong.push(`${now}: ${what}`); console.log(`   NOT RIGHT: ${what}`) } }
async function step(name: string, fn: () => Promise<void>) {
  now = name; const from = Date.now()
  try { await fn() } catch (e) { wrong.push(`${name}: ${(e as Error).message.split('\n').slice(0, 3).join(' ')}`); console.log(`   STOPPED: ${(e as Error).message.slice(0, 600)}`); await Promise.all(open.map((p, i) => p.screenshot({ path: `${out}/stopped-${shots}-${i}.png` }).catch(() => {}))) }
  times.push([name, (Date.now() - from) / 1000]); console.log(`${wrong.some((w) => w.startsWith(name)) ? '✗' : '✓'} ${name}: ${((Date.now() - from) / 1000).toFixed(1)} s`)
}
const open: Page[] = []

async function main() {
  await rm(out, { recursive: true, force: true }); await mkdir(out, { recursive: true }); await rm(path.join(ROOT, '.next/cache/fetch-cache'), { recursive: true, force: true })
  const photos = await mkdtemp(path.join(os.tmpdir(), 'vyra-visit-')); env.VYRA_DIRECTORY = JSON.stringify([{ id: 'moyo', name: 'Moyo Trading', office: OFFICE, websites: { style: STYLE, tech: TECH }, photos }])
  env.VYRA_BILLING = JSON.stringify({ seller: { name: 'Vyra (made up)', address: '1 Example Road, Harare' }, accounts: [{ id: 'ecocash', name: 'EcoCash', to: '077 000 0000', holder: 'Vyra Example' }], test: true })
  const root = openDb(ADMIN); await root.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`); await root.$executeRawUnsafe(`CREATE DATABASE ${DB}`)
  // The encrypted front that Google gives; phones refuse to keep a sign-in without it.
  const pem = path.join(photos, 'k.pem'), cert = path.join(photos, 'c.pem'); spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=moyo.example', '-keyout', pem, '-out', cert])
  const front = https.createServer({ key: readFileSync(pem), cert: readFileSync(cert) }, (req, res) => { if (req.headers.host === 'wa.me') return void res.writeHead(200, { 'content-type': 'text/html' }).end('WhatsApp'); req.pipe(http.request({ port: APP, path: req.url, method: req.method, headers: { ...req.headers, 'x-forwarded-proto': 'https' } }, (r) => { res.writeHead(r.statusCode!, r.headers); r.pipe(res) }).on('error', () => res.writeHead(502).end())) }).listen(FRONT)
  // The made-up addresses are on this machine, and nothing else can be reached, so no message can leave.
  const db = openDb(dbUrl()), browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined, args: ['--no-proxy-server', '--user-agent=Mozilla/5.0 (Linux; Android 14; SM-A155F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36', `--host-resolver-rules=MAP *.moyo.example:443 127.0.0.1:${FRONT}, MAP wa.me:443 127.0.0.1:${FRONT}, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`] })
  // The customer counts as a visitor only when the browser does not say that a program drives it; also not in what it sends while a page closes.
  const phone = async (who: string): Promise<{ p: Page; c: BrowserContext }> => {
    const c = await browser.newContext({ viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true, ignoreHTTPSErrors: true, acceptDownloads: true }), p = await c.newPage(); await c.addInitScript({ content: "Object.defineProperty(navigator, 'webdriver', { get: () => false })" })
    p.on('pageerror', (e) => check(false, `${who}: the page broke: ${e.message}`)); p.on('console', (m) => { if (/Content Security Policy|Refused to/.test(m.text())) check(false, `${who}: blocked: ${m.text().slice(0, 300)}`) }); p.on('response', (r) => { if (r.status() >= 500 && !(who !== 'owner' && r.status() === 503)) check(false, `${who}: ${r.status()} ${r.url()}`) }); p.setDefaultTimeout(20_000); open.push(p)
    return { p, c }
  }
  const shot = async (p: Page, name: string, id?: string) => {
    if (id) await p.getByTestId(id).evaluate((e) => e.scrollIntoView({ block: 'center', behavior: 'instant' as ScrollBehavior })); await p.waitForTimeout(500)
    await p.screenshot({ path: `${out}/${String(++shots).padStart(2, '0')}-${name}.png` }); const over = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth); check(over <= 0, `${name} is ${over} wider than the phone`)
  }
  const picture = async (colour: string, shape: string) => ({ name: 'IMG_1.jpg', mimeType: 'image/jpeg', buffer: await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1500" height="2000"><rect width="1500" height="2000" fill="#e9e4da"/>${shape.replace('FILL', colour)}</svg>`)).jpeg().toBuffer() })
  const dress = '<path d="M600 400h300l80 300-60 60 180 900H400l180-900-60-60z" fill="FILL"/>', mobile = '<rect x="500" y="400" width="500" height="1100" rx="70" fill="FILL"/><circle cx="600" cy="520" r="50" fill="#111"/><circle cx="600" cy="660" r="50" fill="#111"/>'
  const O = `https://${OFFICE}`, S = `https://${STYLE}`, T = `https://${TECH}`

  await step('Vyra makes the shop', async () => { vyra('migrate'); vyra('new-shop', [], { VYRA_SHOP: JSON.stringify({ id: 'moyo', owner: { username: 'chipo', fullName: 'Chipo Moyo' }, websites: [{ id: 'style', name: 'Moyo Style', sells: 'fashion' }, { id: 'tech', name: 'Moyo Tech', sells: 'other' }] }), VYRA_OWNER_PASSWORD: 'never-given-to-anybody' }); await start() })
  const { p: o } = await phone('owner'); let secret = '', used = 0
  // A code works once, so wait for the next when this one was used.
  const code = async () => { while (stepAt(Date.now()) <= used) await o.waitForTimeout(500); used = stepAt(Date.now()); return codeAt(secret, used) }

  await step('The owner signs in with the link and sets up the code', async () => {
    const link = /https:\/\/\S+/.exec(vyra('new-login', ['moyo', 'chipo', PHONE, 'desk']))![0]; await o.goto(link)
    await o.locator('#join-phone').fill(PHONE); await o.locator('#join-password').fill(PASSWORD); await shot(o, 'link'); await o.getByTestId('join-save').click()
    await o.getByTestId('step-start').click(); await o.locator('#step-password').fill(PASSWORD); await o.getByTestId('step-submit').click(); secret = (await o.getByTestId('step-key').innerText()).replace(/\s/g, ''); await shot(o, 'code', 'step-scan')
    await o.locator('#step-code').fill(await code()); await o.getByTestId('step-submit').click(); await o.getByTestId('step-codes').waitFor(); await shot(o, 'spare-codes'); await o.getByTestId('step-codes-done').click()
    await o.getByTestId('notice-private').first().waitFor(); await shot(o, 'home')
  })
  const details = (id: string, tagline: string, whatsapp: string, colour: string) => async () => {
    await o.goto(`${O}/website/sites/${id}`); await o.getByTestId('site-save').waitFor(); await shot(o, `${id}-before`)
    await o.locator('#site-tagline').fill(tagline); await o.locator('#site-whatsapp').fill(whatsapp); await o.getByTestId('site-colours-picker').getByRole('button', { name: colour }).first().click()
    await o.locator('#site-terms').fill('Pay with EcoCash, card or cash.\nCollect at our shop, or ask about delivery.\nExchange within 7 days with your receipt.'); await o.getByTestId('site-save').click(); await o.locator('[data-testid=ready-terms][data-done=true]').waitFor()
    check((await o.getByTestId('ready-number').getByRole('link').getAttribute('href'))?.includes('Test%20from'), 'the test message'); await o.getByTestId('ready-arrived').click(); await o.locator('[data-testid=ready-number][data-done=true]').waitFor(); await shot(o, `${id}-ready`, 'get-ready')
  }
  await step('Website 1: words, number, colour', details('style', 'Clothes for every day', '0775550141', 'Red')); await step('Website 2: words, number, colour', details('tech', 'Phones that work', '0775550142', 'Blue'))

  const add = (site: string, name: string, price: string, category: string, file: Awaited<ReturnType<typeof picture>>) => async () => {
    await o.goto(`${O}/`); await o.getByTestId('bottom-nav-action').click(); await o.getByRole('link', { name: /Add product/ }).first().click(); await o.getByTestId('add-form').waitFor()
    await o.getByTestId('add-photo-file').setInputFiles([file]); await o.getByText('Add more photos').waitFor(); await o.locator('#add-name').fill(name); await o.locator('#add-price').fill(price); await o.locator('#add-quantity').fill('4')
    const own = o.locator('#add-category'); if (await own.count()) await own.selectOption('new'); await o.locator('#add-new-category').fill(category); for (const id of ['style', 'tech']) await o.getByTestId(`add-site-${id}`).setChecked(id === site); await shot(o, `add-${site}`, 'add-save')
    await o.getByTestId('add-save').click(); await o.getByTestId('add-done').waitFor(); await shot(o, `added-${site}`)
  }
  await step('Product for website 1', add('style', 'Red wrap dress', '35', 'Dresses', await picture('#a3202c', dress))); await step('Product for website 2', add('tech', 'Kite 7 phone', '120', 'Phones', await picture('#23456b', mobile)))

  const openSite = (id: string, host: string) => async () => {
    const { p: stranger, c } = await phone('stranger'); await stranger.goto(host); check(await stranger.getByText('This shop opens soon.').count(), 'a stranger must not see it yet')
    await o.goto(`${O}/website/sites/${id}`); await o.getByTestId('ready-agree').waitFor(); await o.getByTestId('agree-yes').click(); await o.locator('[data-testid=ready-agree][data-done=true]').waitFor()
    const [look] = await Promise.all([o.context().waitForEvent('page'), o.getByTestId('ready-look').click()]); await look.waitForLoadState(); await look.waitForTimeout(1500); await shot(look, `${id}-private`); await look.close(); await o.bringToFront(); await o.reload()
    await o.locator('[data-testid=ready-seen][data-done=true]').waitFor(); await o.getByTestId('ready-open').click(); await o.getByRole('button', { name: 'Open it', exact: true }).click(); await o.getByTestId('just-opened').waitFor(); await shot(o, `${id}-opened`)
    await stranger.goto(host); check(!(await stranger.getByText('opens soon').count()), 'a stranger must see it now'); await stranger.waitForTimeout(1000); await shot(stranger, `${id}-customer`); await c.close()
  }
  /** From the price on the screen to the receipt. First Vyra types a wrong amount: nothing may happen. */
  const payBill = async (amount: string, reference: string) => {
    await o.getByTestId('pay-make').click(); await o.getByTestId('bill-how').waitFor(); await tellPaid(amount, reference)
  }
  const tellPaid = async (amount: string, reference: string) => {
    const number = /V-MOYO-\d+/.exec(o.url())![0], day = new Date(Date.now() + 2 * 3600_000).toISOString().slice(0, 10); await shot(o, `bill-${number.slice(-1)}`); await o.locator('#bill-reference').fill(reference); await o.getByTestId('bill-tell').click(); await o.getByTestId('bill-said').waitFor(); await shot(o, `told-${number.slice(-1)}`, 'bill-said')
    check(vyra('bills', ['list']).includes(`OWNER SAYS IT IS PAID, payment ${reference}`), 'Vyra must see it'); let refused = ''; try { refused = vyra('bills', ['moyo', 'paid', number, '1.00', 'USD', 'ecocash', day, reference, 'desk']) } catch (e) { refused = String(e) } check(/Nothing was switched on/.test(refused), `a wrong amount: ${refused.slice(0, 200)}`)
    vyra('bills', ['moyo', 'paid', number, amount, 'USD', 'ecocash', day, reference, 'desk']); await o.reload(); await o.getByTestId('bill-paid').waitFor(); await shot(o, `receipt-${number.slice(-1)}`)
  }
  await step('Agree, look, and open website 1', openSite('style', S))
  await step('Website 2 has no free trial: pay, then open', async () => {
    await o.goto(`${O}/website/sites/tech`); await o.getByTestId('ready-plan').waitFor(); await shot(o, 'tech-needs-plan', 'ready-plan'); check((await o.getByTestId('ready-plan').getAttribute('data-done')) === 'false', 'the second website has no free trial')
    await o.getByTestId('ready-plan').getByRole('link').click(); await o.getByTestId('bill-new').click(); await o.getByTestId('pay-website:tech-essential').click(); await o.getByTestId('pay-website:style-none').click(); await o.getByTestId('pay-total').waitFor(); await shot(o, 'price', 'pay-price')
    await payBill('15.00', 'ECO-100'); check((await db.servicePlan.findUnique({ where: { service: 'website:tech' } }))?.tier === 'essential', 'the plan must be the one on the bill'); await o.goto(`${O}/settings/your-plan`); await o.getByText('Your days begin when you open it').waitFor(); await openSite('tech', T)()
  })
  await step('A bigger plan in the middle of a period', async () => {
    await o.goto(`${O}/settings/your-plan`); await o.getByTestId('plan-bigger-website:tech').click(); await o.getByTestId('pay-website:tech-plus').click(); await o.getByTestId('pay-total').waitFor(); await shot(o, 'bigger', 'pay-price')
    const cost = (await o.getByTestId('pay-total').innerText()).replace('$', ''); check(Number(cost) > 10 && Number(cost) < 15, `the difference for the days left: ${cost}`); await payBill(cost, 'ECO-103'); check((await db.servicePlan.findUnique({ where: { service: 'website:tech' } }))?.tier === 'plus', 'the bigger plan')
  })

  const { p: customer } = await phone('customer')
  await step('A customer finds a product and asks on WhatsApp', async () => {
    await customer.goto(`${T}/`); await customer.getByRole('link', { name: /Kite 7/ }).first().click(); const ask = customer.locator('[data-testid=product-ask]:visible').first(); await ask.waitFor(); await shot(customer, 'customer-product')
    const text = decodeURIComponent((await ask.getAttribute('href')) ?? ''); check(text.includes('263775550142') && text.includes('Kite 7 phone') && text.includes(TECH), `the message: ${text}`)
    // They really press it. WhatsApp itself is played by an empty page here: nothing leaves this machine.
    await ask.click(); await customer.getByText('WhatsApp', { exact: true }).waitFor(); await customer.goBack(); await ask.waitFor()
  })
  await step('The owner changes a price and the photo', async () => {
    await o.goto(`${O}/products`); await o.getByText('Kite 7 phone').first().click(); await o.locator('#add-price').waitFor(); await o.locator('#add-price').fill('110'); await o.getByTestId('add-photo-list').getByRole('button', { name: /^Remove/ }).first().click()
    await o.getByTestId('add-photo-file').setInputFiles([await picture('#1c7a4a', mobile)]); await o.getByTestId('add-photo-list').locator('img').first().waitFor(); await o.waitForTimeout(800); await shot(o, 'change'); await o.getByTestId('add-save').click(); await o.getByText(/is changed|Changed|saved/i).first().waitFor(); await shot(o, 'changed')
    await customer.reload(); check(await customer.getByText('$110').count(), 'the customer must see the new price'); await shot(customer, 'customer-new-price')
  })
  const people: Record<string, Page> = {}
  await step('Two helpers: one adds products, one only looks', async () => {
    for (const [name, role, number] of [['Tariro Dube', 'CREATOR', '0775550150'], ['Farai Ncube', 'VIEWER', '0775550151']]) {
      await o.goto(`${O}/settings/team`); await o.getByTestId('team-add').click(); await o.locator('#team-name').fill(name); await o.locator('#team-phone').fill(number); await o.getByTestId(`team-role-${role}`).check(); await o.getByTestId('team-invite').click(); await o.getByTestId('team-link').waitFor(); if (role === 'CREATOR') await shot(o, 'helper-link')
      const link = /https:\/\/\S+join#[\w-]+/.exec(decodeURIComponent((await o.getByTestId('team-send').getAttribute('href'))!))![0], { p } = await phone(role); people[role] = p
      await p.goto(link); await p.locator('#join-phone').fill(number); await p.locator('#join-username').fill(name.split(' ')[0].toLowerCase()); await p.locator('#join-password').fill('river stones and maize'); await p.getByTestId('join-save').click(); await p.getByTestId('bottom-nav').waitFor(); await p.waitForTimeout(800); await shot(p, `helper-${role.toLowerCase()}`)
    }
    const may = (p: Page, where: string, method = 'GET') => p.evaluate(([w, m]) => fetch(w, { method: m, headers: { 'content-type': 'application/json' }, ...(m === 'GET' ? {} : { body: '{}' }) }).then((r) => r.status), [where, method])
    check((await may(people.CREATOR, '/api/sales')) === 403, 'who adds products must not see sales'); check((await may(people.CREATOR, '/api/website/sites/tech', 'PATCH')) === 403, 'who adds products must not change a website'); check((await may(people.VIEWER, '/api/sales')) === 200, 'who looks may see sales'); check((await may(people.VIEWER, '/api/website/add-product', 'POST')) === 403, 'who looks must not add')
  })
  await step('One helper is removed and is out at once', async () => {
    await o.goto(`${O}/settings/team`); await o.getByTestId('team-farai').waitFor(); await o.getByTestId('team-remove-farai').click(); await o.getByRole('dialog').getByRole('button', { name: /Remove|Take/ }).click(); await o.waitForTimeout(1000); await shot(o, 'team')
    await people.VIEWER.goto(`${O}/products`); await people.VIEWER.getByTestId('login-username').waitFor(); await shot(people.VIEWER, 'removed')
  })
  await step('AI photos: agree, ask, pretend to pay', async () => {
    await o.goto(`${O}/capture`); await o.getByTestId('agree-yes').click(); await o.getByTestId('capture-form').waitFor(); await o.getByTestId('studio-credits').locator('button').first().click(); await o.getByTestId('ask-500').click(); await o.getByTestId('ask-go').click(); await o.getByTestId('ask-open').waitFor(); await shot(o, 'asked', 'ask-open')
    check(/500 credits/.test(vyra('studio-credits', ['requests'])), 'Vyra must see the request'); await o.getByTestId('ask-bill').click(); await o.getByTestId('bill-how').waitFor(); await tellPaid('5.00', 'ECO-101'); await o.goto(`${O}/capture`); await o.getByTestId('studio-available').waitFor(); check(/500/.test(await o.getByTestId('studio-available').innerText()), 'the credits must be there')
  })
  await step('AI photos: make, correct one free, use', async () => {
    await o.getByTestId('capture-subject-PRODUCT').click(); await o.getByTestId('capture-reference-input').setInputFiles([await picture('#6b4a23', mobile)]); await o.waitForTimeout(700); await o.locator('#capture-price').fill('95'); await o.getByTestId('capture-submit').click()
    await o.getByTestId('capture-review').click({ timeout: 60_000 }); await o.getByTestId('capture-remake-1').waitFor({ timeout: 60_000 }); const left = async () => (await db.studioAccount.findUniqueOrThrow({ where: { id: 1 } })).available, had = await left(); check(had === 420, `420 credits must be left, not ${had}`)
    await o.getByTestId('capture-remake-1').click(); await o.locator('#again-words').fill('There is one lens too many'); await shot(o, 'correct'); await o.getByTestId('again-go').click(); await o.getByTestId('again').waitFor({ state: 'detached' }); await o.getByTestId('capture-remake-1').waitFor(); await o.waitForTimeout(800); check((await left()) === had, 'a correction must be free')
    await shot(o, 'marked', 'capture-looked'); await o.getByTestId('capture-looked').check(); await o.getByTestId('capture-to-websites').click(); await o.waitForURL(/website\/products/); await shot(o, 'to-website'); await o.getByTestId('add-form').waitFor(); await o.getByTestId('add-site-tech').check()
    const c = o.locator('#add-category'); if (await c.count() && !(await c.inputValue())) await c.selectOption({ index: 1 }); await o.getByTestId('add-save').click(); await o.getByText(/is changed|Changed|saved/i).first().waitFor(); await customer.goto(`${T}/shop`); check(await customer.getByText('Sample product').count(), 'the AI product must be on the website'); await shot(customer, 'customer-shop')
  })
  await step('A sale takes the stock down', async () => {
    await o.goto(`${O}/`); await o.getByTestId('bottom-nav-action').click(); await o.getByRole('link', { name: /Record Sale/i }).or(o.getByRole('button', { name: /Record Sale/i })).first().click(); await o.waitForTimeout(1500); await shot(o, 'sale')
    await o.getByTestId('sale-product-select').selectOption({ label: (await o.getByTestId('sale-product-select').locator('option').allInnerTexts()).find((t) => t.includes('Kite 7'))! }); await o.getByTestId('sale-quantity-input').fill('1'); await shot(o, 'sale-filled', 'sale-submit'); await o.getByTestId('sale-submit').click(); await o.waitForTimeout(2000); await shot(o, 'sold')
    check((await db.product.findFirstOrThrow({ where: { productName: 'Kite 7 phone' } })).currentQuantity === 3, 'three must be left')
  })
  await step('A product comes off one website', async () => {
    const made = await db.product.findFirstOrThrow({ where: { productName: 'Red wrap dress' } }); await o.goto(`${O}/website/sites/style`); await o.getByTestId(`site-product-${made.id}`).click(); await o.getByTestId('offer-form').waitFor(); await o.getByTestId('offer-live').click(); await shot(o, 'off'); await o.getByTestId('offer-save').click(); await o.waitForTimeout(1500)
    await customer.goto(`${S}/shop`); check(!(await customer.getByText('Red wrap dress').count()), 'it must be gone'); await shot(customer, 'empty-shop')
  })
  await step('Vyra helps, only when let in', async () => {
    const line = vyra('new-staff', ['rudo', 'Rudo Example']), pass = /password\s+(\S+)/.exec(line)![1], key = /secret=([A-Z2-7]+)/.exec(line)![1]; env.VYRA_STAFF = `[${/^ {2}(\{.*\})$/m.exec(line)![1]}]`; await stop(); await start()
    const { p: v } = await phone('Vyra'), come = async () => { await v.goto(`${O}/vyra-help`); await v.locator('#come-name').fill('rudo'); await v.locator('#come-password').fill(pass); await v.locator('#come-code').fill(codeAt(key, stepAt(Date.now()))); await v.locator('#come-reason').fill('Your call about the price'); await v.getByTestId('come-in').click() }
    await come(); await v.waitForTimeout(1000); check(!v.url().includes('/products'), 'not before the owner allows it'); await shot(v, 'help-no'); await o.goto(`${O}/settings/help`); await o.locator('#help-reason').fill('My price looks wrong'); await o.locator('#help-password').fill(PASSWORD); await o.getByTestId('help-allow').click(); await o.getByTestId('help-open').waitFor()
    await come(); await v.getByTestId('help-banner').waitFor(); await shot(v, 'help-in'); await o.reload(); await o.getByTestId('help-end').waitFor(); await shot(o, 'help-seen'); await o.getByTestId('help-end').click(); await o.getByTestId('help-allow').waitFor(); await v.goto(`${O}/products`); await v.waitForTimeout(1200); check(!(await v.getByText('Kite 7').count()), 'out after the end'); await shot(v, 'help-out')
  })
  await step('A payment is late, and comes', async () => {
    const day = (n: number) => new Date(new Date(Date.now() + 2 * 3600_000 + n * 86_400_000).toISOString().slice(0, 10)); await db.servicePlan.update({ where: { service: 'website:tech' }, data: { paidUntil: day(-3) } }); await customer.goto(T); check(!(await customer.getByText('closed for now').count()), 'online while a little late'); check(/Moyo Tech: payment is late/.test(vyra('messages', ['list'])), 'Vyra must see whom to write to')
    await o.goto(`${O}/`); await o.getByTestId('plan-notice').waitFor(); await shot(o, 'late'); await db.servicePlan.update({ where: { service: 'website:tech' }, data: { paidUntil: day(-9) } }); await customer.goto(T); check(await customer.getByText('closed for now').count(), 'offline after 7 days'); await shot(customer, 'closed')
    await o.goto(`${O}/settings/your-plan`); await o.getByRole('link', { name: /^Pay/ }).first().click(); await o.getByTestId('pay-website:style-none').click(); await o.getByTestId('pay-months-3').click(); await o.getByTestId('pay-total').waitFor(); const cost = (await o.getByTestId('pay-total').innerText()).replace('$', ''); await payBill(cost, 'ECO-102'); check(cost === '85.50', `three months of Plus cost 85.50, not ${cost}`); await customer.goto(T); check(!(await customer.getByText('closed for now').count()), 'back after the payment')
  })
  await step('The owner takes a copy and stops one website', async () => {
    await o.goto(`${O}/settings/your-data`); for (let i = 0; i < 5; i++) { const [again] = await Promise.all([o.waitForEvent('download'), o.getByTestId('export-everything').click()]); check(!(await again.failure()), `copy ${i}: ${await again.failure()}`) } const [file] = await Promise.all([o.waitForEvent('download'), o.getByTestId('export-everything').click()]); const where = path.join(photos, 'all.zip'); check(!(await file.failure()), `the copy: ${await file.failure()} ${file.url()}`); await file.saveAs(where); const list = spawnSync('python3', ['-I', '-m', 'zipfile', '-l', where], { encoding: 'utf8' }).stdout; check(/roduct/.test(list) && /\.webp/.test(list), 'products and photos in the copy'); await shot(o, 'copy')
    await o.goto(`${O}/settings/your-plan`); await o.getByTestId('plan-stop-website:style').click(); await o.getByTestId('plan-stop-yes-website:style').click(); await o.getByTestId('plan-keep-website:style').waitFor(); await shot(o, 'stopped'); await customer.goto(S); check(!(await customer.getByText('closed for now').count()), 'it stays until the last day it has'); const ago = (n: number) => new Date(new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10)); await db.servicePlan.update({ where: { service: 'website:style' }, data: { paidUntil: ago(2), stoppedOn: ago(2) } }); await customer.goto(S); check(await customer.getByText('closed for now').count(), 'the stopped website is closed after its last day'); await customer.goto(T); check(!(await customer.getByText('closed for now').count()), 'the other stays open')
  })
  await step('Everything adds up', async () => { const line = vyra('bills', ['check']); check(/moyo: adds up/.test(line) && /Everything adds up/.test(line), line); const numbers = vyra('results', []); check(/moyo, /.test(numbers) && (numbers.match(/first product +[\d.]+ hours/g) ?? []).length === 2 && !/not yet|LOOK AT THIS/.test(numbers) && /visits +[1-9]\d*, and [1-9]\d* taps/.test(numbers), numbers); console.log(numbers) })
  await step('The owner signs in again with a code', async () => {
    await o.context().clearCookies(); await o.goto(O); await o.getByTestId('login-username').fill('chipo'); await o.getByTestId('login-password').fill(PASSWORD); await o.getByTestId('login-submit').click(); await o.getByTestId('login-code').fill(await code()); await shot(o, 'sign-in'); await o.getByTestId('login-submit').click(); await o.getByTestId('bottom-nav').waitFor()
  })
  await browser.close(); front.closeAllConnections(); front.close(); await stop(); await db.$disconnect(); await root.$executeRawUnsafe(`DROP DATABASE ${DB} WITH (FORCE)`); await root.$disconnect(); await rm(photos, { recursive: true, force: true })
  const bad = log.split('\n').filter((l) => /error|unhandled/i.test(l)); if (bad.length) console.log(`The server said:\n${[...new Set(bad)].slice(0, 12).join('\n')}`)
  console.log(`\n${times.length} steps in ${(times.reduce((s, [, t]) => s + t, 0) / 60).toFixed(1)} minutes of a computer, ${shots} pictures in ${out}. ${wrong.length ? `NOT RIGHT:\n${wrong.join('\n')}` : 'Nothing wrong.'}`); process.exitCode = wrong.length ? 1 : 0
}
main().catch(async (e) => { console.error(e); if (server) await stop(); process.exit(1) })
