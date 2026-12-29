// The server for real shops (server/vyra.ts), started as its own program on empty databases: set-up, two businesses, a stop
// and a start again with everything kept. Needs `GRACE_MULTI_BUSINESS=true npm run build` and Postgres on this machine.
import assert from 'node:assert'
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { after, before, test } from 'node:test'
import sharp from 'sharp'
import { openDb, picture } from './fixture'

const ROOT = path.resolve(__dirname, '../..'), ADMIN = process.env.VS11_ADMIN_URL ?? 'postgresql://grace:grace_ci_only@localhost:5432/postgres'
const DBS = ['vs11_spike_srv_a', 'vs11_spike_srv_b'], PORT = 4096
const url = (db: string, login = db, password = 'p'.repeat(24)) => { const u = new URL(ADMIN); u.pathname = `/${db}`; u.username = login; u.password = password; return u.toString() }
const A = { style: 'style.msasa.example', tech: 'tech.msasa.example', office: 'office.msasa.example' }, B = { main: 'jaca.example', office: 'office.jaca.example' }
let photos: string, env: NodeJS.ProcessEnv, server: ChildProcess, log = ''
type Reply = { status: number; text: string; cookie: string }
const call = (host: string, where: string, o: { body?: string | Buffer; type?: string; cookie?: string } = {}) => new Promise<Reply>((resolve, reject) => {
  const req = http.request({ host: '127.0.0.1', port: PORT, path: where, method: o.body ? 'POST' : 'GET', headers: { host, cookie: o.cookie ?? '', ...(o.body ? { origin: `https://${host}`, 'x-forwarded-proto': 'https', 'sec-fetch-site': 'same-origin', 'content-type': o.type ?? 'application/json', 'content-length': Buffer.byteLength(o.body) } : {}) } }, (res) => {
    const parts: Buffer[] = []; res.on('data', (d) => parts.push(d)).on('end', () => resolve({ status: res.statusCode!, text: Buffer.concat(parts).toString(), cookie: (res.headers['set-cookie']?.[0] ?? '').split(';')[0] }))
  }); req.on('error', reject).end(o.body)
})
const run = (file: string, more: Record<string, string> = {}) => { const r = spawnSync(process.execPath, ['--import', 'tsx', file], { cwd: ROOT, env: { ...env, ...more }, encoding: 'utf8' }); return { code: r.status, out: r.stdout + r.stderr } }
async function start() {
  server = spawn(process.execPath, ['--import', 'tsx', 'server/vyra.ts'], { cwd: ROOT, env }); server.stdout!.on('data', (d) => { log += d }); server.stderr!.on('data', (d) => { log += d })
  for (let i = 0; i < 100; i++) { if (await call('any', '/api/health').then((r) => r.status === 200, () => false)) return; await new Promise((r) => setTimeout(r, 200)) }
  throw new Error(`did not start: ${log}`)
}
const stop = () => new Promise<number | null>((r) => { if (server.exitCode !== null) return r(server.exitCode); server.once('exit', r); server.kill('SIGTERM') })
const signIn = async (host: string, password: string) => call(host, '/api/auth/login', { body: JSON.stringify({ username: 'owner', password }) })
const drop = async () => { const db = openDb(ADMIN); for (const d of DBS) await db.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${d} WITH (FORCE)`); for (const r of [...DBS, 'vs11_spike_srv_admin']) await db.$executeRawUnsafe(`DROP ROLE IF EXISTS ${r}`); await db.$disconnect() }

before(async () => {
  await drop(); await rm(path.join(ROOT, '.next/cache/fetch-cache'), { recursive: true, force: true })
  // A login like the one a cloud database gives: it may make databases and logins, and is no superuser.
  const db = openDb(ADMIN); await db.$executeRawUnsafe(`CREATE ROLE vs11_spike_srv_admin LOGIN CREATEDB CREATEROLE PASSWORD 'admin'`); await db.$disconnect()
  photos = await mkdtemp(path.join(os.tmpdir(), 'vyra-photos-'))
  const { DATABASE_URL: _a, DIRECT_URL: _b, ...clean } = process.env
  env = { ...clean, NODE_ENV: 'production', GRACE_ENV: 'test', GRACE_MULTI_BUSINESS: 'true', GRACE_IMAGE_STORAGE: 'local', PORT: String(PORT), NEXT_TELEMETRY_DISABLED: '1',
    JWT_SECRET: 'a'.repeat(40), LOVES_HASH_SECRET: 'b'.repeat(40), MARKETING_TOKEN_KEY: 'c'.repeat(40), VYRA_DB_MSASA: url(DBS[0]), VYRA_DB_JACA: url(DBS[1]),
    VYRA_DIRECTORY: JSON.stringify([{ id: 'msasa', name: 'Msasa Trading', office: A.office, websites: { style: A.style, tech: A.tech }, photos: path.join(photos, 'a') }, { id: 'jaca', name: 'Jacaranda', office: B.office, websites: { main: B.main }, photos: path.join(photos, 'b') }]) }
})
after(async () => { if (server) await stop(); await drop(); await rm(photos, { recursive: true, force: true }) })

test('a wrong setting stops the start with a reason, and shows no login', () => {
  for (const [more, why] of [[{ VYRA_DB_JACA: '' }, /VYRA_DB_JACA is missing/], [{ JWT_SECRET: 'short' }, /JWT_SECRET/], [{ GRACE_IMAGE_STORAGE: '' }, /GRACE_IMAGE_STORAGE/], [{ GRACE_MULTI_BUSINESS: 'false' }, /GRACE_MULTI_BUSINESS/]] as const) {
    const r = run('server/vyra.ts', more); assert.strictEqual(r.code, 1, r.out); assert.match(r.out, why); assert.doesNotMatch(r.out, /grace_ci_only/)
  }
})
test('each business gets its own database and login, which opens no other; a second run changes nothing', async () => {
  const make = () => run('server/new-database.ts', { VYRA_DB_ADMIN: url('postgres', 'vs11_spike_srv_admin', 'admin') })
  const first = make(); assert.strictEqual(first.code, 0, first.out); assert.match(first.out, /msasa: database made\njaca: database made/)
  const second = make(); assert.strictEqual(second.code, 0, second.out); assert.match(second.out, /msasa: has its database/)
  for (const [db, login] of [[DBS[1], DBS[0]], [DBS[0], DBS[1]]]) { const x = openDb(url(db, login)); await assert.rejects(x.$queryRaw`SELECT 1`); await x.$disconnect() }
  const wrong = run('server/new-database.ts', { VYRA_DB_ADMIN: url('postgres', DBS[0]), VYRA_DB_JACA: url('vs11_spike_srv_c', 'vs11_spike_srv_c') }); assert.strictEqual(wrong.code, 1); assert.doesNotMatch(wrong.out, /pppp/)
})
test('updates stop at the first database that fails, then finish; set-up runs once', () => {
  const bad = run('server/migrate.ts', { VYRA_DB_OWNER_MSASA: 'postgresql://nobody:x@localhost:1/none' }); assert.strictEqual(bad.code, 1); assert.match(bad.out, /msasa: FAILED\. Not started: jaca/)
  const good = run('server/migrate.ts'); assert.strictEqual(good.code, 0, good.out); assert.match(good.out, /jaca: up to date \(2 of 2\)/)
  const shop = (id: string, websites: object[], password: string) => run('server/new-shop.ts', { VYRA_SHOP: JSON.stringify({ id, owner: { username: 'owner', fullName: 'Tendai Moyo' }, websites }), VYRA_OWNER_PASSWORD: password })
  const two = [{ id: 'style', name: 'Msasa Style', sells: 'fashion' }, { id: 'tech', name: 'Msasa Tech', sells: 'other' }]
  assert.match(shop('msasa', two, 'short').out, /12 characters/); assert.match(shop('msasa', two.slice(1), 'first-owner-password').out, /style,tech/)
  const made = shop('msasa', two, 'first-owner-password'); assert.strictEqual(made.code, 0, made.out); assert.doesNotMatch(made.out, /first-owner-password/)
  const again = shop('msasa', two, 'another-owner-password'); assert.strictEqual(again.code, 0); assert.match(again.out, /already set up\. Nothing was changed/)
  assert.strictEqual(shop('jaca', [{ id: 'main', name: 'Jacaranda Menswear', sells: 'fashion' }], 'second-owner-password').code, 0)
})
test('empty shops open with their own names; unknown addresses show nothing', async () => {
  await start()
  assert.match((await call(A.style, '/')).text, /Msasa Style/); assert.match((await call(A.tech, '/')).text, /Msasa Tech/); assert.match((await call(B.main, '/')).text, /Jacaranda Menswear/)
  assert.doesNotMatch((await call(B.main, '/')).text, /Msasa|VYRA/)
  for (const host of ['other.example', 'localhost', '']) assert.strictEqual((await call(host, '/')).status, 404)
})
test('an owner tries a design at the real server: seen with the link only, and not by the other visitors', async () => {
  const owner = (await signIn(A.office, 'first-owner-password')).cookie, tech = /data-testid="shop-header"/
  const made = await call(A.office, '/api/website/sites/style/look', { cookie: owner, body: JSON.stringify({ design: 'technology' }) }); assert.strictEqual(made.status, 200, made.text)
  const link = new URL(JSON.parse(made.text).url); assert.strictEqual(link.host, A.style)
  const start = await call(A.style, link.pathname + link.search); assert.strictEqual(start.status, 303); assert.match(start.cookie, /^vyra_look=ey/)
  const mine = (await call(A.style, '/', { cookie: start.cookie })).text; assert.match(mine, tech); assert.match(mine, /Only you see this/)
  const other = (await call(A.style, '/')).text; assert.doesNotMatch(other, tech); assert.doesNotMatch(other, /Only you see this/)
  assert.strictEqual((await call(B.main, link.pathname + link.search)).cookie, 'vyra_look='); assert.doesNotMatch((await call(B.main, '/', { cookie: start.cookie })).text, tech)
})
test('an owner adds a product; after a stop and a start it is all still there, and only there', async () => {
  assert.strictEqual((await signIn(B.office, 'first-owner-password')).status, 401)
  const { status, cookie } = await signIn(A.office, 'first-owner-password'); assert.strictEqual(status, 200)
  const png = await sharp(await picture('phone', '#123456', '#ffffff')).png().toBuffer()
  const up = await call(A.office, '/api/upload', { cookie, type: 'multipart/form-data; boundary=xx', body: Buffer.concat([Buffer.from('--xx\r\ncontent-disposition: form-data; name="file"; filename="p.png"\r\ncontent-type: image/png\r\n\r\n'), png, Buffer.from('\r\n--xx--\r\n')]) })
  assert.strictEqual(up.status, 200, up.text); const picturePath = (JSON.parse(up.text) as { url: string }).url
  const add = await call(A.office, '/api/website/add-product', { cookie, body: JSON.stringify({ name: 'Kite 9', imageKeys: [`products/${picturePath.split('/').pop()}`], priceUsd: 199, quantity: 3, newCategory: 'Phones', websiteIds: ['tech'] }) })
  assert.strictEqual(add.status, 201, add.text); assert.match((await call(A.tech, '/api/public/products')).text, /Kite 9/)
  assert.strictEqual(await stop(), 0, log)
  await rm(path.join(ROOT, '.next/cache/fetch-cache'), { recursive: true, force: true }); await start()
  assert.match((await call(A.tech, '/api/public/products')).text, /Kite 9/); assert.strictEqual((await call(A.office, '/api/products', { cookie })).status, 200, 'still signed in')
  assert.strictEqual((await call(A.office, picturePath, { cookie })).status, 200, 'the photo is kept')
  for (const host of [A.style, B.main]) assert.doesNotMatch((await call(host, '/api/public/products')).text, /Kite 9/)
  assert.strictEqual((await call(B.office, '/api/products', { cookie })).status, 401)
})
test('one business\'s database going away does not stop the other', async () => {
  const db = openDb(ADMIN); await db.$executeRawUnsafe(`DROP DATABASE ${DBS[1]} WITH (FORCE)`); await db.$disconnect()
  const gone = await call(B.main, '/'); assert.strictEqual(gone.status, 503); assert.match(gone.text, /not available right now/)
  assert.strictEqual((await call(A.style, '/')).status, 200); assert.doesNotMatch(log, /grace_ci_only/)
})
