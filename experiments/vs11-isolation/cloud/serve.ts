// The test copy on Google Cloud: one owner, two websites, made-up products. Its addresses come from the service's own address:
//   https://<host>            a small front page with the links below
//   https://style---<host>    fashion website      https://tech---<host>    electronics website
//   https://office---<host>   the owner's back office
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { openDb } from '../fixture'
import { REAL } from '../real-fixture'
import { startRealApp } from '../real-server'
import { planDay } from '../../../src/lib/plans/service'
import { websiteService } from '../../../src/lib/plans/stages'
import { addShopDays, shopDayDate } from '../../../src/lib/shop-day'

const HOST = process.env.VYRA_DEMO_HOST ?? ''
if (!/^[a-z0-9.-]+$/.test(HOST)) throw new Error('VYRA_DEMO_HOST is missing.')
const PORT = Number(process.env.PORT ?? 8080)
const at = (name: string) => `${name}---${HOST}`
const [shop] = REAL.splice(0, REAL.length)
REAL.push(shop)
shop.sites[0].host = shop.shopHost = at('style')
shop.sites[1].host = at('tech')
shop.adminHost = at('office')

const link = (host: string, name: string, text: string) => `<a href="https://${host}/"><strong>${name}</strong><span>${text}</span></a>`
const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Vyra test copy</title><style>
body{margin:0;background:#f6f1e4;color:#1d1c1a;font:17px/1.5 system-ui,sans-serif}main{max-width:520px;margin:auto;padding:40px 20px}h1{font-size:28px;margin:0 0 8px}p{margin:0 0 20px}
a{display:block;background:#fff;border:1px solid #cfc7b2;border-radius:6px;padding:16px;margin:0 0 12px;color:inherit;text-decoration:none}a:focus-visible{outline:3px solid #5f6b34}a strong{display:block;font-size:19px}a span{color:#57534a}</style></head>
<body><main><h1>Vyra test copy</h1><p>One owner, two shops. Everything here is made up.</p>${link(shop.sites[0].host, 'Msasa Style', 'The fashion shop, as a customer sees it')}${link(shop.sites[1].host, 'Msasa Tech', 'The electronics shop, as a customer sees it')}${link(shop.adminHost, 'Back office', 'Where the owner adds and changes products. Needs the login.')}
<p>You can change anything. After a time without visitors, it goes back to how it started.</p></main></body></html>`

const secret = () => randomBytes(32).toString('hex') // new at every start: nothing to keep, nothing in the repository
const state = JSON.parse(readFileSync(process.env.VYRA_DEMO_STATE ?? '/demo/state.json', 'utf8'))
/** The release's own check signs in as an owner made for it, with a password made for that release: only an owner opens a website's settings. */
async function checkLogin() {
  const password = process.env.VYRA_DEMO_CHECK_HASH
  if (!password) return
  const db = openDb(state.businessUrls.a), username = 'release-check'
  await db.user.upsert({ where: { username }, update: { password }, create: { username, fullName: 'Vyra release check', role: 'OWNER', password } })
  await db.$disconnect()
}
/** One website is paid, the other is two days late, counted from this start: both stay online, and the owner sees the note. */
async function demoPlans() {
  const db = openDb(state.businessUrls.a), today = planDay()
  if (!(await db.servicePlan.count())) {
    for (const [i, last] of [25, -2].entries()) await db.servicePlan.create({ data: { service: websiteService(shop.sites[i].key), paidUntil: shopDayDate(addShopDays(today, last)), tier: ['plus', 'essential'][i] } })
    await db.servicePlanChange.create({ data: { service: websiteService(shop.sites[0].key), kind: 'PAID', reference: 'made-up', paidUntil: shopDayDate(addShopDays(today, 25)), note: 'USD 30.00', actor: 'demo' } })
  }
  await db.$disconnect()
}
void checkLogin().then(demoPlans).then(() => startRealApp(state, PORT, {
  listen: '0.0.0.0',
  env: { GRACE_ENV: 'demo', VYRA_SUPPORT_WHATSAPP: '+12025550146', JWT_SECRET: secret(), MARKETING_TOKEN_KEY: secret(), LOVES_HASH_SECRET: secret() },
  other: (req, res) => {
    const url = (req.url ?? '/').split('?')[0]
    if (url === '/api/health') return void res.writeHead(200, { 'content-type': 'application/json' }).end('{"ok":true}')
    if (url === '/robots.txt') return void res.writeHead(200, { 'content-type': 'text/plain' }).end('User-agent: *\nDisallow: /\n')
    if (url === '/' && req.headers.host?.toLowerCase().replace(/:\d+$/, '') === HOST) return void res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'x-robots-tag': 'noindex', 'cache-control': 'no-store' }).end(PAGE)
    res.writeHead(404, { 'content-type': 'text/plain' }).end('Not Found')
  },
})).then(({ server }) => {
  server.prependListener('request', (_, res) => res.setHeader('x-robots-tag', 'noindex, nofollow'))
  process.once('SIGTERM', () => process.exit(0))
  console.log(`Vyra test copy on ${HOST}`)
}, (e) => { console.error(e); process.exit(1) })
