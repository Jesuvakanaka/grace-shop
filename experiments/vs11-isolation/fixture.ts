// ZP-975 demo fixture: throwaway databases and made-up shops on this machine only.
//   control db   which address is which site, who works where, sign-ins, queued jobs
//   business A   sites A1 (fashion) and A2 (electronics), one catalogue and one stock count
//   business B   site B1, with the same record ids and item numbers as A on purpose
// Each business has its own database, its own Postgres login and its own photo folder.
import { execFileSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { PrismaClient } from '@prisma/client'
import sharp from 'sharp'
import { saveProductImage } from '../../src/lib/storage/images'
import { LocalImageStorage } from '../../src/lib/storage/local'

const ROOT = path.resolve(__dirname, '..', '..')
export const DATA_DIR = path.join(ROOT, '.data', 'vs11-isolation') // gitignored
const STATE_FILE = path.join(DATA_DIR, 'state.json')
const PREFIX = 'vs11_spike_' // nothing without this prefix is ever created or dropped
const ADMIN_URL = process.env.VS11_ADMIN_URL ?? 'postgresql://grace:grace_ci_only@localhost:5432/postgres'

export type State = { controlUrl: string; businessUrls: Record<string, string>; mediaRoot: string; sessions: Record<string, string> }
export const hashToken = (t: string) => createHash('sha256').update(t).digest('hex')
export const openDb = (url: string) => new PrismaClient({ datasources: { db: { url } }, log: [] })

function assertLocal() {
  const u = new URL(ADMIN_URL)
  if (!['localhost', '127.0.0.1', '[::1]'].includes(u.hostname) || u.searchParams.has('host')) throw new Error('Refusing: the demo only runs against Postgres on this machine.')
  if (process.env.NODE_ENV === 'production' || process.env.K_SERVICE || process.env.CLOUD_RUN_JOB) throw new Error('Refusing: not in production.')
}
const urlFor = (db: string, user?: string, password?: string) => {
  const u = new URL(ADMIN_URL)
  u.pathname = `/${db}`
  if (user) { u.username = user; u.password = password ?? '' }
  u.searchParams.set('connection_limit', '3')
  return u.toString()
}
async function exec(url: string, statements: string[]) {
  const db = openDb(url)
  try { for (const s of statements) await db.$executeRawUnsafe(s) } finally { await db.$disconnect() }
}

const DBS = ['control', 'template', 'a', 'b']
export async function teardown() {
  assertLocal()
  await exec(ADMIN_URL, [
    ...DBS.map((d) => `DROP DATABASE IF EXISTS ${PREFIX}${d} WITH (FORCE)`),
    ...['control', 'a', 'b'].map((r) => `DROP ROLE IF EXISTS ${PREFIX}${r}`),
  ])
  await rm(DATA_DIR, { recursive: true, force: true })
}

const CONTROL_SQL = [
  `CREATE TABLE business (id text PRIMARY KEY, name text NOT NULL)`,
  `CREATE TABLE site (host text PRIMARY KEY, site_key text UNIQUE NOT NULL, business_id text NOT NULL REFERENCES business, live boolean NOT NULL DEFAULT true)`,
  `CREATE TABLE member (username text, business_id text REFERENCES business, role text NOT NULL CHECK (role IN ('OWNER','STAFF','VIEWER')), revoked_at timestamptz, PRIMARY KEY (username, business_id))`,
  `CREATE TABLE session (token_hash text PRIMARY KEY, username text NOT NULL, expires_at timestamptz NOT NULL)`,
  `CREATE TABLE job (id serial PRIMARY KEY, business_id text NOT NULL REFERENCES business, site_key text NOT NULL, requested_by text NOT NULL, kind text NOT NULL, status text NOT NULL DEFAULT 'QUEUED', result text)`,
]
// Demo-only tables, added beside the app's own schema. Not a production migration.
const SITE_SQL = [
  `CREATE TABLE vs11_site (site_key text PRIMARY KEY, name text NOT NULL, tagline text NOT NULL, colour text NOT NULL, whatsapp text NOT NULL, logo_key text)`,
  `CREATE TABLE vs11_offer (site_key text REFERENCES vs11_site, product_id int REFERENCES "Product"(id), title text NOT NULL, price_usd numeric(10,2) CHECK (price_usd >= 0), image_key text NOT NULL, sizes text, live boolean NOT NULL DEFAULT true, image_keys text[], PRIMARY KEY (site_key, product_id))`,
]

const SHAPES: Record<string, string> = {
  dress: '<path d="M250 130 L290 180 L310 180 L350 130 L385 160 L350 260 L430 560 L170 560 L250 260 L215 160 Z" fill="F"/>',
  pouch: '<path d="M210 300 C210 90 390 90 390 300" stroke="F" stroke-width="12" fill="none"/><rect x="190" y="290" width="220" height="250" rx="28" fill="F"/><rect x="190" y="350" width="220" height="10" fill="#0003"/>',
  phone: '<rect x="205" y="110" width="190" height="400" rx="28" fill="F"/><rect x="218" y="130" width="164" height="360" rx="14" fill="#dfe9ff"/>',
  charger: '<rect x="215" y="230" width="170" height="190" rx="26" fill="F"/><rect x="250" y="170" width="16" height="62" fill="#888"/><rect x="334" y="170" width="16" height="62" fill="#888"/>',
  shirt: '<path d="M210 170 L390 170 L470 260 L415 310 L390 280 L390 530 L210 530 L210 280 L185 310 L130 260 Z" fill="F"/>',
}
export const picture = (shape: keyof typeof SHAPES | string, fill: string, back: string) =>
  sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="600" height="700"><rect width="600" height="700" fill="${back}"/>${SHAPES[shape].replaceAll('"F"', `"${fill}"`)}</svg>`)).png().toBuffer()

type Item = { sku: string; name: string; qty: number; offers: { site: string; title: string; price: number; sizes?: string; pic: [string, string, string] }[] }
const SHOPS: Record<string, { name: string; sites: { key: string; host: string; name: string; tagline: string; colour: string; whatsapp: string }[]; items: Item[] }> = {
  a: {
    name: 'Made-up Business A',
    sites: [
      { key: 'a1', host: 'a1.localhost', name: 'Msasa Style', tagline: 'Dresses and accessories', colour: '#8a3b5c', whatsapp: '+263770000001' },
      { key: 'a2', host: 'a2.localhost', name: 'Msasa Tech', tagline: 'Phones and accessories', colour: '#1f4f8f', whatsapp: '+263770000002' },
    ],
    items: [
      { sku: 'SKU-001', name: 'Wrap dress', qty: 6, offers: [{ site: 'a1', title: 'Plum wrap dress', price: 38, sizes: 'S, M, L', pic: ['dress', '#8a3b5c', '#f3e6ea'] }] },
      { sku: 'SKU-002', name: 'Phone pouch', qty: 11, offers: [
        { site: 'a1', title: 'Sling pouch, rose', price: 14, pic: ['pouch', '#c9788f', '#fbeff2'] },
        { site: 'a2', title: 'Phone carry pouch', price: 9.5, pic: ['pouch', '#33415c', '#e8edf5'] }] },
      { sku: 'SKU-003', name: 'Nova X', qty: 4, offers: [{ site: 'a2', title: 'Nova X, 8 GB / 256 GB, new', price: 219, pic: ['phone', '#1c2430', '#e3ebf7'] }] },
      { sku: 'SKU-004', name: 'Charger', qty: 20, offers: [{ site: 'a2', title: '30 W USB-C charger', price: 12, pic: ['charger', '#f7f7f7', '#c9d6ea'] }] },
    ],
  },
  b: {
    name: 'Made-up Business B',
    sites: [{ key: 'b1', host: 'b1.localhost', name: 'Jacaranda Menswear', tagline: 'Shirts and more', colour: '#4b3f8f', whatsapp: '+263770000003' }],
    items: [
      { sku: 'SKU-001', name: 'Linen shirt', qty: 3, offers: [{ site: 'b1', title: 'Linen shirt, lilac', price: 25, sizes: 'M, L', pic: ['shirt', '#8f82cf', '#efedfa'] }] },
      // The same photo bytes as A1's pouch, so both businesses hold the same photo name.
      { sku: 'SKU-002', name: 'Pouch', qty: 7, offers: [{ site: 'b1', title: 'Travel pouch', price: 17, pic: ['pouch', '#c9788f', '#fbeff2'] }] },
      { sku: 'SKU-003', name: 'Work shirt', qty: 5, offers: [{ site: 'b1', title: 'Work shirt, green', price: 29, sizes: 'M, L, XL', pic: ['shirt', '#4f7f5f', '#e9f3ec'] }] },
    ],
  },
}
const PEOPLE = [
  { username: 'a-owner', business: 'a', role: 'OWNER' }, { username: 'a-staff', business: 'a', role: 'STAFF' },
  { username: 'a-viewer', business: 'a', role: 'VIEWER' }, { username: 'b-owner', business: 'b', role: 'OWNER' },
  // One person who works for both: read-only in A, owner in B.
  { username: 'both', business: 'a', role: 'VIEWER' }, { username: 'both', business: 'b', role: 'OWNER' },
]

export async function setup(): Promise<State> {
  assertLocal()
  await teardown()
  const secret = () => randomBytes(18).toString('hex')
  const state: State = { controlUrl: '', businessUrls: {}, mediaRoot: path.join(DATA_DIR, 'media'), sessions: {} }

  // The app's real migrations, applied once and copied for each business.
  await exec(ADMIN_URL, [`CREATE DATABASE ${PREFIX}template`])
  const url = urlFor(`${PREFIX}template`)
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], { cwd: ROOT, env: { ...process.env, DATABASE_URL: url, DIRECT_URL: url }, stdio: 'pipe' })
  await exec(url, SITE_SQL)

  const lock = async (name: string) => { // its own login; nobody else's login may connect
    const password = secret()
    await exec(ADMIN_URL, [`CREATE ROLE ${PREFIX}${name} LOGIN PASSWORD '${password}'`, `REVOKE ALL ON DATABASE ${PREFIX}${name} FROM PUBLIC`, `GRANT CONNECT ON DATABASE ${PREFIX}${name} TO ${PREFIX}${name}`])
    await exec(urlFor(`${PREFIX}${name}`), [`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${PREFIX}${name}`, `GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO ${PREFIX}${name}`])
    return urlFor(`${PREFIX}${name}`, `${PREFIX}${name}`, password)
  }
  await exec(ADMIN_URL, [`CREATE DATABASE ${PREFIX}control`])
  await exec(urlFor(`${PREFIX}control`), CONTROL_SQL)
  state.controlUrl = await lock('control')
  const control = openDb(state.controlUrl)

  for (const [id, shop] of Object.entries(SHOPS)) {
    await exec(ADMIN_URL, [`CREATE DATABASE ${PREFIX}${id} TEMPLATE ${PREFIX}template`])
    state.businessUrls[id] = await lock(id)
    await control.$executeRaw`INSERT INTO business VALUES (${id}, ${shop.name})`
    const db = openDb(state.businessUrls[id])
    const media = new LocalImageStorage(path.join(state.mediaRoot, id))
    for (const s of shop.sites) {
      await control.$executeRaw`INSERT INTO site VALUES (${s.host}, ${s.key}, ${id}, true)`
      await db.$executeRaw`INSERT INTO vs11_site VALUES (${s.key}, ${s.name}, ${s.tagline}, ${s.colour}, ${s.whatsapp})`
    }
    for (const it of shop.items) {
      const p = await db.product.create({ data: { itemNumber: it.sku, productName: it.name, openingQuantity: it.qty, currentQuantity: it.qty, unitCostUsd: 5 } })
      for (const o of it.offers) {
        const img = await saveProductImage(await picture(...o.pic), media)
        await db.$executeRaw`INSERT INTO vs11_offer VALUES (${o.site}, ${p.id}, ${o.title}, ${o.price}, ${img.key}, ${o.sizes ?? null}, true)`
      }
    }
    await db.$disconnect()
  }
  for (const p of PEOPLE) await control.$executeRaw`INSERT INTO member VALUES (${p.username}, ${p.business}, ${p.role}, NULL)`
  for (const username of new Set(PEOPLE.map((p) => p.username))) {
    const token = secret()
    state.sessions[username] = token
    await control.$executeRaw`INSERT INTO session VALUES (${hashToken(token)}, ${username}, now() + interval '1 day')`
  }
  await control.$disconnect()
  await exec(ADMIN_URL, [`DROP DATABASE ${PREFIX}template`])
  await mkdir(DATA_DIR, { recursive: true })
  await writeFile(STATE_FILE, JSON.stringify(state, null, 2))
  await chmod(STATE_FILE, 0o600)
  return state
}
export const loadState = async (): Promise<State> => JSON.parse(await readFile(STATE_FILE, 'utf8'))
