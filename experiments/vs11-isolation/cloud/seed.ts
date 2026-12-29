// Runs while the image is built: made-up shops and products, saved through the app's own screens' endpoints.
//   VYRA_DEMO_PASSWORD_HASH  bcrypt hash of the owner's password; the password itself is never in the repository or the image
import { randomBytes } from 'node:crypto'
import { rm, writeFile } from 'node:fs/promises'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import sharp from 'sharp'
import { openDb, picture } from '../fixture'
import { REAL, setupReal } from '../real-fixture'
import { startRealApp } from '../real-server'

const HASH = process.env.VYRA_DEMO_PASSWORD_HASH ?? ''
const OUT = process.env.VYRA_DEMO_STATE ?? '/demo/state.json'
// Numbers kept for films and examples, so nobody real is messaged by a visitor who tries the button.
const NUMBER: Record<string, string> = { a1: '+12025550143', a2: '+12025550144' }
const COLOURS = { a1: { mainColour: '#8a2442', background: 'TINT' }, a2: { mainColour: '#1d5fd1', background: 'WHITE' } } as const satisfies Record<string, { mainColour: string; background: 'TINT' | 'WHITE' }>

const PHONE = '#1c2430', LILAC = '#7a4b9d', GREEN = '#2f6f5e'
type Row = { name: string; shape: string; fill: string; back: string; price: number | null; quantity: number; category: string; site: string; sizes?: string; description?: string; specs?: object }
const phone = (brand: string, model: string, ramGb: number, storageGb: number, price: number, fill: string, back: string, quantity: number, condition: 'new' | 'used' = 'new'): Row => ({
  name: model, shape: 'phone', fill, back, price, quantity, category: 'Phones', site: 'a2', specs: { brand, model, ramGb, storageGb, condition, warranty: condition === 'new' ? '12 months' : '3 months', inBox: condition === 'new' ? 'Charger, cable' : 'Cable' } })
const wear = (name: string, shape: string, fill: string, back: string, price: number | null, quantity: number, category: string, sizes?: string, description?: string): Row => ({ name, shape, fill, back, price, quantity, category, site: 'a1', sizes, description })
const ROWS: Row[] = [
  phone('Orbit', 'Orbit A1', 3, 32, 65, LILAC, '#f1eaf6', 9), phone('Orbit', 'Orbit A1', 4, 64, 79, PHONE, '#e3ebf7', 6),
  phone('Nova', 'Nova Lite', 4, 64, 89, GREEN, '#e4f1ec', 8), phone('Nova', 'Nova Lite', 4, 128, 105, LILAC, '#f1eaf6', 1),
  phone('Nova', 'Nova X', 6, 128, 179, PHONE, '#e3ebf7', 5), phone('Nova', 'Nova X', 8, 512, 259, GREEN, '#e4f1ec', 3), phone('Nova', 'Nova X', 6, 128, 125, PHONE, '#e3ebf7', 2, 'used'),
  phone('Kite', 'Kite 7', 8, 128, 240, LILAC, '#f1eaf6', 4), phone('Kite', 'Kite 7', 12, 256, 310, PHONE, '#e3ebf7', 0), phone('Kite', 'Kite 7', 8, 128, 168, LILAC, '#f1eaf6', 2, 'used'),
  phone('Kite', 'Kite 7 Pro', 12, 256, 390, GREEN, '#e4f1ec', 3), phone('Kite', 'Kite 7 Pro', 16, 512, 480, PHONE, '#e3ebf7', 2),
  { name: '45 W fast charger', shape: 'charger', fill: '#22303f', back: '#e6ebf2', price: 18, quantity: 15, category: 'Accessories', site: 'a2', specs: { brand: 'Kite', condition: 'new' } },
  wear('Olive wrap dress', 'dress', '#5f6b34', '#eef0e2', 42, 5, 'Dresses', 'S, M, L, XL', 'Soft wrap dress with a tie at the waist.'),
  wear('Navy midi dress', 'dress', '#27365e', '#e6eaf4', 45, 4, 'Dresses', 'S, M, L'), wear('Coral summer dress', 'dress', '#d9705a', '#fbece8', 35, 7, 'Dresses', 'M, L, XL'),
  wear('Black evening dress', 'dress', '#1e1b20', '#e9e6ea', null, 2, 'Dresses', 'S, M', 'Ask us for the price and a fitting time.'),
  wear('Lilac linen shirt', 'shirt', '#8f82cf', '#efedfa', 25, 6, 'Tops', 'S, M, L'), wear('Green work shirt', 'shirt', '#4f7f5f', '#e9f3ec', 28, 0, 'Tops', 'M, L'),
  wear('Sling pouch, black', 'pouch', '#26222a', '#ece9ee', 16, 9, 'Pouches'), wear('Sling pouch, sand', 'pouch', '#c2a27a', '#f7f0e6', 16, 1, 'Pouches'),
]

