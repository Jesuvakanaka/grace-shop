// The server for real shops (server/vyra.ts), started as its own program on empty databases: set-up, two businesses, a stop
// and a start again with everything kept. Needs `GRACE_MULTI_BUSINESS=true npm run build` and Postgres on this machine.
import assert from 'node:assert'
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { access, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { hashSync } from 'bcryptjs'
import sharp from 'sharp'
import { codeAt, newSecret, stepAt } from '../../src/lib/one-time-code'
import { openDb, picture } from './fixture'

const ROOT = path.resolve(__dirname, '../..'), ADMIN = process.env.VS11_ADMIN_URL ?? 'postgresql://grace:grace_ci_only@localhost:5432/postgres'
const DBS = ['vs11_spike_srv_a', 'vs11_spike_srv_b', 'vs11_spike_srv_t'], PORT = 4096
const url = (db: string, login = db, password = 'p'.repeat(24)) => { const u = new URL(ADMIN); u.pathname = `/${db}`; u.username = login; u.password = password; return u.toString() }
const A = { style: 'style.msasa.example', tech: 'tech.msasa.example', office: 'office.msasa.example' }, B = { main: 'jaca.example', office: 'office.jaca.example' }
const T = { office: 'office.tino.example', shop: 'tino.example', second: 'phones.tino.example' }
/** A business that begins with no website. */
const tino = (websites: Record<string, string> = {}) => ({ id: 'tino', name: 'Tino Studio', office: T.office, websites, photos: path.join(photos, 't') })
let photos: string, env: NodeJS.ProcessEnv, server: ChildProcess, log = ''
type Reply = { status: number; text: string; cookie: string; bytes: Buffer }
const call = (host: string, where: string, o: { body?: string | Buffer; type?: string; cookie?: string } = {}) => new Promise<Reply>((resolve, reject) => {
  const req = http.request({ host: '127.0.0.1', port: PORT, path: where, method: o.body ? 'POST' : 'GET', headers: { host, cookie: o.cookie ?? '', ...(o.body ? { origin: `https://${host}`, 'x-forwarded-proto': 'https', 'sec-fetch-site': 'same-origin', 'content-type': o.type ?? 'application/json', 'content-length': Buffer.byteLength(o.body) } : {}) } }, (res) => {
    const parts: Buffer[] = []; res.on('data', (d) => parts.push(d)).on('end', () => resolve({ status: res.statusCode!, text: Buffer.concat(parts).toString(), bytes: Buffer.concat(parts), cookie: (res.headers['set-cookie']?.[0] ?? '').split(';')[0] }))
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
    JWT_SECRET: 'a'.repeat(40), LOVES_HASH_SECRET: 'b'.repeat(40), MARKETING_TOKEN_KEY: 'c'.repeat(40), VYRA_DB_MSASA: url(DBS[0]), VYRA_DB_JACA: url(DBS[1]), VYRA_DB_TINO: url(DBS[2]), VYRA_SAMPLE_AI: 'true', OPENAI_API_KEY: '', ANTHROPIC_API_KEY: '',
    VYRA_DIRECTORY: JSON.stringify([{ id: 'msasa', name: 'Msasa Trading', office: A.office, websites: { style: A.style, tech: A.tech }, photos: path.join(photos, 'a') }, { id: 'jaca', name: 'Jacaranda', office: B.office, websites: { main: B.main }, photos: path.join(photos, 'b') }, tino()]) }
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
  const bad = run('server/migrate.ts', { VYRA_DB_OWNER_MSASA: 'postgresql://nobody:x@localhost:1/none' }); assert.strictEqual(bad.code, 1); assert.match(bad.out, /msasa: FAILED\. Not started: jaca, tino/)
  const more = run('server/migrate.ts', { VYRA_DB_JACA: `${url(DBS[1])}${url(DBS[1]).includes('?') ? '&' : '?'}connection_limit=3` }); assert.strictEqual(more.code, 1); assert.match(more.out, /may not set its own connection_limit/); assert.doesNotMatch(more.out, /pppp|up to date/)
  const good = run('server/migrate.ts'); assert.strictEqual(good.code, 0, good.out); assert.match(good.out, /jaca: up to date \(2 of 3\)/)
  const shop = (id: string, websites: object[], password: string) => run('server/new-shop.ts', { VYRA_SHOP: JSON.stringify({ id, owner: { username: 'owner', fullName: 'Tendai Moyo' }, websites }), VYRA_OWNER_PASSWORD: password })
  const two = [{ id: 'style', name: 'Msasa Style', sells: 'fashion' }, { id: 'tech', name: 'Msasa Tech', sells: 'other' }]
  assert.match(shop('msasa', two, 'short').out, /12 characters/); assert.match(shop('msasa', two.slice(1), 'first-owner-password').out, /style,tech/)
  const made = shop('msasa', two, 'first-owner-password'); assert.strictEqual(made.code, 0, made.out); assert.doesNotMatch(made.out, /first-owner-password/)
  const again = shop('msasa', two, 'another-owner-password'); assert.strictEqual(again.code, 0); assert.match(again.out, /already set up\. Nothing was changed/)
  assert.match(shop('tino', [{ id: 'x', name: 'X', sells: 'other' }], 'third-owner-password').out, /VYRA_DIRECTORY: none/); assert.match(shop('tino', [], 'third-owner-password').out, /ready, with 0 website/)
  assert.strictEqual(shop('jaca', [{ id: 'main', name: 'Jacaranda Menswear', sells: 'fashion' }], 'second-owner-password').code, 0)
})
const run2 = (file: string, ...args: string[]) => { const r = spawnSync(process.execPath, ['--import', 'tsx', file, ...args], { cwd: ROOT, env, encoding: 'utf8' }); return r.stdout + r.stderr }
/** As if every owner had opened their websites. The way to open one is tested in real-app.test.ts. */
async function openAll() { for (const name of DBS) { const db = openDb(url(name)); await db.website.updateMany({ where: { openedAt: null }, data: { openedAt: new Date() } }); await db.$disconnect() } }
test('empty shops open with their own names; unknown addresses show nothing', async () => {
  await start()
  // New websites are private, and their trial starts when the owner opens them, not by a script.
  for (const h of [A.style, A.tech, B.main]) { const r = await call(h, '/'); assert.strictEqual(r.status, 503); assert.match(r.text, /opens soon/) }
  const plans = (...args: string[]) => run2('server/plans.ts', ...args); assert.match(plans('list'), /msasa style: PRIVATE for 0 day\(s\) \|/); assert.match(plans('jaca', 'main', 'trial', 'vyra'), /starts by itself when the owner opens it/)
  await openAll()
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
test('the Studio without a website: photos survive a stop, nothing is made or paid twice, and a website later shows the same products', async () => {
  const db = openDb(url(DBS[2])), signedIn = async () => (await signIn(T.office, 'third-owner-password')).cookie
  assert.match(run('server/studio-credits.ts').out, /Use:/)
  const pay = spawnSync(process.execPath, ['--import', 'tsx', 'server/studio-credits.ts', 'tino', 'fund', '200', 'pay-1', 'vyra'], { cwd: ROOT, env, encoding: 'utf8' }); assert.match(pay.stdout, /200 credits/, pay.stderr)
  let cookie = await signedIn()
  assert.strictEqual((await call(T.office, '/website/sites', { cookie })).status, 200); assert.deepStrictEqual(JSON.parse((await call(T.office, '/api/website/sites', { cookie })).text).sites, [])
  const photo = async (colour: string) => sharp(await picture('phone', colour, '#ffffff')).png().toBuffer()
  const ask = async (png: Buffer) => { const field = (n: string, v: string) => `--xx\r\ncontent-disposition: form-data; name="${n}"\r\n\r\n${v}\r\n`
    const r = await call(T.office, '/api/capture', { cookie, type: 'multipart/form-data; boundary=xx', body: Buffer.concat([Buffer.from(field('imageMode', 'AI') + field('subject', 'PRODUCT') + field('sellingPriceUsd', '99') + field('quantity', '2') + '--xx\r\ncontent-disposition: form-data; name="reference"; filename="p.png"\r\ncontent-type: image/png\r\n\r\n'), png, Buffer.from('\r\n--xx--\r\n')]) })
    return r }
  const send = async (png: Buffer) => { const r = await ask(png); assert.strictEqual(r.status, 201, r.text); return JSON.parse(r.text).draft.id as number }
  // ZP-1667: credits alone start nothing; the owner agrees first, to the words and the price on the screen.
  const mine = async (body?: object) => JSON.parse((await call(T.office, '/api/studio/credits', body ? { cookie, body: JSON.stringify(body) } : { cookie })).text)
  const early = await ask(await photo('#010203')); assert.strictEqual(early.status, 409); assert.match(early.text, /owner has to agree/)
  const { agreement } = (await mine()).balance; assert.strictEqual((await mine({ action: 'agree', version: agreement.version, price: agreement.price })).balance.agreement, null)
  // Asking for credits adds none.
  const asked = (await mine({ action: 'ask', credits: 500 })).balance; assert.deepStrictEqual([asked.available, asked.request.credits, asked.request.usd], [200, 500, 5])
  assert.strictEqual((await mine({ action: 'take-back' })).balance.request, null)
  // The first answer is lost, so the owner sends the same photos again, twice at once.
  const png = await photo('#225588'), first = await send(png); assert.deepStrictEqual(await Promise.all([send(png), send(png)]), [first, first])
  const second = await send(await photo('#aa3322')); assert.notStrictEqual(second, first)
  const step = async (id: number) => { const r = await call(T.office, `/api/capture/${id}/run`, { cookie, body: '{}' }); assert.strictEqual(r.status, 200, r.text); return JSON.parse(r.text).draft as { status: string; busy: boolean; error: string | null } }
  await step(first); await step(first)
  // The machine goes away in the middle of a photo.
  server.kill('SIGKILL'); await new Promise((r) => server.once('exit', r)); await db.captureDraft.update({ where: { id: first }, data: { busySince: new Date() } })
  await start(); cookie = await signedIn()
  assert.strictEqual((await step(first)).busy, true, 'it may still be running, so it is not started again yet')
  await db.captureDraft.update({ where: { id: first }, data: { busySince: new Date(Date.now() - 7 * 60_000) } })
  for (const id of [first, second]) { let d = await step(id); for (let i = 0; i < 4 && d.status !== 'READY'; i++) d = await step(id); assert.strictEqual(d.status, 'READY', d.error ?? '') }
  const approve = (id: number) => call(T.office, `/api/capture/${id}/approve`, { cookie, body: '{"publish":false,"looked":true}' })
  const [one, again] = await Promise.all([approve(first), approve(first)]); assert.deepStrictEqual([one.status, again.status].sort(), [200, 400]); assert.strictEqual((await approve(second)).status, 200)
  assert.strictEqual(await db.product.count(), 2); assert.deepStrictEqual(await db.studioAccount.findUnique({ where: { id: 1 }, select: { available: true, held: true } }), { available: 40, held: 0 })
  // Everything finished, in one file; nobody else gets it.
  const zip = await call(T.office, '/api/studio/archive', { cookie }); assert.strictEqual(zip.status, 200); const file = path.join(photos, 'all.zip'); await writeFile(file, zip.bytes)
  const inside = spawnSync('python3', ['-I', '-c', 'import sys,zipfile;z=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None;print("\\n".join(z.namelist()));print(z.read("products.csv").decode("utf-8-sig"))', file], { encoding: 'utf8' }); assert.strictEqual(inside.status, 0, inside.stderr)
  assert.strictEqual(inside.stdout.match(/^\d{4}-sample-product\/\d\.jpg$/gm)?.length, 6, inside.stdout); assert.match(inside.stdout, /Folder,Name,Description,Price USD/)
  for (const c of ['', (await signIn(A.office, 'first-owner-password')).cookie]) assert.strictEqual((await call(T.office, '/api/studio/archive', { cookie: c })).status, 401)
  // A website is added: the same two products, shown only when the owner says so.
  const directory = (websites: Record<string, string>) => { env.VYRA_DIRECTORY = JSON.stringify([...(JSON.parse(env.VYRA_DIRECTORY!) as { id: string }[]).filter((b) => b.id !== 'tino'), tino(websites)]) }
  const website = (w: object) => spawnSync(process.execPath, ['--import', 'tsx', 'server/new-website.ts', 'tino', JSON.stringify(w)], { cwd: ROOT, env, encoding: 'utf8' })
  const main = { id: 'main', name: 'Tino Phones', sells: 'other' }; assert.match(website(main).stderr, /no address/)
  await stop(); directory({ main: T.shop }); assert.match(website(main).stdout, /Tino Phones is made/); assert.match(website(main).stdout, /has this website already/)
  await start(); cookie = await signedIn(); assert.strictEqual((await call(T.shop, '/')).status, 503); await openAll(); assert.match((await call(T.shop, '/')).text, /Tino Phones/); assert.doesNotMatch((await call(T.shop, '/api/public/products')).text, /Sample product/)
  const id = (await db.product.findFirstOrThrow({ orderBy: { id: 'asc' } })).id, at = `/api/website/edit-product/${id}`
  const put = (body: object) => new Promise<number>((resolve, reject) => { const b = JSON.stringify(body); http.request({ host: '127.0.0.1', port: PORT, path: at, method: 'PUT', headers: { host: T.office, cookie, origin: `https://${T.office}`, 'x-forwarded-proto': 'https', 'sec-fetch-site': 'same-origin', 'content-type': 'application/json', 'content-length': Buffer.byteLength(b) } }, (res) => { res.resume().on('end', () => resolve(res.statusCode!)) }).on('error', reject).end(b) })
  const p = JSON.parse((await call(T.office, at, { cookie })).text).product
  assert.strictEqual(await put({ name: p.name, imageKeys: p.imageKeys, priceUsd: p.priceUsd, hidePrice: false, quantity: p.quantity, stockWas: p.quantity, offersWas: p.offersWas, categoryId: null, newCategory: 'Phones', websiteIds: ['main'] }), 200)
  const shown = async (host: string) => ((await call(host, '/api/public/products')).text.match(/"name":"Sample product"/g) ?? []).length
  assert.strictEqual(await shown(T.shop), 1)
  // A second website: the first shows what it did, the new one starts empty.
  await stop(); directory({ main: T.shop, two: T.second }); assert.match(website({ id: 'two', name: 'Tino Wear', sells: 'fashion' }).stdout, /first website keeps its 1 product/)
  await rm(path.join(ROOT, '.next/cache/fetch-cache'), { recursive: true, force: true }); await start(); assert.strictEqual((await call(T.second, '/')).status, 503); await openAll(); assert.deepStrictEqual([await shown(T.shop), await shown(T.second)], [1, 0]); assert.match((await call(T.second, '/')).text, /Tino Wear/)
  await db.$disconnect()
})
test('Vyra writes down payments and trials: a late website goes offline and comes back, the others stay', async () => {
  const plan = (...args: string[]) => { const r = spawnSync(process.execPath, ['--import', 'tsx', 'server/plans.ts', ...args], { cwd: ROOT, env, encoding: 'utf8' }); assert.doesNotMatch(r.stdout + r.stderr, /pppp/); return { code: r.status, out: r.stdout + r.stderr } }
  const day = (n: number) => new Date(Date.now() + 2 * 3600_000 + n * 86_400_000).toISOString().slice(0, 10), status = async () => [(await call(A.style, '/')).status, (await call(A.tech, '/')).status, (await call(B.main, '/')).status]
  assert.match(plan('msasa', 'style', 'paid', day(30)).out, /^Use:/); assert.match(plan('msasa', 'main', 'trial', 'vyra').out, /no website main/); assert.match(plan('msasa', 'style', 'paid', '31-01-2027', 'P-1', 'USD 30.00', 'vyra').out, /2027-01-31/)
  const first = plan('msasa', 'style', 'paid', day(30), 'P-1', 'USD 30.00', 'vyra'); assert.strictEqual(first.code, 0, first.out); assert.match(first.out, new RegExp(`online \\| paid until ${day(30)}`)); assert.strictEqual(plan('msasa', 'style', 'paid', day(30), 'P-1', 'USD 30.00', 'vyra').code, 0)
  assert.match(plan('jaca', 'main', 'trial', 'vyra').out, new RegExp(`trial until ${day(13)}`)); assert.match(plan('jaca', 'main', 'trial', 'vyra').out, /had its free trial/)
  const db = openDb(url(DBS[0])); assert.strictEqual(await db.servicePlanChange.count(), 1)
  await db.servicePlan.update({ where: { service: 'website:style' }, data: { paidUntil: new Date(day(-9)) } }); assert.deepStrictEqual(await status(), [503, 200, 200]); assert.match((await call(A.style, '/')).text, /Msasa Style.*closed for now/)
  assert.match(plan('price', 'plus', '12', 'second').out, /USD 252\.00 for 12/); assert.match(plan('msasa', 'style', 'plan', 'gold', 'vyra').out, /essential, plus or premium/); assert.match(plan('msasa', 'style', 'plan', 'plus', 'vyra').out, /OFFLINE.*Plus/)
  const list = plan('list').out; assert.match(list, /msasa style: OFFLINE \| .* \| day 9/); assert.match(list, /msasa tech: online, no end date/); assert.match(list, /jaca main: online \| trial/)
  assert.strictEqual((await signIn(A.office, 'first-owner-password')).status, 200)
  assert.match(plan('msasa', 'style', 'extend', day(3), 'Payment is being looked into', 'vyra').out, /online/); assert.deepStrictEqual(await status(), [200, 200, 200]); await db.$disconnect()
})
test('Vyra sees whom to write to, with the words ready; what is sent leaves the list, what failed stays', async () => {
  const msg = (...args: string[]) => { const r = spawnSync(process.execPath, ['--import', 'tsx', 'server/messages.ts', ...args], { cwd: ROOT, env, encoding: 'utf8' }); assert.doesNotMatch(r.stdout + r.stderr, /pppp|first-owner/); return { code: r.status, out: r.stdout + r.stderr } }
  const db = openDb(url(DBS[0])), day = (n: number) => new Date(new Date(Date.now() + 2 * 3600_000 + n * 86_400_000).toISOString().slice(0, 10))
  await db.servicePlan.update({ where: { service: 'website:style' }, data: { paidUntil: day(-3) } })
  const list = msg('list'); assert.strictEqual(list.code, 0, list.out); assert.match(list.out, /Msasa Style: payment is late/); assert.match(list.out, /NO NUMBER/)
  const id = /(msasa-\d+) \|(?:(?!msasa-\d)[\s\S])*payment is late/.exec(list.out)![1]
  await db.user.updateMany({ where: { role: 'OWNER' }, data: { phone: '+263775550199' } }); assert.match(msg('list').out, /https:\/\/wa\.me\/263775550199\?text=Hello/)
  assert.match(msg(id.replace('msasa', 'jaca').replace(/\d+$/, '99999'), 'sent', 'vyra').out, /no such message/); assert.match(msg(id, 'failed', 'vyra').out, /^Use:/); assert.match(msg('tina-1', 'sent', 'vyra').out, /^Use:/)
  for (let i = 0; i < 3; i++) assert.strictEqual(msg(id, 'failed', 'Number is off', 'vyra').code, 0)
  assert.match(msg('list').out, /CALL THE OWNER: failed 3 time\(s\), last: Number is off \(vyra\)/)
  assert.strictEqual(msg(id, 'sent', 'vyra').code, 0); assert.strictEqual(msg(id, 'sent', 'other').code, 0); assert.doesNotMatch(msg('list').out, new RegExp(`${id} `)); assert.match(msg(id, 'failed', 'x', 'vyra').out, /written down as sent/)
  assert.strictEqual((await db.ownerMessage.findUniqueOrThrow({ where: { id: Number(id.split('-')[1]) } })).sentBy, 'vyra')
  // Paid in the meantime: the reminder is not sent any more.
  await db.ownerMessage.updateMany({ data: { sentAt: null, sentBy: null } }); await db.servicePlan.update({ where: { service: 'website:style' }, data: { paidUntil: day(30) } }); assert.doesNotMatch(msg('list').out, /payment is late/)
  await db.user.updateMany({ where: { role: 'OWNER' }, data: { phone: null } }); await db.$disconnect()
})
test('an owner who lost the password gets a link from Vyra; it opens only their own business', async () => {
  const link = (...args: string[]) => { const r = spawnSync(process.execPath, ['--import', 'tsx', 'server/new-login.ts', ...args], { cwd: ROOT, env, encoding: 'utf8' }); assert.doesNotMatch(r.stdout + r.stderr, /pppp/); return { code: r.status, out: r.stdout + r.stderr } }
  const before = await signIn(T.office, 'third-owner-password'); assert.strictEqual(before.status, 200)
  assert.match(link('tino').out, /^Use:/); assert.match(link('tino', 'nobody', '0775550031', 'vyra').out, /nobody with that sign-in name/)
  const db = openDb(url(DBS[2])), username = (await db.user.findFirstOrThrow({ where: { role: 'OWNER' } })).username, made = link('tino', username, '077 555 0031', 'Vyra desk'); assert.strictEqual(made.code, 0, made.out); assert.match(made.out, /\+263775550031/)
  const token = new RegExp(`https://${T.office}/join#([\\w-]{32})`).exec(made.out)![1], join = (host: string) => call(host, '/api/auth/join', { body: JSON.stringify({ token, phone: '0775550031', password: 'third-owner-password' }) })
  assert.strictEqual((await join(A.office)).status, 404); await db.$executeRaw`SELECT pg_sleep(1.1)`; assert.strictEqual((await join(T.office)).status, 200); assert.strictEqual((await join(T.office)).status, 404)
  assert.strictEqual((await call(T.office, '/api/auth/session', { cookie: before.cookie })).status, 401); assert.strictEqual((await signIn(T.office, 'third-owner-password')).status, 200)
  assert.deepStrictEqual((await db.teamChange.findMany({ orderBy: { id: 'asc' } })).map((c) => c.kind), ['NEW_LINK', 'NEW_PASSWORD']); await db.$disconnect()
})
test('a real server opens nothing for an owner without the second step; a copy with made-up data does', async () => {
  const STEP = '/api/auth/second-step', db = openDb(url(DBS[1])), owner = await db.user.findFirstOrThrow({ where: { role: 'OWNER' } }), password = 'p'.repeat(24)
  await db.user.update({ where: { id: owner.id }, data: { password: hashSync(password, 4) } })
  const sign = (code?: string) => call(B.office, '/api/auth/login', { body: JSON.stringify({ username: owner.username, password, ...(code ? { code } : {}) }) })
  const waived = await sign(); assert.strictEqual((await call(B.office, '/api/products', { cookie: waived.cookie })).status, 200); assert.doesNotMatch(waived.text, /needSecondStep/)
  await stop(); env.GRACE_ENV = 'uat'; await start()
  try {
    // Somebody signed in from before the rule is held too: it is looked at on every request.
    const { cookie, text } = await sign(); assert.match(text, /"needSecondStep":true/); assert.match((await call(B.office, '/api/auth/session', { cookie })).text, /"needSecondStep":true/)
    for (const c of [cookie, waived.cookie]) for (const where of ['/api/products', '/api/dashboard', '/api/business/plan', '/api/business/export', '/api/business/team', '/api/website/sites']) { const r = await call(B.office, where, { cookie: c }); assert.strictEqual(r.status, 403, where); assert.match(r.text, /needSecondStep/) }
    assert.strictEqual((await call(B.main, '/')).status, 200, 'the customers notice nothing')
    const post = (json: object, c = cookie) => call(B.office, STEP, { cookie: c, body: JSON.stringify(json) }); assert.match((await call(B.office, STEP, { cookie })).text, /"on":false,"spare":0,"required":true/)
    const { secret } = JSON.parse((await post({ action: 'start', password })).text), on = await post({ action: 'on', code: codeAt(secret, stepAt(Date.now())) }); assert.strictEqual(on.status, 200, on.text)
    assert.strictEqual((await call(B.office, '/api/products', { cookie: on.cookie })).status, 200); assert.strictEqual((await sign()).status, 401); assert.strictEqual((await sign(codeAt(secret, stepAt(Date.now()) + 1))).status, 200)
    // Another phone: turning it off closes the shop for the owner until the new one is on.
    assert.strictEqual((await post({ action: 'off', password, code: JSON.parse(on.text).codes[0] }, on.cookie)).status, 200); assert.strictEqual((await call(B.office, '/api/products', { cookie: on.cookie })).status, 403)
    // A helper is not asked for it.
    const helper = await db.user.create({ data: { username: 'helper-no-code', fullName: 'Helper', role: 'VIEWER', password: hashSync(password, 4) } })
    const h = await call(B.office, '/api/auth/login', { body: JSON.stringify({ username: helper.username, password }) }); assert.strictEqual((await call(B.office, '/api/products', { cookie: h.cookie })).status, 200); await db.user.delete({ where: { id: helper.id } })
  } finally { await stop(); env.GRACE_ENV = 'test'; await start(); await db.user.update({ where: { id: owner.id }, data: { password: owner.password, codeSecret: null, codeFrom: null, codeLast: 0, spareCodes: [], sessionsFrom: null } }); await db.$disconnect() }
})
test('the nightly work is done for every business with its own data and photos; one that fails or hangs stops nobody', async () => {
  const [a, b] = [openDb(url(DBS[0])), openDb(url(DBS[1]))], at = (days: number) => new Date(Date.now() - days * 86_400_000), day = (d: Date) => new Date(new Date(d.getTime() + 2 * 3600_000).toISOString().slice(0, 10))
  const night = (more: Record<string, string> = {}, ...args: string[]) => { const r = spawnSync(process.execPath, ['--import', 'tsx', 'server/nightly.ts', ...args], { cwd: ROOT, env: { ...env, ...more }, encoding: 'utf8' }); assert.doesNotMatch(r.stdout + r.stderr, /pppp/); return { code: r.status, out: r.stdout + r.stderr } }
  const visit = (days: number, websiteId: string | null, page = '/') => ({ eventId: randomUUID(), visitId: randomUUID(), deviceId: randomUUID(), type: 'visit_start', occurredAt: at(days), day: day(at(days)), page, websiteId, props: { deviceClass: 'phone', source: 'direct' } })
  const seen = async (db: typeof a) => (await db.analyticsDailyVisits.findUnique({ where: { day: day(at(1)) } }))?.visits ?? 0
  await a.analyticsEvent.createMany({ data: [visit(100, 'style'), visit(1, 'style'), visit(1, 'style'), visit(1, 'tech')] }); await b.analyticsEvent.createMany({ data: [visit(100, null), visit(1, null)] })
  // The same photo names at both businesses. At the first, the links have ended; one of the photos is also a website's logo. At the second, the link still works.
  const [unused, logo] = ['d', 'e'].map((c) => `products/${c.repeat(32)}.webp`), file = (shop: string, key: string) => path.join(photos, shop, key), there = (shop: string, key: string) => access(file(shop, key)).then(() => true, () => false)
  for (const shop of ['a', 'b']) for (const key of [unused, logo]) { await mkdir(path.dirname(file(shop, key)), { recursive: true }); await writeFile(file(shop, key), 'x') }
  const invite = (db: typeof a, key: string, days: number) => db.reviewInvite.create({ data: { tokenHash: createHash('sha256').update(key).digest('hex'), shopOnly: true, expiresAt: at(days), photoKey: key, createdBy: 'test' } })
  await invite(a, unused, 1); await invite(a, logo, 1); await invite(b, unused, -5); const was = (await a.website.findUniqueOrThrow({ where: { id: 'style' } })).logoKey; await a.website.update({ where: { id: 'style' }, data: { logoKey: logo } })

  // The first business cannot be reached: the others are done, and nothing of the first is touched.
  const down = night({ VYRA_DB_MSASA: url(DBS[0], DBS[0], 'x'.repeat(24)) }); assert.strictEqual(down.code, 1, down.out); assert.match(down.out, /Done: 2 of 3\. FAILED: msasa\./); assert.match(down.out, /msasa analytics-rollup failed/)
  assert.deepStrictEqual([await seen(a), await seen(b)], [0, 1]); assert.strictEqual(await a.analyticsEvent.count({ where: { day: day(at(100)) } }), 1); assert.strictEqual(await b.analyticsEvent.count({ where: { day: day(at(100)) } }), 0)
  assert.deepStrictEqual([await there('a', unused), await there('b', unused)], [true, true])

  // The first hangs: something holds its settings. It is left after the time limit, and the others still get their turn.
  const slow = await a.$transaction(async (tx) => { await tx.$executeRaw`SELECT 1 FROM "SiteSettings" FOR UPDATE`; await tx.$executeRaw`LOCK TABLE "AnalyticsDailyVisits" IN ACCESS EXCLUSIVE MODE`; return new Promise<{ code: number | null; out: string }>((resolve) => { const c = spawn(process.execPath, ['--import', 'tsx', 'server/nightly.ts'], { cwd: ROOT, env: { ...env, VYRA_NIGHTLY_SECONDS: '3' } }); let out = ''; c.stdout.on('data', (d) => { out += d }); c.stderr.on('data', (d) => { out += d }); c.on('exit', (code) => resolve({ code, out })) }) }, { timeout: 60_000 })
  assert.strictEqual(slow.code, 1, slow.out); assert.match(slow.out, /msasa took longer than 3 seconds and was left/); assert.match(slow.out, /Done: 2 of 3\. FAILED: msasa\./)

  const good = night(); assert.strictEqual(good.code, 0, good.out); assert.match(good.out, /Done: 3 of 3\.$/m); assert.doesNotMatch(good.out, /Kite 9|products\//)
  assert.deepStrictEqual([await seen(a), await seen(b)], [3, 1]); assert.strictEqual(await a.analyticsEvent.count({ where: { day: day(at(100)) } }), 0); assert.strictEqual(await a.analyticsEvent.count({ where: { day: day(at(1)) } }), 3, 'details younger than 90 days stay')
  assert.deepStrictEqual([await there('a', unused), await there('a', logo), await there('b', unused), await there('b', logo)], [false, true, true, true])
  assert.strictEqual(await a.reviewInvite.count({ where: { photoKey: { not: null } } }), 0); assert.strictEqual(await b.reviewInvite.count({ where: { photoKey: unused } }), 1)
  // Again, for one business and for a day that was missed.
  assert.strictEqual(night({}, 'msasa').code, 0); assert.strictEqual(await seen(a), 3); const missed = day(at(1)).toISOString().slice(0, 10); await b.analyticsDailyVisits.deleteMany()
  const one = night({}, 'jaca', '--date', missed); assert.strictEqual(one.code, 0, one.out); assert.match(one.out, /Done: 1 of 1/); assert.doesNotMatch(one.out, /msasa/); assert.strictEqual(await seen(b), 1)
  assert.match(night({}, 'nobody').out, /no business nobody/); assert.match(night({}, '--date', '2020-01-01').out, /older than 90 days/); assert.match(night({ GRACE_IMAGE_STORAGE: '' }).out, /GRACE_IMAGE_STORAGE/)
  await a.website.update({ where: { id: 'style' }, data: { logoKey: was } }); await a.reviewInvite.deleteMany(); await b.reviewInvite.deleteMany(); await rm(file('a', logo)); for (const key of [unused, logo]) await rm(file('b', key)); await a.$disconnect(); await b.$disconnect()
})
test('Vyra comes in only while the owner allows it, sees no customer, and every change is written down', async () => {
  const HELP = '/api/business/help', secret = newSecret(), staff = (list: object[]) => JSON.stringify(list), rudo = { name: 'rudo', fullName: 'Rudo Example', password: hashSync('q'.repeat(20), 4), code: secret }
  const a = openDb(url(DBS[0])), b = openDb(url(DBS[1])), owner = (await signIn(A.office, 'first-owner-password')).cookie, password = 'first-owner-password'
  // Nobody of Vyra is on the list: nobody comes in.
  // VS11_UNLUCKY_SECOND=1 starts this part two seconds before a code's 30 seconds end, the moment at which it failed once in four runs.
  if (process.env.VS11_UNLUCKY_SECOND) await new Promise((r) => setTimeout(r, (30_000 - (Date.now() % 30_000) + 28_000) % 30_000))
  // A code is good for its own 30 seconds, the 30 before and the 30 after, and only once. The server stops and starts in this
  // test, so a code counted from the test's first moment can be too old by the time it is used: each one is taken from the clock.
  let step = stepAt(Date.now()) - 1; const code = () => { step = Math.max(step, stepAt(Date.now()) - 1); return codeAt(secret, step++) }
  const comeIn = (o: object = {}, host = A.office) => call(host, '/api/auth/help', { body: JSON.stringify({ name: 'rudo', password: 'q'.repeat(20), reason: 'Looking at the price', code: codeAt(secret, stepAt(Date.now())), ...o }) })
  assert.strictEqual((await comeIn()).status, 401); assert.strictEqual((await call(A.office, '/vyra-help')).status, 200); assert.strictEqual((await call(A.style, '/vyra-help')).status, 404)
  await stop(); env.VYRA_STAFF = staff([rudo]); await start()
  const ask = (o: object, cookie = owner, host = A.office) => call(host, HELP, { cookie, body: JSON.stringify({ action: 'open', reason: 'My price does not show', hours: 1, password, ...o }) })
  const as = (cookie: string, method: string, where: string, body?: object, host = A.office) => new Promise<{ status: number; text: string }>((resolve, reject) => { const sent = body ? JSON.stringify(body) : ''; http.request({ host: '127.0.0.1', port: PORT, path: where, method, headers: { host, cookie, origin: `https://${host}`, 'x-forwarded-proto': 'https', 'sec-fetch-site': 'same-origin', ...(body ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(sent) } : {}) } }, (res) => { let text = ''; res.on('data', (d) => { text += d }).on('end', () => resolve({ status: res.statusCode!, text })) }).on('error', reject).end(sent) })

  // The owner has not allowed it, or typed a wrong password: no.
  const closed = await comeIn({ code: code() }); assert.strictEqual(closed.status, 403, closed.text); assert.match(closed.text, /has not opened this shop/); assert.strictEqual(closed.cookie, '')
  assert.match((await ask({ password: 'not it' })).text, /password is not right/); assert.match((await ask({ reason: '' })).text, /what you need help with/); assert.match((await ask({ hours: 500 })).text, /how long/); assert.strictEqual(await a.supportAccess.count(), 0)
  const opened = await ask({}); assert.strictEqual(opened.status, 200, opened.text); assert.strictEqual(JSON.parse(opened.text).list[0].mayChange, false, 'only looking, unless the owner ticks more')
  // Name, password and code are all needed; a code works once.
  const good = code(); for (const wrong of [{ password: 'x' }, { code: '000000' }, { name: 'owner', password }]) assert.strictEqual((await comeIn({ code: good, ...wrong })).status, 401)
  assert.match((await comeIn({ code: good, reason: ' ' })).text, /why you come in/)
  const visit = await comeIn({ code: good }); assert.strictEqual(visit.status, 200, visit.text); const cookie = visit.cookie; assert.strictEqual((await comeIn({ code: good })).status, 401, 'the same code again')
  assert.match((await as(cookie, 'GET', '/api/auth/session')).text, /"role":"HELP_LOOK".*"helpUntil"/); assert.strictEqual(await a.user.count({ where: { username: { contains: 'rudo' } } }), 0)
  // Not at another business, and not as a person of this one.
  assert.strictEqual((await as(cookie, 'GET', '/api/products', undefined, B.office)).status, 401)

  const product = await a.product.findFirstOrThrow({ where: { productName: 'Kite 9' } }), edit = `/api/website/edit-product/${product.id}`, site = '/api/website/sites/tech'
  for (const where of ['/api/products', '/api/website/products', edit, '/api/website/sites', site, `${site}/own`, '/api/website/settings', '/api/website/categories']) assert.strictEqual((await as(cookie, 'GET', where)).status, 200, where)
  const never: [string, string][] = [...['/api/sales', '/api/debtors', '/api/creditors', '/api/cash', '/api/closing', '/api/expenses', '/api/dashboard', '/api/stock-movements', '/api/shop-day', '/api/insights', '/api/website/reviews', '/api/marketing/contacts', '/api/business/team', '/api/business/plan', '/api/business/export', HELP, '/api/studio/credits', '/api/studio/archive', '/api/capture', '/api/auth/second-step'].map((p): [string, string] => ['GET', p]),
    ['POST', HELP], ['POST', '/api/business/team'], ['POST', '/api/business/plan'], ['POST', `${site}/open`], ['DELETE', edit], ['POST', '/api/capture'], ['POST', '/api/auth/change-password'], ['POST', '/api/website/add-product'], ['PUT', '/api/website/settings'], ['POST', '/api/sales']]
  for (const [method, where] of never) { const r = await as(cookie, method, where, method === 'GET' ? undefined : {}); assert.ok([403, 404].includes(r.status), `${method} ${where}: ${r.status}`) }
  const refused = await as(cookie, 'PATCH', site, { tagline: 'Changed by Vyra' }); assert.strictEqual(refused.status, 403); assert.match(refused.text, /may not change/); assert.strictEqual(await a.supportChange.count(), 0)

  // The owner ends it: out at the next tap, with the same cookie.
  assert.strictEqual((await call(A.office, HELP, { cookie: owner, body: '{"action":"end"}' })).status, 200); assert.strictEqual((await as(cookie, 'GET', '/api/products')).status, 401); assert.strictEqual((await as(cookie, 'GET', '/api/auth/session')).status, 401)

  // Changes are a consent of their own, and the old visit does not come back with it.
  assert.strictEqual((await ask({ mayChange: true, hours: 24 })).status, 200); assert.strictEqual((await as(cookie, 'GET', '/api/products')).status, 401)
  await new Promise((r) => setTimeout(r, Math.max(0, (step - 1) * 30_000 - Date.now()) + 50)); const second = (await comeIn({ code: code(), reason: 'Putting the price back' })).cookie; assert.match(second, /auth-token=./)
  const changed = await as(second, 'PATCH', site, { tagline: 'Phones that work' }); assert.strictEqual(changed.status, 200, changed.text); assert.strictEqual((await a.website.findUniqueOrThrow({ where: { id: 'tech' } })).tagline, 'Phones that work')
  for (const [method, where] of never) { const r = await as(second, method, where, method === 'GET' ? undefined : {}); assert.ok([403, 404].includes(r.status), `${method} ${where}: ${r.status}`) }
  // ZP-1557/ZP-1668: the owner is told about each visit, once, with who and why and what they may do; the other business hears nothing.
  const told = await a.ownerMessage.findMany({ where: { kind: 'support' }, orderBy: { id: 'asc' } }); assert.strictEqual(told.length, 2, 'two visits, two messages')
  assert.match(told[0].text, /^Rudo Example from Vyra opened your shop to help.*"Looking at the price".*They can look and cannot change anything\./); assert.match(told[1].text, /"Putting the price back".*They may change products and websites; every change is written down\./)
  assert.strictEqual(await b.ownerMessage.count({ where: { kind: 'support' } }), 0); assert.match((await call(A.office, '/api/business/plan', { cookie: owner })).text, /Somebody from Vyra came in to help/)
  const seen = JSON.parse((await call(A.office, HELP, { cookie: owner })).text).list; assert.deepStrictEqual(seen.map((x: { open: boolean; visits: { fullName: string; reason: string; changes: { path: string }[] }[] }) => [x.open, x.visits.map((v) => [v.fullName, v.reason, v.changes.map((c) => c.path)])]), [[true, [['Rudo Example', 'Putting the price back', [site]]]], [false, [['Rudo Example', 'Looking at the price', []]]]])

  // The time is over; and nobody can give more time or take a line away, also not in the database.
  await assert.rejects(a.supportAccess.updateMany({ where: { endedAt: null }, data: { endsAt: new Date(Date.now() + 9 * 86_400_000) } })); await assert.rejects(a.supportAccess.updateMany({ data: { mayChange: true } }))
  await assert.rejects(a.supportVisit.deleteMany()); await assert.rejects(a.supportChange.updateMany({ data: { path: 'x' } })); await assert.rejects(a.supportAccess.create({ data: { reason: 'x', openedBy: 'x', endsAt: new Date(Date.now() + 9 * 86_400_000), endedAt: new Date(), endedBy: 'x' } }))
  const old = await a.$transaction(async (tx) => { await tx.supportAccess.updateMany({ where: { endedAt: null }, data: { endedAt: new Date(), endedBy: 'test' } }); return tx.supportAccess.create({ data: { reason: 'Old', openedBy: 'owner', createdAt: new Date(Date.now() - 2 * 3600_000), endsAt: new Date(Date.now() - 3600_000) } }) }); assert.ok(old.id)
  assert.strictEqual((await as(second, 'GET', '/api/products')).status, 401); assert.strictEqual(JSON.parse((await call(A.office, HELP, { cookie: owner })).text).list[0].open, false)
  // Somebody who left Vyra is out, though the owner still allows it.
  assert.strictEqual((await ask({})).status, 200); const next = Math.max(step, stepAt(Date.now()) - 1); step = next; await new Promise((r) => setTimeout(r, Math.max(0, (step - 1) * 30_000 - Date.now()) + 50))
  const third = (await comeIn({ code: code() })).cookie; assert.strictEqual((await as(third, 'GET', '/api/products')).status, 200); await stop(); env.VYRA_STAFF = staff([{ ...rudo, name: 'tariro' }]); await start(); assert.strictEqual((await as(third, 'GET', '/api/products')).status, 401)
  // Another business's owner sees nothing of it, and a manager cannot open it.
  assert.strictEqual(await b.supportAccess.count(), 0); const made = run('server/new-staff.ts'); assert.strictEqual(made.code, 1); delete env.VYRA_STAFF; await a.website.update({ where: { id: 'tech' }, data: { tagline: '' } }); await a.$disconnect(); await b.$disconnect()
})
/** Every row, sequence, trigger and index of a business, and every photo: any difference shows. */
async function everything(dbName: string, folder: string): Promise<Record<string, string>> {
  const db = openDb(url(dbName)), out: Record<string, string> = {}
  for (const { t } of await db.$queryRaw<{ t: string }[]>`SELECT tablename::text AS t FROM pg_tables WHERE schemaname = 'public'`) out[t] = (await db.$queryRawUnsafe<{ h: string }[]>(`SELECT count(*) || md5(coalesce(string_agg(x::text, '|' ORDER BY x::text), '')) AS h FROM public."${t}" x`))[0].h
  out.shape = JSON.stringify([await db.$queryRaw`SELECT sequencename::text AS s, last_value::text AS v FROM pg_sequences WHERE schemaname = 'public' ORDER BY 1`, await db.$queryRaw`SELECT tgname::text AS t, tgrelid::regclass::text AS r FROM pg_trigger WHERE NOT tgisinternal AND tgrelid::regclass::text NOT LIKE 'before_restore%' ORDER BY 1, 2`, await db.$queryRaw`SELECT indexdef FROM pg_indexes WHERE schemaname = 'public' ORDER BY 1`, await db.$queryRaw`SELECT conname::text AS c, pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE connamespace = 'public'::regnamespace ORDER BY 1, 2`])
  await db.$disconnect()
  for (const f of (await readdir(folder, { recursive: true, withFileTypes: true }).catch(() => [])).filter((f) => f.isFile())) out[f.name] = createHash('sha256').update(await readFile(path.join(f.parentPath, f.name))).digest('hex')
  return out
}
const backup = (...args: string[]) => { const r = spawnSync(process.execPath, ['--import', 'tsx', 'server/backup.ts', ...args], { cwd: ROOT, env, encoding: 'utf8' }); assert.doesNotMatch(r.stdout + r.stderr, /pppp/, 'no login is shown'); return { code: r.status, out: r.stdout + r.stderr } }
test('a damaged business is brought back from its own backup, photos too, and no other business changes', async () => {
  const kept = path.join(photos, 'kept-a'), a = path.join(photos, 'a'), others = async () => [await everything(DBS[1], path.join(photos, 'b')), await everything(DBS[2], path.join(photos, 't'))]
  const saved = backup('save', 'msasa', kept); assert.strictEqual(saved.code, 0, saved.out); assert.match(saved.out, /1 photos and videos/); assert.doesNotMatch(saved.out, /LOOK AT THIS/)
  assert.match(backup('save', 'msasa', kept).out, /exists already/); assert.match(backup('check', kept).out, /Whole\. A backup of msasa/)
  const db = openDb(url(DBS[0])), was = await everything(DBS[0], a), rest = await others()
  // The accident: prices wrong, a product gone, a photo lost, another damaged. The shop stays open.
  const photo = (await readdir(path.join(a, 'products')))[0]
  await db.$executeRawUnsafe('TRUNCATE "Product" CASCADE'); await db.$executeRawUnsafe(`UPDATE "User" SET "fullName" = 'Wrong'`); await rm(path.join(a, 'products', photo))
  assert.doesNotMatch((await call(A.tech, '/api/public/products?x=1')).text, /Kite 9/)
  // What must be refused changes nothing.
  const hurt = await everything(DBS[0], a)
  assert.match(backup('restore', 'msasa', kept).out, /not empty\. Nothing was changed/); assert.match(backup('restore', 'jaca', kept, '--replace').out, /backup of msasa, not of jaca/)
  const file = path.join(kept, 'database.sql'), sql = await readFile(file, 'utf8'), list = path.join(kept, 'backup.json'), json = await readFile(list, 'utf8')
  await writeFile(file, sql.replace('Kite 9', 'Kite 8')); assert.match(backup('restore', 'msasa', kept, '--replace').out, /damaged: database\.sql/); await writeFile(file, sql)
  assert.deepStrictEqual(await everything(DBS[0], a), hurt)
  // The load itself goes wrong at the very end: a table that is not what the list says. All of it is undone.
  await writeFile(list, json.replace(/("User": ")\d+:/, '$17:')); const undone = backup('restore', 'msasa', kept, '--replace'); assert.strictEqual(undone.code, 1); assert.match(undone.out, /NOT brought back.*User is not what was saved/); await writeFile(list, json)
  const { [photo]: photoBack, ...data } = await everything(DBS[0], a); assert.deepStrictEqual(data, hurt); assert.strictEqual(photoBack, was[photo], 'only the photo is back')
  const back = backup('restore', 'msasa', kept, '--replace'); assert.strictEqual(back.code, 0, back.out); assert.match(back.out, /kept in the same database, under the name before_restore_\d{14}/)
  assert.deepStrictEqual(await everything(DBS[0], a), was); assert.deepStrictEqual(await others(), rest)
  const aside = /before_restore_\d{14}/.exec(back.out)![0]; assert.strictEqual((await db.$queryRawUnsafe<{ n: string }[]>(`SELECT min("fullName") AS n FROM ${aside}."User"`))[0].n, 'Wrong'); await db.$disconnect()
  assert.strictEqual(run('server/migrate.ts').code, 0)
  // A shop that was brought back can be saved, and brought back again.
  const next = path.join(photos, 'kept-a2'); assert.strictEqual(backup('save', 'msasa', next).code, 0); const twice = backup('restore', 'msasa', next, '--replace'); assert.strictEqual(twice.code, 0, twice.out); assert.deepStrictEqual(await everything(DBS[0], a), was)
  await stop(); await rm(path.join(ROOT, '.next/cache/fetch-cache'), { recursive: true, force: true }); await start()
  const { status, cookie } = await signIn(A.office, 'first-owner-password'); assert.strictEqual(status, 200)
  assert.match((await call(A.tech, '/api/public/products')).text, /Kite 9/); assert.strictEqual((await call(A.office, `/api/images/${photo}`, { cookie })).status, 200)
  // It works on as before: the next product gets a number of its own.
  const add = await call(A.office, '/api/website/add-product', { cookie, body: JSON.stringify({ name: 'Kite 10', imageKeys: [`products/${photo}`], priceUsd: 249, quantity: 1, newCategory: 'Phones', websiteIds: ['tech'] }) }); assert.strictEqual(add.status, 201, add.text)
})
test('one business\'s database going away does not stop the other, and it comes back on an empty database', async () => {
  const kept = path.join(photos, 'kept-t'), t = path.join(photos, 't'), was = await everything(DBS[2], t); assert.strictEqual(backup('save', 'tino', kept).code, 0)
  const db = openDb(ADMIN); await db.$executeRawUnsafe(`DROP DATABASE ${DBS[2]} WITH (FORCE)`); await db.$disconnect(); await rm(t, { recursive: true })
  const gone = await call(T.shop, '/'); assert.strictEqual(gone.status, 503); assert.match(gone.text, /not available right now/)
  assert.strictEqual((await call(A.style, '/')).status, 200); assert.doesNotMatch(log, /grace_ci_only/)
  // Everything of this business is lost: the database and all photos.
  assert.match(run('server/new-database.ts', { VYRA_DB_ADMIN: url('postgres', 'vs11_spike_srv_admin', 'admin') }).out, /tino: database made/)
  const back = backup('restore', 'tino', kept); assert.strictEqual(back.code, 0, back.out); assert.doesNotMatch(back.out, /kept in the same database/); assert.deepStrictEqual(await everything(DBS[2], t), was)
  await stop(); await start(); assert.match((await call(T.shop, '/api/public/products')).text, /Sample product/)
  const { cookie } = await signIn(T.office, 'third-owner-password'), zip = await call(T.office, '/api/studio/archive', { cookie }); assert.strictEqual(zip.status, 200)
})
