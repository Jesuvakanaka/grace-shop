// Grace Shop before and after joining: the same shop opened in two builds, signed in, screen by screen. ZP-975, for the review.
// Fills the first shop through its own screens' addresses, then hands over. With "compare" it opens every back-office screen as the owner and
// as staff, on a phone and on a computer, and asks every address of the server for its answer. Made-up data on this machine only.
//   npx tsx signed-in.mts fill <before>            npx tsx signed-in.mts compare <before> <after> <checkout of before> <folder for pictures>
import { execFileSync } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { chromium, type BrowserContext } from 'playwright'
import sharp from 'sharp'

const [mode, before, after, checkout, out] = process.argv.slice(2)
const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH } : {})
const NOW = new Date()
async function enter(base: string, who: 'owner' | 'staff' | null, phone = false): Promise<BrowserContext> {
  const c = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 800 }, reducedMotion: 'reduce', baseURL: base })
  if (!who) return c
  const p = await c.newPage(); await p.goto('/api/health')
  const status = await p.evaluate(async (u) => (await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(u) })).status, { username: who, password: `${who}123` })
  if (status !== 200) throw new Error(`${base}: ${who} could not sign in (${status})`)
  await p.close(); return c
}

if (mode === 'fill') {
  const c = await enter(before, 'owner'), p = await c.newPage(); await p.goto('/api/health')
  const post = async (url: string, body: object) => {
    const r = await p.evaluate(async ([u, b]) => { const x = await fetch(u as string, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }); return { status: x.status, text: await x.text() } }, [url, body] as const)
    if (r.status >= 300) throw new Error(`${url}: ${r.status} ${r.text}`); return JSON.parse(r.text) as { id: number }
  }
  const ids: number[] = []
  for (let n = 1; n <= 12; n++) ids.push((await post('/api/products', { itemNumber: String(900 + n), productName: `Made-up piece ${n}`, unitCostRmb: 10 * n, unitCostUsd: 1.5 * n, openingQuantity: 3 * n, ...(n % 3 ? {} : { sellingPriceUsd: 4 * n }), ...(n % 4 ? {} : { wholesalePriceUsd: 2.5 * n, wholesaleMinQuantity: 6 }) })).id)
  const sell = (id: number, quantity: number, unitPrice: number, more: object) => post('/api/sales', { items: [{ productId: id, quantity, unitPrice }], ...more })
  await sell(ids[0], 1, 3, { paymentType: 'CASH', cashAmount: 3, creditAmount: 0 }); await sell(ids[2], 2, 12, { paymentType: 'CASH', cashAmount: 24, creditAmount: 0 })
  await sell(ids[3], 6, 10, { paymentType: 'CASH', cashAmount: 60, creditAmount: 0 })
  await sell(ids[4], 1, 15, { paymentType: 'CREDIT', cashAmount: 0, creditAmount: 15, newDebtor: { customerName: 'Made-up Customer', phoneNumber: '+263770000000' }, customerName: 'Made-up Customer', customerPhone: '+263770000000' })
  await post('/api/expenses', { category: 'Transport', description: 'Made-up taxi', amount: 7.5, paymentMethod: 'CASH' })
  await post('/api/creditors', { creditorName: 'Made-up Supplier', totalAmountOwed: 120 })
  console.log('The shop is filled: 12 products, 4 sales, 1 debt, 1 expense, 1 supplier.')
} else {
  await mkdir(out, { recursive: true }); let bad = 0, expected = 0
  // Details of electronics (ZP-1673): empty for every product of Grace Shop, and no screen of its own shows it.
  const KNOWN = /\.specs: new field, null$/
  const files = execFileSync('git', ['-C', checkout, 'ls-files', 'src/app'], { encoding: 'utf8' }).split('\n')
  const screens = files.filter((f) => f.startsWith('src/app/(admin)/') && f.endsWith('/page.tsx')).map((f) => path.dirname(f).replace('src/app/(admin)', '').replace(/\[\w+\]/g, '1') || '/')
  const source = (f: string) => execFileSync('git', ['-C', checkout, 'show', `HEAD:${f}`], { encoding: 'utf8' })
  const asks = files.filter((f) => f.startsWith('src/app/api/') && f.endsWith('/route.ts') && /export (async function|const) GET/.test(source(f))).map((f) => path.dirname(f).replace('src/app', '').replace(/\[\w+\]/g, '1'))

  // Every screen that master has.
  const look = async (c: BrowserContext, url: string) => {
    const p = await c.newPage(), errors: string[] = []
    p.on('pageerror', (e) => errors.push(e.message)); await p.clock.setFixedTime(NOW)
    await p.goto(url, { waitUntil: 'networkidle' }); await p.waitForTimeout(250)
    const text = await p.locator('body').innerText(), picture = await p.screenshot({ fullPage: true, animations: 'disabled', caret: 'hide' }), at = new URL(p.url()).pathname
    await p.close(); return { text, picture, at, errors }
  }
  const pixels = async (a: Buffer, b: Buffer) => {
    const [x, y] = await Promise.all([a, b].map((i) => sharp(i).removeAlpha().raw().toBuffer({ resolveWithObject: true })))
    if (x.info.width !== y.info.width || x.info.height !== y.info.height) return `size ${x.info.width}x${x.info.height}, now ${y.info.width}x${y.info.height}`
    let n = 0; for (let i = 0; i < x.data.length; i += 3) if (Math.max(Math.abs(x.data[i] - y.data[i]), Math.abs(x.data[i + 1] - y.data[i + 1]), Math.abs(x.data[i + 2] - y.data[i + 2])) > 8) n++
    return n
  }
  const walk = async (who: 'owner' | 'staff', phone: boolean) => {
    const [a, b] = [await enter(before, who, phone), await enter(after, who, phone)], lines: string[] = []
    for (const url of screens) {
      const [x, y] = [await look(a, url), await look(b, url)], n = await pixels(x.picture, y.picture), same = x.text === y.text && x.at === y.at && n === 0 && x.errors.length === y.errors.length
      const name = `${who}-${phone ? 'phone' : 'computer'}${url.replace(/\//g, '-').replace(/-$/, '-home')}`
      if (!same) {
        bad++; await sharp(x.picture).toFile(path.join(out, `${name}-before.png`)); await sharp(y.picture).toFile(path.join(out, `${name}-after.png`))
        const [s, t] = [x.text.split('\n'), y.text.split('\n')]
        lines.push(`DIFFERENT ${name}: picture ${n}; address ${x.at} / ${y.at}; gone ${JSON.stringify(s.filter((l) => !t.includes(l)).slice(0, 6))}; new ${JSON.stringify(t.filter((l) => !s.includes(l)).slice(0, 6))}; page errors ${JSON.stringify(x.errors)} / ${JSON.stringify(y.errors)}`)
      } else lines.push(`same ${name} (${y.text.length} letters${x.errors.length ? `, the same page error in both: ${y.errors[0]}` : ''})`)
    }
    await a.close(); await b.close(); return lines
  }
  for (const lines of await Promise.all([walk('owner', false), walk('owner', true), walk('staff', false), walk('staff', true)])) console.log(lines.join('\n'))

  // What changed between two answers, field by field, once for each kind of row. A moment since this program began is the asking itself.
  const now = (v: unknown) => typeof v === 'string' && Date.parse(v) >= NOW.getTime()
  const differences = (s: string, t: string): string[] => {
    const found = new Set<string>()
    const walk = (a: unknown, b: unknown, at: string): void => {
      if (a && b && typeof a === 'object' && typeof b === 'object') {
        if (Array.isArray(a) && Array.isArray(b) && a.length !== b.length) found.add(`${at}: ${a.length} rows, now ${b.length}`)
        for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) { const [x, y, to] = [(a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${at}.${Array.isArray(a) ? '*' : k}`]; if (!(k in a)) found.add(`${to}: new field, ${JSON.stringify(y)}`); else if (!(k in b)) found.add(`${to}: gone`); else walk(x, y, to) }
      } else if (a !== b && !(now(a) && now(b))) found.add(`${at}: ${JSON.stringify(a)}, now ${JSON.stringify(b)}`)
    }
    try { walk(JSON.parse(s), JSON.parse(t), '') } catch { found.add('not the same text') }
    return [...found]
  }

  // Every question a screen can ask the server.
  for (const who of ['owner', 'staff', null] as const) {
    const [a, b] = [await enter(before, who), await enter(after, who)], [p, q] = [await a.newPage(), await b.newPage()]; await p.goto('/api/health'); await q.goto('/api/health')
    const ask = (page: typeof p, url: string) => page.evaluate(async (u) => { const r = await fetch(u); return { status: r.status, kind: r.headers.get('content-type'), text: await r.text() } }, url)
    for (const url of asks) {
      const [x, y] = [await ask(p, url), await ask(q, url)], found = x.text === y.text ? [] : differences(x.text, y.text), same = x.status === y.status && x.kind === y.kind && !found.length
      const known = !same && x.status === y.status && found.length > 0 && found.every((f) => KNOWN.test(f)); if (known) expected++; else if (!same) bad++
      console.log(`${same ? 'same' : known ? 'expected' : 'DIFFERENT'} ${who ?? 'signed out'} GET ${url}: ${x.status}${same ? '' : ` / ${y.status}: ${found.join('; ')}`}`)
    }
    await a.close(); await b.close()
  }
  console.log(`\n${screens.length} screens, 2 people, 2 sizes; ${asks.length} addresses, 3 ways: ${expected} with only the new empty field "specs", ${bad} different.`); process.exitCode = bad ? 1 : 0
}
await browser.close()
