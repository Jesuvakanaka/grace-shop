// ZP-1158: the storefront in a real browser, against a production build. Catches what the source and unit tests
// cannot: a page that throws in the browser, a broken product address, a console error, a missing title or alt text,
// or a layout that scrolls sideways on a phone. Data: scripts/storefront-smoke-fixture.ts (slugs smoke-*).
// On the admin and UAT host the storefront is served under /site (src/proxy.ts).
import { test, expect, type Page } from '@playwright/test'

const SITE = '/site'

/** Open a storefront address and collect what went wrong in the browser while it loaded. */
async function open(page: Page, path: string) {
  const problems: string[] = []
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`))
  page.on('console', (m) => {
    // The browser logs the 404 of a not-found page itself; that one is expected.
    if (m.type() === 'error' && !/status of 404/.test(m.text())) problems.push(`console: ${m.text()}`)
  })
  page.on('response', (r) => {
    const url = new URL(r.url())
    if (r.status() >= 500) problems.push(`${r.status()} ${url.pathname}`)
    if (r.status() >= 400 && url.pathname.startsWith('/api/images/')) problems.push(`${r.status()} ${url.pathname}`)
  })
  const response = await page.goto(SITE + path, { waitUntil: 'networkidle' })
  return { response, problems }
}

/** What every storefront page must have, whatever it shows. */
async function expectSoundPage(page: Page, problems: string[]) {
  await expect(page).toHaveTitle(/VYRA/)
  await expect(page.locator('h1').first()).toBeAttached()
  const missingAlt = await page.locator('img:not([alt])').count()
  expect(missingAlt, 'images without alt text').toBe(0)
  const sideways = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  expect(sideways, 'page wider than the screen').toBeLessThanOrEqual(1)
  const broken = await page.evaluate(() => [...document.images].filter((i) => i.complete && i.currentSrc && i.naturalWidth === 0).map((i) => i.currentSrc))
  expect(broken, 'images that failed to load').toEqual([])
  expect(problems).toEqual([])
}

test('the feed shows the published pieces with a real link to each', async ({ page }) => {
  const { response, problems } = await open(page, '')
  expect(response?.status()).toBe(200)
  await expect(page.locator(`a[href$="/p/smoke-piece-1"]`).first()).toBeAttached()
  await expect(page.locator('img').first()).toBeVisible()
  await expectSoundPage(page, problems)
})

test('on a computer the arrow keys move between looks', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'keyboard navigation is for computers')
  const { problems } = await open(page, '')
  const first = await page.locator('[id^="look-"]').first().getAttribute('id')
  // A first visit opens the "How to use VYRA" guide; close it, which hands the keys back to the feed.
  await page.getByRole('button', { name: /got it/i }).click()
  await page.keyboard.press('ArrowDown')
  // The current look goes into the address (#look-<slug>), a moment after the feed settles.
  await expect.poll(() => page.evaluate(() => window.location.hash)).toMatch(/^#look-/)
  expect(await page.evaluate(() => window.location.hash)).not.toBe(`#${first}`)
  await page.keyboard.press('Home')
  await expect.poll(() => page.evaluate(() => window.location.hash)).toBe('')
  expect(problems).toEqual([])
})

test("a piece's address opens it with its own title and details", async ({ page }) => {
  const { response, problems } = await open(page, '/p/smoke-piece-1')
  expect(response?.status()).toBe(200)
  await expect(page.getByText('Smoke denim pinafore').first()).toBeVisible()
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', /\/p\/smoke-piece-1$/)
  await expect(page.locator('meta[property="og:title"]')).toHaveAttribute('content', /Smoke denim pinafore/)
  await expectSoundPage(page, problems)
})

test("a piece's old address redirects to its current one", async ({ page }) => {
  const { response, problems } = await open(page, '/p/smoke-old-pinafore')
  // The server answered the old address with a permanent redirect to the current one. (After it loads, the feed
  // itself rewrites the address bar to the feed's, so the redirect is read from the response, not from page.url().)
  expect(response?.status()).toBe(200)
  expect(new URL(response!.url()).pathname).toMatch(/\/p\/smoke-piece-1$/)
  expect((await response!.request().redirectedFrom()?.response())?.status()).toBe(308)
  expect(problems).toEqual([])
})

for (const [path, heading] of [
  ['/collections/smoke-dresses', null],
  ['/visit', null],
  ['/about', null],
  ['/privacy', /privacy/i],
] as const) {
  test(`${path} loads`, async ({ page }) => {
    const { response, problems } = await open(page, path)
    expect(response?.status()).toBe(200)
    if (heading) await expect(page.locator('h1').first()).toHaveText(heading)
    await expectSoundPage(page, problems)
  })
}

for (const path of ['/p/smoke-no-such-piece', '/no-such-page']) {
  test(`${path} is a proper not-found page`, async ({ page }) => {
    const { response, problems } = await open(page, path)
    expect(response?.status()).toBe(404)
    await expect(page).toHaveTitle(/Page not found/)
    await expectSoundPage(page, problems)
  })
}