async function main() {
  if (!/^\$2[aby]\$\d\d\$[./A-Za-z0-9]{53}$/.test(HASH)) throw new Error('VYRA_DEMO_PASSWORD_HASH is missing.')
  const state = await setupReal()
  const [shop] = REAL.splice(0, REAL.length).slice(0, 1) // one owner with two websites is the whole demo
  REAL.push(shop)
  const db = openDb(state.businessUrls.a)
  for (const s of shop.sites) await db.website.update({ where: { id: s.key }, data: { whatsappNumber: NUMBER[s.key], ...COLOURS[s.key as keyof typeof COLOURS] } })
  const week = (open: string, close: string) => Object.fromEntries(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map((d) => [d, d === 'sun' ? { closed: true } : { closed: false, open, close }]))
  await db.siteSettings.update({ where: { id: 1 }, data: {
    whatsappNumber: NUMBER.a1, phone: NUMBER.a1, address: 'Shop 1, Example Arcade\nHarare', openingHours: week('08:30', '17:00'), paymentMethods: 'EcoCash \u00b7 cash \u00b7 card',
    aboutHeadline: 'Clothes that fit your day', aboutStory: 'A made-up shop, for looking around. We choose every dress and shirt ourselves and help you find your size.',
  } })
  // The second website is another shop in the same building, with its own hours and story.
  await db.website.update({ where: { id: 'a2' }, data: { ownDetails: {
    visit: { address: 'Shop 14, Example Arcade\nHarare', openingHours: week('09:00', '18:00'), holidayNote: 'Closed on public holidays.', mapUrl: null, latitude: null, longitude: null, paymentMethods: 'EcoCash \u00b7 card' },
    story: { aboutHeadline: 'Phones, tested first', aboutStory: 'A made-up shop, for looking around. We test every phone before we sell it, and tell you if it was used before.', aboutImageKey: null },
  } } })
  await db.marketingContact.updateMany({ data: { name: 'Example customer', phone: '+12025550145' } })
  await db.product.deleteMany({ where: { slug: 'draft-a' } })
  const app = await startRealApp(state)
  let cookie = ''
  const call = (url: string, type: string, body: Buffer | string) => new Promise<{ status: number; text: string }>((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: (app.server.address() as AddressInfo).port, path: url, method: 'POST', headers: { host: shop.adminHost, origin: `http://${shop.adminHost}`, 'sec-fetch-site': 'same-origin', 'content-type': type, 'content-length': Buffer.byteLength(body), cookie } }, (res) => {
      if (res.headers['set-cookie']) cookie = res.headers['set-cookie'][0].split(';')[0]
      const parts: Buffer[] = []
      res.on('data', (d) => parts.push(d)).on('end', () => resolve({ status: res.statusCode!, text: Buffer.concat(parts).toString() }))
    })
    req.on('error', reject).end(body)
  })
  const ok = (r: { status: number; text: string }, what: string) => { if (r.status >= 300) throw new Error(`${what}: ${r.status} ${r.text.slice(0, 300)}`); return JSON.parse(r.text) }
  ok(await call('/api/auth/login', 'application/json', JSON.stringify({ username: 'owner', password: shop.password })), 'sign-in')
  for (const r of [...ROWS].reverse()) {
    const b = `demo${randomBytes(8).toString('hex')}`
    const photo = await sharp(await picture(r.shape, r.fill, r.back)).png().toBuffer()
    const up = ok(await call('/api/upload', `multipart/form-data; boundary=${b}`, Buffer.concat([Buffer.from(`--${b}\r\ncontent-disposition: form-data; name="file"; filename="p.png"\r\ncontent-type: image/png\r\n\r\n`), photo, Buffer.from(`\r\n--${b}--\r\n`)])), 'photo') as { url: string }
    ok(await call('/api/website/add-product', 'application/json', JSON.stringify({ name: r.name, imageKeys: [`products/${up.url.split('/').pop()}`], priceUsd: r.price, hidePrice: r.price === null, costUsd: Math.round((r.price ?? 60) * 0.6), quantity: r.quantity, categoryId: null, newCategory: r.category, websiteIds: [r.site], sizes: r.sizes ?? '', description: r.description ?? '', ...(r.specs ? { specs: r.specs } : {}) })), r.name)
  }
  await app.close()
  await db.user.updateMany({ data: { password: HASH } }) // the passwords in the repository open nothing
  await db.user.update({ where: { username: 'owner' }, data: { fullName: 'Owner' } })
  await db.$disconnect()
  await rm(path.resolve(__dirname, '../../../.next/cache/fetch-cache'), { recursive: true, force: true })
  await writeFile(OUT, JSON.stringify(state), { mode: 0o600 })
  console.log(`Demo ready: ${ROWS.length} products added.`)
}
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1) })
