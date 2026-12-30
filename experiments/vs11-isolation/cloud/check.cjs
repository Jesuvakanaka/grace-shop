// Opens the test copy as a customer and as the owner, on a phone. node check.cjs <address of the front page> [folder for pictures]
//   VYRA_DEMO_PASSWORD  optional: without it, only the refusal of a wrong login is checked
const { chromium } = (() => { try { return require('playwright') } catch { return require('playwright-core') } })()
const USER = process.env.VYRA_DEMO_USER ?? 'owner'
const base = new URL(process.argv[2]), out = process.argv[3]
const at = (n) => `${base.protocol}//${n}---${base.host}`
const need = (ok, what) => { if (!ok) throw new Error(what); console.log('ok', what) }
;(async () => {
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {})
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true })
  const p = await ctx.newPage(), errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('response', (r) => { if (r.status() >= 500) errors.push(`${r.status()} ${r.url()}`) })
  const shot = async (n) => { if (out) { await p.waitForTimeout(900); await p.screenshot({ path: `${out}/${n}.png` }) } }
  const tip = async () => { await p.waitForTimeout(900); const b = p.getByRole('button', { name: /got it/i }); if (await b.isVisible().catch(() => false)) await b.click() }
  // The owner's own way: open the settings, choose, save, open them again. A customer looks each time. At the end all is as it was.
  const colours = async (guest) => {
    const pressed = () => p.getByTestId('site-colours-picker').locator('[aria-pressed=true]').evaluateAll((l) => l.map((b) => b.dataset.testid))
    const seen = async () => { await guest.goto(`${at('style')}/?look=${Date.now()}`); return guest.getByTestId('site-colours').textContent() }
    const open = async () => { await p.goto(`${at('office')}/website/sites/a1`); await p.getByTestId('site-colours-picker').scrollIntoViewIfNeeded() }
    const choose = async (colour, background) => {
      await p.getByTestId(`colour-${colour}`).click(); await p.getByTestId(`background-${background}`).click()
      const [answer] = await Promise.all([p.waitForResponse((r) => r.request().method() === 'PATCH' && r.url().endsWith('/api/website/sites/a1')), p.getByRole('button', { name: /^Save/ }).first().click()])
      need(answer.status() === 200, `the owner saves the colour #${colour}`)
    }
    await open(); const was = await pressed(), before = await seen(); need(was.length === 2, `the picker opens and shows the saved choice (${was.join(', ')})`); await shot('8-colours')
    const [colour, background] = was.map((t) => t.replace(/^(colour|background)-/, '')), other = colour === '1d5fd1' ? '8a2442' : '1d5fd1', paper = background === 'white' ? 'cream' : 'white'
    await p.getByTestId(`colour-${other}`).click(); need(await seen() === before, 'a customer sees no change before Save')
    try {
      await choose(other, paper); await open(); need((await pressed()).join() === `colour-${other},background-${paper}`, 'opened again, the picker shows what was saved'); await shot('9-colours-saved')
      need((await seen()).includes(`--color-brand-olive:#${other}`), 'a customer sees the new colour')
    } finally { await open(); await choose(colour, background) }
    need(await seen() === before, 'the first colours are back')
  }
  await p.goto(base.href); need(await p.locator('a').count() === 3, 'front page has three links'); await shot('0-front')
  const other = await p.request.get(`${base.origin}/api/products`); need(other.status() === 404, 'the front address holds no shop data')
  need((await p.request.get(`${at('office')}/api/products`)).status() === 401, 'the back office data needs a login')
  for (const [n, name] of [['style', 'Msasa Style'], ['tech', 'Msasa Tech']]) {
    const r = await p.goto(at(n)); need(r.status() === 200 && /noindex/.test(r.headers()['x-robots-tag'] ?? ''), `${name} opens and is kept out of search engines`)
    await tip(); need((await p.content()).includes(name), `${name} carries its own name`)
    need((await p.getByTestId('site-colours').textContent()).includes(`--color-brand-olive:${n === 'style' ? '#8a2442' : '#1d5fd1'}`), `${name} has its own colours`)
    need(await p.waitForFunction(() => [...document.images].some((i) => i.complete && i.naturalWidth > 100 && i.clientWidth > 100), null, { timeout: 20000 }).then(() => true), `${name} shows photos`); await shot(`1-${n}`)
  }
  await p.goto(at('tech')); await p.getByTestId('home-categories').getByRole('link', { name: /Phones/ }).click(); await p.waitForURL(/collections/)
  await p.getByTestId('search-card').filter({ hasText: 'Kite 7, 8' }).first().click(); await p.getByTestId('product-page').waitFor()
  need(await p.getByTestId('versions').getByRole('link').count() === 3, 'a phone shows its other versions'); await shot('1-product')
  await p.goto(`${at('tech')}/search?q=nova&ram=8`); await p.getByTestId('list-add-card').first().click()
  await p.getByTestId('shop-list').click(); const href = await p.getByTestId('list-send').getAttribute('href')
  need(href.startsWith('https://wa.me/12025550144?text=') && decodeURIComponent(href).includes(`https://tech---${base.hostname}/p/`), 'the WhatsApp message goes to the made-up number and links back here'); await shot('2-list')
  await p.goto(at('office')); await p.locator('input[type=password]').waitFor(); await shot('3-login')
  const signIn = async (password) => { await p.locator('input:not([type=password])').first().fill(USER); await p.locator('input[type=password]').fill(password); await p.keyboard.press('Enter') }
  for (const known of ['made-up-password-a', 'wrong']) need((await p.request.post(`${at('office')}/api/auth/login`, { data: { username: 'owner', password: known }, headers: { origin: at('office') } })).status() === 401, `the login "${known}" is refused`)
  if (process.env.VYRA_DEMO_PASSWORD) {
    await signIn(process.env.VYRA_DEMO_PASSWORD); await p.waitForFunction(() => !document.querySelector('input[type=password]')); await shot('4-office')
    need((await p.request.get(`${at('office')}/api/products`)).status() === 200, `the ${USER} is signed in`)
    await p.goto(`${at('office')}/products`); await p.getByText('Kite 7').first().waitFor(); await shot('5-products')
    if (USER !== 'helper') { await p.goto(`${at('office')}/website`); await p.getByText('Msasa Tech').first().waitFor(); await shot('6-websites')
      await p.goto(`${at('office')}/website/sites/a1`); await p.getByTestId('site-try').waitFor(); await p.getByText('Technology', { exact: true }).first().click()
      const [tried] = await Promise.all([ctx.waitForEvent('page'), p.getByTestId('site-try').click()]); await tried.waitForURL(`${at('style')}/`); await tried.getByTestId('shop-header').waitFor()
      need(await tried.getByText('Only you see this').isVisible(), 'the owner sees a new design on their own products'); if (out) await tried.screenshot({ path: `${out}/7-try.png` })
      const guest = await (await browser.newContext()).newPage(); await guest.goto(at('style')); need(await guest.getByTestId('shop-header').count() === 0 && await guest.getByText('Only you see this').count() === 0, 'a customer sees no change')
      await tried.getByRole('link', { name: 'Stop' }).click(); await tried.getByText('Only you see this').waitFor({ state: 'detached' }); need(await tried.getByTestId('shop-header').count() === 0, 'Stop brings the saved design back')
      await colours(guest)
    }
  }
  need(!errors.length, `no page errors ${errors.join(' | ')}`)
  await browser.close()
})().catch((e) => { console.error('FAILED', String(e.message).slice(0, 600)); process.exit(1) })
