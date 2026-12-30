// ZP-495: Lighthouse on each website of a customer, as a middle phone on slow 4G: home, a list, a product. Three runs each, the middle one counts.
// Made-up shops with 60 products a website, photo-like pictures of the usual size, on this machine. So it measures the pages, not Google or Zimbabwe.
// AGAIN=1: a visitor who has been here before and put the help away (an empty cache all the same).
// ONLY=a1-Home: that one page. THROTTLING=devtools: a really slow line instead of the calculated one.
//   npm i lighthouse@12 (in a folder of its own)
//   LIGHTHOUSE=<that folder>/node_modules/.bin/lighthouse npx tsx experiments/vs11-isolation/speed.ts <folder for the reports> [runs]
import { execFile } from 'node:child_process'
import { mkdir, readFile, rm } from 'node:fs/promises'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { promisify } from 'node:util'
import { chromium } from '@playwright/test'
import sharp from 'sharp'
import { FEED_GUIDE_HIDDEN_VALUE, FEED_GUIDE_STORAGE_KEY } from '../../src/lib/storefront/feed-guide'
import { imageUrlForKey } from '../../src/lib/storage/keys'
import { saveProductImage } from '../../src/lib/storage/images'
import { LocalImageStorage } from '../../src/lib/storage/local'
import { openDb, teardown } from './fixture'
import { REAL, setupReal } from './real-fixture'
import { startRealApp } from './real-server'

