// ZP-975: the two recoveries that were only written down so far, done and timed on this machine with made-up shops.
//   1. One shop is damaged. The whole database server is made again as it was a moment before (a base copy plus the log of every
//      change, which is what Google sells as "point in time"), that one shop is taken from it, and the others keep what they did since.
//   2. One shop moves to a server of its own.
// It says how the steps fit together and that nothing is lost. It is not Google: not its button, its speed or its photo store.
//   GRACE_MULTI_BUSINESS=true npx next build     first
//   npx tsx experiments/vs11-isolation/recovery.ts    as root, with Postgres 16 installed; makes and removes its own database servers
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { chownSync, mkdirSync } from 'node:fs'
import { appendFile, copyFile, mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { PrismaClient } from '@prisma/client'

const ROOT = path.resolve(__dirname, '../..'), BIN = '/usr/lib/postgresql/16/bin', MAIN = 5451, AGAIN = 5452, OWN = 5453, PW = 'p'.repeat(24), IDS = ['msasa', 'jaca', 'moyo'] as const
const uid = Number(spawnSync('id', ['-u', 'postgres'], { encoding: 'utf8' }).stdout)
const pg = (program: string, ...args: string[]) => { const r = spawnSync(path.join(BIN, program), args, { uid, cwd: '/tmp', encoding: 'utf8', env: { PATH: process.env.PATH ?? '', PGPASSWORD: 'admin' } as unknown as NodeJS.ProcessEnv, stdio: ['ignore', 'pipe', 'pipe'] }); if (r.status) throw new Error(`${program}: ${r.stderr || r.stdout}`); return r.stdout }
const link = (port: number, db: string, login = db, password = PW) => `postgresql://${login}:${password}@localhost:${port}/${db}`
const seconds = async <T>(what: string, does: () => T | Promise<T>): Promise<T> => { const t = Date.now(), out = await does(); console.log(`${((Date.now() - t) / 1000).toFixed(1).padStart(6)} s  ${what}`); return out }
const must = (ok: unknown, what: string) => { if (!ok) throw new Error(`NOT RIGHT: ${what}`); console.log(`          right: ${what}`) }

async function main() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'vyra-recovery-')), log = path.join(dir, 'log'), at = (name: string) => path.join(dir, name)
  chownSync(dir, uid, uid); mkdirSync(log); chownSync(log, uid, uid)
  const running: string[] = []; let server: ChildProcess | undefined
  const up = (name: string) => { pg('pg_ctl', '-D', at(name), '-l', at(`${name}.txt`), '-w', '-t', '120', 'start'); running.push(name) }
  const make = async (name: string, port: number) => {
    await writeFile(at('pw'), 'admin'); chownSync(at('pw'), uid, uid); pg('initdb', '-D', at(name), '-U', 'admin', '--pwfile', at('pw'), '-A', 'scram-sha-256')
    await appendFile(at(`${name}/postgresql.conf`), `\nport=${port}\nunix_socket_directories='${dir}'\narchive_mode=on\narchive_command='cp %p ${log}/%f'\nwal_level=replica\nmax_connections=100\n`); up(name)
  }
  const entry = (id: string) => ({ id, name: `Shop ${id}`, office: `office.${id}.example`, websites: { main: `${id}.example` }, photos: at(`photos-${id}`) })
  const settings = (ids: readonly string[], port: number, more: Record<string, string> = {}) => { const { DATABASE_URL: _a, DIRECT_URL: _b, ...clean } = process.env; return { ...clean, NODE_ENV: 'production', GRACE_ENV: 'test', GRACE_MULTI_BUSINESS: 'true', GRACE_IMAGE_STORAGE: 'local', NEXT_TELEMETRY_DISABLED: '1', JWT_SECRET: 'a'.repeat(40), LOVES_HASH_SECRET: 'b'.repeat(40), MARKETING_TOKEN_KEY: 'c'.repeat(40), OPENAI_API_KEY: '', ANTHROPIC_API_KEY: '', VYRA_DIRECTORY: JSON.stringify(ids.map(entry)), VYRA_DB_ADMIN: link(port, 'postgres', 'admin', 'admin'), ...Object.fromEntries(ids.map((id) => [`VYRA_DB_${id.toUpperCase()}`, link(port, id)])), ...more } as NodeJS.ProcessEnv }
  const vyra = (file: string, env: NodeJS.ProcessEnv, ...args: string[]) => { const r = spawnSync(process.execPath, ['--import', 'tsx', `server/${file}.ts`, ...args], { cwd: ROOT, env, encoding: 'utf8' }); if (r.status) throw new Error(`${file}: ${r.stdout}${r.stderr}`); return r.stdout }
  /** Like vyra, for a run that may be refused: its exit code and what it said. */
  const attempt = (file: string, env: NodeJS.ProcessEnv, ...args: string[]) => { const r = spawnSync(process.execPath, ['--import', 'tsx', `server/${file}.ts`, ...args], { cwd: ROOT, env, encoding: 'utf8' }); return { code: r.status, out: r.stdout + r.stderr } }
  /** A product with a photo of its own in the shop's photo storage. Gives the photo's file name. */
  const withPhoto = async (id: string, name: string) => {
    const bytes = Buffer.from(`a made-up photo of ${name} for ${id} ${randomUUID()}`), file = `${createHash('md5').update(bytes).digest('hex')}.webp`
    await mkdir(at(`photos-${id}/products`), { recursive: true }); await writeFile(at(`photos-${id}/products/${file}`), bytes)
    await db(MAIN, id, async (c) => { const category = await c.category.findFirstOrThrow(); await c.product.create({ data: { itemNumber: randomUUID(), productName: name, sellingPriceUsd: 10, categoryId: category.id, published: true, publishedAt: new Date(), slug: randomUUID(), imageUrl: `/api/images/${file}` } }) })
    return file
  }
  /** Every photo file of a shop with the hash of its bytes. */
  const photos = async (id: string) => { const out: Record<string, string> = {}, root = at(`photos-${id}`); for (const f of (await readdir(root, { recursive: true, withFileTypes: true }).catch(() => [])).filter((x) => x.isFile()).map((x) => path.relative(root, path.join(x.parentPath, x.name))).sort()) out[f] = createHash('sha256').update(await readFile(path.join(root, f))).digest('hex'); return JSON.stringify(out) }
  /** A made-up file put in one folder of a shop's photo storage. */
  const put = async (id: string, key: string, bytes: Buffer) => { await mkdir(path.dirname(at(`photos-${id}/${key}`)), { recursive: true }); await writeFile(at(`photos-${id}/${key}`), bytes) }
  /** A video with its first picture for one product of a shop, both in the videos folder. Gives the picture's file name. */
  const withVideo = async (id: string) => {
    const film = Buffer.from(`a made-up video ${randomUUID()}`), first = Buffer.from(`its first picture ${randomUUID()}`), md5 = (b: Buffer) => createHash('md5').update(b).digest('hex'), poster = `${md5(first)}.webp`
    await put(id, `videos/${md5(film)}.mp4`, film); await put(id, `videos/${poster}`, first)
    await db(MAIN, id, async (c) => { const product = await c.product.findFirstOrThrow({ where: { productName: 'Shirt with a photo' } }); await c.productVideo.create({ data: { productId: product.id, status: 'READY', videoKey: `videos/${md5(film)}.mp4`, posterKey: `videos/${poster}` } }) })
    return poster
  }
  /** A video and a picture that the database names only by the addresses pages use: /api/videos/<name> and /api/videos/public/<name>. */
  const byAddress = async (id: string) => {
    const film = Buffer.from(`a made-up video ${randomUUID()}`), still = Buffer.from(`a made-up picture ${randomUUID()}`), md5 = (b: Buffer) => createHash('md5').update(b).digest('hex'), names = { film: `${md5(film)}.mp4`, still: `${md5(still)}.webp` }
    await put(id, `videos/${names.film}`, film); await put(id, `videos/${names.still}`, still)
    await db(MAIN, id, async (c) => { const category = await c.category.findFirstOrThrow(); await c.product.create({ data: { itemNumber: randomUUID(), productName: 'Named by address', notes: `{"video":"/api/videos/${names.film}","picture":"/api/videos/public/${names.still}"}`, sellingPriceUsd: 10, categoryId: category.id, published: true, publishedAt: new Date(), slug: randomUUID() } }) })
    return names
  }
  const db = async <T>(port: number, id: string, does: (db: PrismaClient) => Promise<T>): Promise<T> => { const c = new PrismaClient({ datasources: { db: { url: link(port, id) } }, log: [] }); try { return await does(c) } finally { await c.$disconnect() } }
  /** Every row of every table, as one number for each table. */
  const print = (port: number, id: string) => db(port, id, async (c) => { const out: Record<string, string> = {}; for (const { t } of await c.$queryRaw<{ t: string }[]>`SELECT tablename AS t FROM pg_tables WHERE schemaname = 'public' ORDER BY 1`) out[t] = (await c.$queryRawUnsafe<{ h: string }[]>(`SELECT count(*) || ':' || md5(coalesce(string_agg(md5(x::text), '' ORDER BY md5(x::text)), '')) AS h FROM "${t}" x`))[0].h; return JSON.stringify(out) })
  const add = (id: string, n: number, name: string) => db(MAIN, id, async (c) => { const category = (await c.category.findFirst()) ?? (await c.category.create({ data: { name: 'All', slug: 'all', published: true } })); await c.product.createMany({ data: Array.from({ length: n }, () => ({ itemNumber: randomUUID(), productName: name, sellingPriceUsd: 10, categoryId: category.id, published: true, publishedAt: new Date(), slug: randomUUID() })) }); await c.website.updateMany({ data: { openedAt: new Date(), openedBy: 'rehearsal' } }) })
  const count = (port: number, id: string, name: string) => db(port, id, (c) => c.product.count({ where: { productName: name } }))
  const serve = async (env: NodeJS.ProcessEnv, port: number) => { let text = ''; server = spawn(process.execPath, ['--import', 'tsx', 'server/vyra.ts'], { cwd: ROOT, env: { ...env, PORT: String(port) } }); for (const s of [server.stdout!, server.stderr!]) s.on('data', (d) => { text += d }); const began = Date.now(); for (let i = 0; i < 400; i++) { if ((await ask(port, 'any', '/api/health')).status === 200) return Date.now() - began; await new Promise((r) => setTimeout(r, 50)) } throw new Error(`the server did not start: ${text}`) }
  const ask = (port: number, host: string, where: string) => new Promise<{ status: number; text: string }>((r) => http.get({ host: '127.0.0.1', port, path: where, headers: { host } }, (x) => { let text = ''; x.on('data', (d) => { text += d }).on('end', () => r({ status: x.statusCode!, text })) }).on('error', () => r({ status: 0, text: '' })))
  const halt = () => new Promise<void>((r) => { if (!server || server.exitCode !== null) return r(); server.once('exit', () => r()); server.kill('SIGTERM') })
  try {
    const env = settings(IDS, MAIN)
    await seconds('a database server with three shops, 500 products each', async () => {
      await make('main', MAIN); vyra('new-database', env); vyra('migrate', env)
      for (const id of IDS) { vyra('new-shop', { ...env, VYRA_SHOP: JSON.stringify({ id, owner: { username: 'owner', fullName: 'Example' }, websites: [{ id: 'main', name: `Shop ${id}`, sells: 'other' }] }), VYRA_OWNER_PASSWORD: 'made-up-password' }); await add(id, 500, 'Before the copy') }
    })

    console.log('\n1. One shop is damaged')
    await seconds('the nightly copy of the whole server', () => pg('pg_basebackup', '-D', at('again'), '-h', 'localhost', '-p', String(MAIN), '-U', 'admin', '-X', 'none', '-c', 'fast'))
    for (const id of IDS) await add(id, 20, 'After the copy')
    const dress = await withPhoto('msasa', 'Dress with a photo'); await withPhoto('msasa', 'Shirt with a photo'); await withPhoto('jaca', 'Phone with a photo')
    const poster = await withVideo('msasa'), addressed = await byAddress('msasa')
    // Another shop happens to have a file of the very same name. And a visitor's browser sent photo names that never existed.
    await put('jaca', `products/${dress}`, await readFile(at(`photos-msasa/products/${dress}`)))
    await db(MAIN, 'msasa', (c) => c.analyticsDailyPhoto.createMany({ data: ['f'.repeat(32) + '.webp', `products/${'e'.repeat(32)}.webp`].map((image, i) => ({ day: new Date('2026-12-01'), productId: 1, photoIndex: i + 1, image, slug: 'sent-by-a-visitor' })) }))
    const goodPhotos = await photos('msasa'); await copyFile(at(`photos-msasa/products/${dress}`), at('kept-for-30-days.webp')); await copyFile(at(`photos-msasa/videos/${poster}`), at('kept-poster.webp'))
    const good = await print(MAIN, 'msasa'), [{ now }] = await db(MAIN, 'msasa', (c) => c.$queryRaw<{ now: string }[]>`SELECT clock_timestamp()::text AS now`)
    await new Promise((r) => setTimeout(r, 1500))
    await db(MAIN, 'msasa', async (c) => { await c.product.updateMany({ data: { sellingPriceUsd: 0, productName: 'Broken' } }); await c.product.deleteMany({ where: { id: { gt: 100 } } }) })
    await rm(at(`photos-msasa/products/${dress}`)) // the damage also took a photo out of the photo storage
    for (const id of ['jaca', 'moyo']) await add(id, 7, 'After the damage')
    const others = [await print(MAIN, 'jaca'), await print(MAIN, 'moyo')], otherPhotos = await photos('jaca'), damaged = await print(MAIN, 'msasa'), damagedPhotos = await photos('msasa')
    await db(MAIN, 'postgres', (c) => c.$queryRaw`SELECT 1`).catch(() => {}); const root = new PrismaClient({ datasources: { db: { url: link(MAIN, 'postgres', 'admin', 'admin') } }, log: [] }); await root.$queryRaw`SELECT pg_switch_wal()::text`; for (let i = 0; i < 50 && (await root.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM pg_ls_archive_statusdir() WHERE name LIKE '%.ready'`)[0].n > BigInt(0); i++) await new Promise((r) => setTimeout(r, 200)); await root.$disconnect()
    await seconds('the server made again as it was one moment before the damage', async () => {
      await appendFile(at('again/postgresql.conf'), `\nport=${AGAIN}\narchive_mode=off\nrestore_command='cp ${log}/%f %p'\nrecovery_target_time='${now}'\nrecovery_target_action='promote'\n`); await writeFile(at('again/recovery.signal'), ''); chownSync(at('again/recovery.signal'), uid, uid); up('again')
      for (let i = 0; i < 300; i++) { const c = new PrismaClient({ datasources: { db: { url: link(AGAIN, 'postgres', 'admin', 'admin') } }, log: [] }); const [{ r }] = await c.$queryRaw<{ r: boolean }[]>`SELECT pg_is_in_recovery() AS r`; await c.$disconnect(); if (!r) return; await new Promise((x) => setTimeout(x, 100)) }
      throw new Error('it did not finish')
    })
    must((await print(AGAIN, 'msasa')) === good, 'the damaged shop is there exactly as it was, also what was added after the nightly copy')
    // The database is of the moment before the damage; the photo storage is of now. One photo that the database names is gone from it.
    const short = at('copy-msasa-short'), saved = attempt('backup', settings(IDS, AGAIN), 'save', 'msasa', short)
    must(saved.code === 0 && /LOOK AT THIS: the database names 1 photo/.test(saved.out), 'saving from the copy says that one photo the database names is not in the photo storage')
    const refused = attempt('backup', env, 'restore', 'msasa', short, '--replace', '--other-server')
    must(refused.code === 1 && /NOT brought back\. Nothing was changed\./.test(refused.out) && refused.out.includes(`products/${dress}`), 'bringing it back is refused, and the missing photo is named with its folder')
    must((await print(MAIN, 'msasa')) === damaged && (await photos('msasa')) === damagedPhotos && (await db(MAIN, 'msasa', (c) => c.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM pg_namespace WHERE nspname LIKE 'before_restore%'`))[0].n === BigInt(0), 'the refusal changed nothing: the shop\'s rows and photos are as the damage left them, and nothing was put aside')
    must((await print(MAIN, 'jaca')) === others[0] && (await print(MAIN, 'moyo')) === others[1] && (await photos('jaca')) === otherPhotos, 'and it changed nothing of the other shops')
    // The same file name in the wrong folder is not the photo. First: the product's photo is gone, and a file of its name lies with the videos.
    const unchanged = async (what: string) => { must((await print(MAIN, 'msasa')) === damaged && (await db(MAIN, 'msasa', (c) => c.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM pg_namespace WHERE nspname LIKE 'before_restore%'`))[0].n === BigInt(0), `${what}: the shop's rows are as the damage left them, and nothing was put aside`); must((await print(MAIN, 'jaca')) === others[0] && (await print(MAIN, 'moyo')) === others[1] && (await photos('jaca')) === otherPhotos, `${what}: the other shops and their photos are unchanged`) }
    await put('msasa', `videos/${dress}`, Buffer.from('another file that only has the same name'))
    let before = await photos('msasa')
    const wrong1 = at('copy-msasa-wrong-1'), saved1 = attempt('backup', settings(IDS, AGAIN), 'save', 'msasa', wrong1)
    must(saved1.code === 0 && /LOOK AT THIS: the database names 1 photo/.test(saved1.out) && JSON.parse(await readFile(path.join(wrong1, 'backup.json'), 'utf8')).missing.join() === `products/${dress}`, 'a file of the same name in the videos folder does not count as the product\'s photo when saving')
    const refused1 = attempt('backup', env, 'restore', 'msasa', wrong1, '--replace', '--other-server')
    must(refused1.code === 1 && /NOT brought back\. Nothing was changed\./.test(refused1.out) && refused1.out.includes(`products/${dress}`) && (await photos('msasa')) === before, 'nor when bringing back: refused, the photo named with its folder, the photo storage untouched'); await unchanged('same name among the videos')
    await rm(at(`photos-msasa/videos/${dress}`))
    // The other way round: the product's photo is back, the video's first picture is gone, and a file of its name lies with the product photos.
    await copyFile(at('kept-for-30-days.webp'), at(`photos-msasa/products/${dress}`)); await rename(at(`photos-msasa/videos/${poster}`), at(`photos-msasa/products/${poster}`)); before = await photos('msasa')
    const wrong2 = at('copy-msasa-wrong-2'), saved2 = attempt('backup', settings(IDS, AGAIN), 'save', 'msasa', wrong2)
    must(saved2.code === 0 && JSON.parse(await readFile(path.join(wrong2, 'backup.json'), 'utf8')).missing.join() === `videos/${poster}`, 'a file of the same name in the products folder does not count as the video\'s first picture when saving')
    const refused2 = attempt('backup', env, 'restore', 'msasa', wrong2, '--replace', '--other-server')
    must(refused2.code === 1 && /NOT brought back\. Nothing was changed\./.test(refused2.out) && refused2.out.includes(`videos/${poster}`) && (await photos('msasa')) === before, 'nor when bringing back: refused, named with its folder, the photo storage untouched'); await unchanged('same name among the product photos')
    // Both page addresses of a video mean the videos folder: /api/videos/<name> and /api/videos/public/<name>. Each file is taken away in turn,
    // with a file of the same name put among the product photos.
    await rename(at(`photos-msasa/products/${poster}`), at(`photos-msasa/videos/${poster}`))
    for (const [name, address] of [[addressed.film, '/api/videos/'], [addressed.still, '/api/videos/public/']] as const) {
      await rename(at(`photos-msasa/videos/${name}`), at(`photos-msasa/products/${name}`)); before = await photos('msasa')
      const folder = at(`copy-msasa-address-${name.slice(-4)}`), s3 = attempt('backup', settings(IDS, AGAIN), 'save', 'msasa', folder)
      must(s3.code === 0 && JSON.parse(await readFile(path.join(folder, 'backup.json'), 'utf8')).missing.join() === `videos/${name}`, `a file named only as ${address}<name> is looked for in the videos folder when saving`)
      const r3 = attempt('backup', env, 'restore', 'msasa', folder, '--replace', '--other-server')
      must(r3.code === 1 && /NOT brought back\. Nothing was changed\./.test(r3.out) && r3.out.includes(`videos/${name}`) && (await photos('msasa')) === before, 'and bringing back is refused, the photo storage untouched'); await unchanged(`named as ${address}`)
      await rename(at(`photos-msasa/products/${name}`), at(`photos-msasa/videos/${name}`))
    }
    await rename(at(`photos-msasa/videos/${poster}`), at(`photos-msasa/products/${poster}`))
    // The same file name in another shop's storage (jaca has the dress photo's name) did not help either: both runs above were refused.
    await rm(at(`photos-msasa/products/${poster}`)); await rm(at(`photos-msasa/products/${dress}`))
    // The source and the place it goes to must be two: a backup of the damaged database itself is refused as the way back.
    const self = at('copy-msasa-self'); vyra('backup', env, 'save', 'msasa', self)
    const same = attempt('backup', env, 'restore', 'msasa', self, '--replace', '--other-server')
    must(same.code === 1 && /saved from the database it would go into/.test(same.out) && (await print(MAIN, 'msasa')) === damaged, 'a backup saved from the damaged database itself is refused, and nothing changed')
    // The photo is taken back from what the photo storage keeps for 30 days. Then the same steps go through.
    await copyFile(at('kept-for-30-days.webp'), at(`photos-msasa/products/${dress}`)); await copyFile(at('kept-poster.webp'), at(`photos-msasa/videos/${poster}`))
    const copy = at('copy-msasa')
    await seconds('that one shop saved from it, with the photo and the picture back in their own folders (the names a visitor sent do not stop it)', () => { const r = attempt('backup', settings(IDS, AGAIN), 'save', 'msasa', copy); if (r.code !== 0 || /LOOK AT THIS/.test(r.out)) throw new Error(r.out) })
    await seconds('and brought back to the real server', () => vyra('backup', env, 'restore', 'msasa', copy, '--replace', '--other-server'))
    must((await print(MAIN, 'msasa')) === good, 'every row of the damaged shop is back'); must((await photos('msasa')) === goodPhotos, 'every photo and video of it is there, in its own folder, byte for byte as before the damage'); must((await photos('jaca')) === otherPhotos, 'the other shop\'s photos are byte for byte the same'); must((await print(MAIN, 'jaca')) === others[0] && (await print(MAIN, 'moyo')) === others[1] && (await count(MAIN, 'jaca', 'After the damage')) === 7, 'the other two shops kept everything, also what they did after the damage')

    console.log('\n2. One shop moves to a server of its own')
    // How long a visitor waits when the program was asleep: from starting the program until it answers, and then its first page.
    // On this machine only. At Google the wait also has the time to fetch and unpack the program, which is not measured here.
    const awake = await serve(env, 4097), t0 = Date.now(), first = await ask(4097, 'moyo.example', '/'), firstMs = Date.now() - t0, t1 = Date.now(), second = await ask(4097, 'moyo.example', '/'), secondMs = Date.now() - t1
    console.log(`${(awake / 1000).toFixed(1).padStart(6)} s  from starting the program until it answers; its first shop page then took ${(firstMs / 1000).toFixed(1)} s, the same page again ${(secondMs / 1000).toFixed(2)} s`)
    must(first.status === 200 && second.status === 200 && (await ask(4097, 'jaca.example', '/')).status === 200, 'both shops open on the shared server')
    const moved = settings(['moyo'], OWN), left = settings(['msasa', 'jaca'], MAIN)
    await seconds('its own database server, made and filled', async () => { await make('own', OWN); vyra('new-database', moved) })
    // Its owner is told: from here until the end of this step the shop is closed, so nothing can be saved in the old place.
    await seconds('the shop is closed, saved, brought over and open again', async () => { await halt(); vyra('backup', env, 'save', 'moyo', at('copy-moyo')); vyra('backup', moved, 'restore', 'moyo', at('copy-moyo')); vyra('migrate', moved); await serve(moved, 4098) })
    const page = await ask(4098, 'moyo.example', '/'); must(page.status === 200 && page.text.includes('Shop moyo'), 'it opens on its own server'); must((await ask(4098, 'jaca.example', '/')).status === 404, 'and only that shop is there'); must((await print(OWN, 'moyo')) === others[1], 'every row came along'); await halt()
    await serve(left, 4097); must((await ask(4097, 'moyo.example', '/')).status === 404 && (await ask(4097, 'jaca.example', '/')).status === 200, 'the shared server goes on without it'); await halt()
    console.log('\nAll right.')
  } finally {
    await halt(); for (const n of running.reverse()) { try { pg('pg_ctl', '-D', at(n), '-m', 'immediate', 'stop') } catch { /* stopped already */ } }
    await rm(dir, { recursive: true, force: true })
  }
}
main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1) })