const run = promisify(execFile), out = path.resolve(process.argv[2] ?? '/tmp/speed'), runs = Number(process.argv[3] ?? 3)
/** Soft shapes with grain: about as heavy as a phone photo of a dress. */
async function photo(n: number): Promise<Buffer> {
  const [w, h] = [900, 1200], c = (k: number) => `hsl(${(n * 47 + k * 31) % 360} 45% ${35 + ((n * 13 + k * 17) % 40)}%)`
  const shapes = Array.from({ length: 24 }, (_, i) => `<ellipse cx="${(i * 211 + n * 67) % w}" cy="${(i * 307 + n * 41) % h}" rx="${60 + ((i * 53) % 200)}" ry="${90 + ((i * 71) % 260)}" fill="${c(i)}" opacity=".6"/>`).join('')
  const grain = await sharp({ create: { width: w, height: h, channels: 3, background: '#808080', noise: { type: 'gaussian', mean: 128, sigma: 14 } } }).png().toBuffer()
  return sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="${c(9)}"/>${shapes}</svg>`)).composite([{ input: grain, blend: 'soft-light' }]).jpeg({ quality: 88 }).toBuffer()
}
async function main() {
  await mkdir(out, { recursive: true }); await rm(path.join(__dirname, '../../.next/cache/fetch-cache'), { recursive: true, force: true })
  const state = await setupReal(), [a] = REAL, db = openDb(state.businessUrls.a), media = new LocalImageStorage(path.join(state.mediaRoot, 'a')), keys: string[] = []
  for (let i = 0; i < 24; i++) keys.push((await saveProductImage(await photo(i), media)).key)
  const groups = await db.category.findMany({ orderBy: { id: 'asc' } })
  for (const [s, site] of a.sites.entries()) for (let i = 0; i < 60; i++) {
    const three = [0, 1, 2].map((k) => keys[(i + k * 5) % 24]), name = `${s ? 'Kite phone' : 'Garden dress'} ${i + 1}`
    const p = await db.product.create({ data: { itemNumber: `SPEED-${s}-${i}`, productName: name, publicName: name, slug: `speed-${s}-${i}`, published: true, publishedAt: new Date(Date.now() - i * 60_000), priceDisplay: 'SHOW_PRICE', sellingPriceUsd: 30 + i, currentQuantity: 5, publicDescription: 'Made up for the speed check. Two sentences are usual here, so there are two.', categoryId: groups[s ? groups.length - 1 : 0].id, imageUrl: imageUrlForKey(three[0]), images: { create: three.map((imageKey, k) => ({ imageKey, isPrimary: k === 0, sortOrder: k, alt: name })) } } })
    await db.websiteOffer.create({ data: { websiteId: site.key, productId: p.id, title: name, priceUsd: 30 + i, imageKeys: three, live: true } })
  }
  const app = await startRealApp(state, 0, { env: { GRACE_ENV: 'production' } }), port = (app.server.address() as AddressInfo).port, bad: string[] = []
  const chrome = process.env.PLAYWRIGHT_CHROMIUM_PATH ?? '/opt/pw-browsers/chromium', again = process.env.AGAIN === '1'
  const known = again ? await chromium.launchPersistentContext(path.join(out, 'visitor'), { executablePath: chrome, args: ['--remote-debugging-port=9333', '--no-proxy-server'] }) : null
  if (known) for (const site of a.sites) { const p = await known.newPage(); await p.goto(`http://${site.host}:${port}/privacy`); await p.evaluate(([k, v]) => localStorage.setItem(k, v), [FEED_GUIDE_STORAGE_KEY, FEED_GUIDE_HIDDEN_VALUE]); await p.close() }
  console.log('| Website | Page | Speed | Ease of use | Good practice | Search | Main picture (s) | Jumps | Busy (ms) | Weight (KB) |\n| -- | -- | -- | -- | -- | -- | -- | -- | -- | -- |')
  for (const [s, site] of a.sites.entries()) for (const [name, url] of [['Home', '/'], ['List', '/shop'], ['Product', `/p/speed-${s}-3`]]) {
    if (process.env.ONLY && process.env.ONLY !== `${site.key}-${name}`) continue
    const got = [] as { cat: number[]; lcp: number; cls: number; tbt: number; kb: number; fails: string[] }[]
    for (let i = 0; i < runs; i++) {
      if (known) { const cdp = await known.newCDPSession(known.pages()[0] ?? await known.newPage()); await cdp.send('Network.clearBrowserCache') }
      const file = path.join(out, `${site.key}-${name}-${i}.json`.toLowerCase())
      await run(process.env.LIGHTHOUSE ?? 'lighthouse', [`http://${site.host}:${port}${url}`, '--quiet', ...(again ? ['--port=9333', '--disable-storage-reset'] : []), `--throttling-method=${process.env.THROTTLING ?? 'simulate'}`, '--output=json', `--output-path=${file}`, '--chrome-flags=--headless=new --no-sandbox --no-proxy-server'], { env: { ...process.env, CHROME_PATH: chrome, NODE_ENV: undefined } as unknown as NodeJS.ProcessEnv })
      const r = JSON.parse(await readFile(file, 'utf8'))
      got.push({ cat: ['performance', 'accessibility', 'best-practices', 'seo'].map((c) => Math.round(r.categories[c].score * 100)), lcp: r.audits['largest-contentful-paint'].numericValue / 1000, cls: r.audits['cumulative-layout-shift'].numericValue, tbt: r.audits['total-blocking-time'].numericValue, kb: r.audits['total-byte-weight'].numericValue / 1024,
        fails: ['accessibility', 'best-practices', 'seo'].flatMap((c) => r.categories[c].auditRefs.filter((x: { id: string; weight: number }) => x.weight && r.audits[x.id].score !== null && r.audits[x.id].score < 1).map((x: { id: string }) => x.id)) })
    }
    const m = got.sort((x, y) => x.cat[0] - y.cat[0])[Math.floor(runs / 2)]
    console.log(`| ${site.name} | ${name} | ${m.cat.join(' | ')} | ${m.lcp.toFixed(1)} | ${m.cls.toFixed(3)} | ${m.tbt.toFixed(0)} | ${m.kb.toFixed(0)} |`)
    if (m.cat[0] < 85 || m.cat.slice(1).some((c) => c < 95) || m.lcp > 2.5 || m.cls > 0.1) bad.push(`${site.name} ${name}: ${m.fails.join(', ') || 'speed'}`)
  }
  console.log(bad.length ? `\nBelow the gate of ZP-495:\n${bad.join('\n')}` : '\nEvery page passes the gate of ZP-495.')
  await known?.close(); await db.$disconnect(); await app.close(); await teardown(); process.exitCode = bad.length ? 1 : 0
}
main().catch(async (e) => { console.error(e); await teardown().catch(() => {}); process.exit(1) })
