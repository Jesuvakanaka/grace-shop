// ZP-1120 (MM-15-AC2): demo and test servers cannot contact live accounts. Pure, plus a sweep of the source files.
import { describe, test } from 'node:test'
import assert from 'node:assert'
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs'
import { join, relative } from 'node:path'
import { serverEnvironment, isProductionServer } from '../src/lib/marketing/environment'
import { checkCanGoLive, checkCanSync, liveAllowedByEnv } from '../src/lib/marketing/flags'
import { checkPixelGate } from '../src/lib/marketing/connectors/meta-pixel'
import { liveFetch } from '../src/lib/marketing/live-fetch'
import { liveBlockers } from '../src/lib/marketing/ui'
import { WebsiteError } from '../src/lib/website/http'

const ready = { settings: { liveEnabled: true }, channel: { status: 'CONNECTED', credentialsEnc: 'x' }, post: { approvedBy: 'owner', approvedAt: new Date() } }

describe('ZP-1120 MM-15-AC2: only the live shop may contact real accounts', () => {
  test('only GRACE_ENV=production, exactly, is the live shop; missing, misspelt or other names fail closed with one plain line', () => {
    assert.deepStrictEqual(serverEnvironment({ GRACE_ENV: 'production' }), { production: true, name: 'production', note: null })
    for (const [value, words] of [[undefined, /not marked as the live shop/], ['', /not marked as the live shop/], ['prod', /"prod" is not one the app knows/], ['Production', /"Production" is not one the app knows/], [' production', /is not one the app knows/],
      ['uat', /the test copy \(UAT\), not the live shop/], ['demo', /a demo copy/], ['test', /an automated test run/], ['development', /developer/]] as const) {
      const s = serverEnvironment({ GRACE_ENV: value })
      assert.strictEqual(s.production, false, String(value))
      assert.match(s.note ?? '', words)
      assert.match(s.note ?? '', /nothing goes out to real accounts\.$/)
      assert.ok(!/\n/.test(s.note ?? ''), 'one line')
      assert.strictEqual(isProductionServer({ GRACE_ENV: value }), false)
    }
  })

  test('the go-live gate, the product sync gate and the pixel refuse off the live shop even with every switch on, and say why', () => {
    for (const GRACE_ENV of [undefined, 'uat', 'demo', 'test', 'prod']) {
      const env = { GRACE_ENV, GRACE_MARKETING_LIVE: 'true' }
      assert.strictEqual(liveAllowedByEnv(env), false)
      const live = checkCanGoLive({ ...ready, env })
      assert.ok(!live.ok && /nothing goes out to real accounts/.test(live.reason), String(GRACE_ENV))
      const sync = checkCanSync({ settings: ready.settings, channel: ready.channel, actor: { username: 'o', role: 'OWNER' }, env } as Parameters<typeof checkCanSync>[0])
      assert.ok(!sync.ok && /nothing goes out to real accounts/.test(sync.reason))
      const pixel = checkPixelGate({ settings: { liveEnabled: true, metaPixelId: '123456789' }, channel: { status: 'CONNECTED', credentialsEnc: 'x' }, env } as Parameters<typeof checkPixelGate>[0])
      assert.ok(!pixel.ok && /nothing goes out to real accounts/.test(pixel.reason))
    }
    const prod = { GRACE_ENV: 'production', GRACE_MARKETING_LIVE: 'true' }
    assert.strictEqual(liveAllowedByEnv(prod), true)
    assert.deepStrictEqual(checkCanGoLive({ ...ready, env: prod }), { ok: true })
    const off = checkCanGoLive({ ...ready, env: { GRACE_ENV: 'production' } })
    assert.ok(!off.ok && /GRACE_MARKETING_LIVE is not "true"/.test(off.reason), 'on the live shop the switch still has to be on')
  })

  test('the screen lists the server reason in plain words', () => {
    assert.deepStrictEqual(liveBlockers({ env: false, envReason: serverEnvironment({ GRACE_ENV: 'uat' }).note, settings: true, connectedChannels: 1 }),
      ['This server is the test copy (UAT), not the live shop, so nothing goes out to real accounts.'])
  })

  test('the one network door refuses before anything leaves a server that is not the live shop', async () => {
    const real = globalThis.fetch
    let called = 0
    globalThis.fetch = (async () => { called++; return new Response('{}') }) as typeof fetch
    try {
      for (const GRACE_ENV of [undefined, 'uat', 'test', 'demo', 'staging']) {
        await assert.rejects(() => liveFetch({ GRACE_ENV, GRACE_MARKETING_LIVE: 'true' })('https://graph.facebook.com/v21.0/me'),
          (e: unknown) => e instanceof WebsiteError && e.status === 409 && /nothing goes out to real accounts/.test(e.message))
      }
      assert.strictEqual(called, 0, 'no request was made')
      await liveFetch({ GRACE_ENV: 'production' })('https://example.invalid/')
      assert.strictEqual(called, 1, 'on the live shop the request goes through')
    } finally { globalThis.fetch = real }
  })
})

// ─── The sweep: nothing on the server side of the hub reaches the network except through liveFetch ───────────────
const root = process.cwd()
const walk = (d: string, out: string[] = []): string[] => {
  if (!existsSync(d)) return out
  for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p, out); else if (/\.(ts|tsx|js|mjs)$/.test(f)) out.push(p) }
  return out
}
const serverFiles = [
  ...walk(join(root, 'src/lib/marketing')),
  ...walk(join(root, 'src/app/api/marketing')),
  ...walk(join(root, 'src/app/api/public/marketing')),
  ...readdirSync(join(root, 'scripts')).filter((f) => /^marketing-.*\.ts$/.test(f)).map((f) => join(root, 'scripts', f)),
]
const rel = (p: string) => relative(root, p)
const DOOR = join('src', 'lib', 'marketing', 'live-fetch.ts')
const RESTORE_DRILL = join('scripts', 'marketing-restore-drill.ts')

/** The code alone: comments and the text of strings removed (a template's ${...} parts are kept, as they are code). */
function codeOnly(src: string): string {
  let out = ''
  const stack: ('code' | 'tpl')[] = ['code']
  let depth = 0
  for (let i = 0; i < src.length; i++) {
    const c = src[i], n = src[i + 1]
    if (stack[stack.length - 1] === 'tpl') {
      if (c === '\\') { i++; continue }
      if (c === '`') { stack.pop(); out += '``'; continue }
      if (c === '$' && n === '{') { stack.push('code'); depth = 0; out += ' '; i++; continue }
      if (c === '\n') out += '\n'
      continue
    }
    if (c === '/' && n === '/') { while (i < src.length && src[i] !== '\n') i++; out += '\n'; continue }
    if (c === '/' && n === '*') { i += 2; while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) i++; i++; out += ' '; continue }
    if (c === "'" || c === '"') {
      const q = c; let text = ''
      for (i++; i < src.length && src[i] !== q; i++) { if (src[i] === '\\') { text += src[i + 1]; i++ } else text += src[i] }
      // A string that names a network module or the fetch property is kept as a marker the rules can see.
      out += /^(node:)?(https?|net|tls|http2|dgram)$|^(node-fetch|undici|axios|got|ky|superagent|request)$|^fetch$/.test(text) ? `"${text}"` : '""'
      continue
    }
    if (c === '`') { stack.push('tpl'); out += '`'; continue }
    if (stack.length > 1) {
      if (c === '{') depth++
      if (c === '}') { if (depth === 0) { stack.pop(); out += ' '; continue } depth-- }
    }
    out += c
  }
  return out
}

/** Every way this code could reach the network or the global object without the door. Empty when there is none. */
function networkProblems(src: string): string[] {
  const code = codeOnly(src)
  const found: string[] = []
  // The identifier fetch on its own: only allowed as a property name or a field (`fetch:` / `fetch?:`), never as a
  // value, a call, a shorthand `{ fetch }` or a renamed copy. `x.fetch` is a member, not the global.
  for (const m of code.matchAll(/(?<![.\w$"])fetch(?![\w$"])/g)) {
    const after = code.slice((m.index ?? 0) + 5)
    if (!/^\s*\??:/.test(after)) found.push(`bare fetch: ${code.slice(Math.max(0, (m.index ?? 0) - 20), (m.index ?? 0) + 25).replace(/\s+/g, ' ').trim()}`)
  }
  // The global object by any name, used as a value (a key named `window:` is fine).
  for (const m of code.matchAll(/(?<![.\w$])(globalThis|global|window|self)(?![\w$])(?!\s*\??:)/g)) found.push(`global object: ${m[1]}`)
  if (/\beval\s*\(|\bnew\s+Function\s*\(|\bFunction\s*\(/.test(code)) found.push('eval or Function')
  if (/["'](node:)?(https?|net|tls|http2|dgram)["']|["'](node-fetch|undici|axios|got|ky|superagent|request)["']/.test(code) && /\b(from|import|require)\b/.test(code)) {
    for (const m of code.matchAll(/(?:from|import\s*\(|require\s*\()\s*["']((?:node:)?(?:https?|net|tls|http2|dgram)|node-fetch|undici|axios|got|ky|superagent|request)["']/g)) found.push(`network module: ${m[1]}`)
  }
  return found
}

describe('ZP-1120 MM-15-AC2: sweep of every provider path', () => {
  test('the sweep sees the connectors, Quick post (advert and send), Stop all marketing, and the jobs', () => {
    const names = serverFiles.map(rel)
    for (const must of ['src/lib/marketing/connectors/meta-ads.ts', 'src/lib/marketing/connectors/sms-twilio.ts', 'src/lib/marketing/connectors/email-brevo.ts',
      'src/lib/marketing/connectors/whatsapp-cloud.ts', 'src/lib/marketing/connectors/google-ads.ts', 'src/lib/marketing/quick-db.ts', 'src/lib/marketing/quick-advert.ts',
      'src/app/api/marketing/quick/advert/route.ts', 'src/lib/marketing/halt.ts', 'src/app/api/marketing/halt/route.ts', 'scripts/marketing-run.ts', 'scripts/marketing-results.ts']) {
      assert.ok(names.includes(join(...must.split('/'))), `${must} is in the sweep`)
    }
    assert.ok(serverFiles.length > 60)
  })

  test('the rule itself rejects every way round the door it knows of, and accepts the hub\'s own patterns', () => {
    const bad = [
      ['shorthand hands the global fetch over', 'return syncAd(prisma, id, actor, { fetch })'],
      ['the global fetch under another name', 'const f2 = fetch\nawait f2(url)'],
      ['global fetch by index', "await globalThis['fetch'](url)"],
      ['global fetch by property', 'await global.fetch(url)'],
      ['globalThis by property', 'await globalThis.fetch(url)'],
      ['window or self', 'await self.fetch(url)'],
      ['a direct call', 'await fetch(url)'],
      ['handed over as a value', 'run({ fetch: fetch })'],
      ['inside a template expression', 'const t = `${await fetch(url)}`'],
      ['an HTTP module', "import https from 'node:https'"],
      ['a dynamic import of one', "const h = await import('undici')"],
      ['eval', "eval('fet' + 'ch')(url)"],
    ]
    for (const [why, code] of bad) assert.ok(networkProblems(code).length > 0, `must reject: ${why}`)
    const good = [
      'const res = await ctx.fetch(url, init)',
      'return { credentials, fetch: deps.fetch, gate }',
      'interface Deps { fetch: FetchLike; now?: Date }',
      'out = await transitionAdAction(db, id, "submit", actor, { fetch: noFetch, now })',
      '// we never fetch here\nconst note = "fetch nothing"',
      'const s = `fetch ${ctx.fetch.name}`',
      'window: { from: input.from, to: input.to }',
    ]
    for (const code of good) assert.deepStrictEqual(networkProblems(code), [], code)
  })

  test('no server file of the hub reaches the network, or the global object, except through the door', () => {
    const offenders = serverFiles.filter((p) => rel(p) !== DOOR && rel(p) !== RESTORE_DRILL).flatMap((p) => networkProblems(readFileSync(p, 'utf8')).map((w) => `${rel(p)}: ${w}`))
    assert.deepStrictEqual(offenders, [])
  })

  test('every route and job that hands a fetch to the hub hands it liveFetch()', () => {
    const entry = serverFiles.filter((p) => rel(p).startsWith(join('src', 'app')) || rel(p).startsWith('scripts'))
    const bad: string[] = []
    for (const p of entry) {
      if (rel(p) === RESTORE_DRILL) continue
      const code = codeOnly(readFileSync(p, 'utf8'))
      for (const m of code.matchAll(/(?<![.\w$])fetch\s*\??:\s*([^,}\n]+)/g)) if (!/^liveFetch\(\)/.test(m[1].trim())) bad.push(`${rel(p)}: fetch: ${m[1].trim()}`)
    }
    assert.deepStrictEqual(bad, [])
  })

  test('Quick post never hands out a network fetch: its advert submit uses a stand-in that throws', () => {
    const quick = readFileSync(join(root, 'src/lib/marketing/quick-db.ts'), 'utf8')
    assert.match(quick, /const noFetch = \(async \(\) => \{ throw new Error/)
    for (const m of quick.matchAll(/\bfetch\s*:\s*([^,}\n]+)/g)) assert.strictEqual(m[1].trim(), 'noFetch')
  })
})

// ─── The door's refusal reaches the owner as it is: never "could not reach the platform", never an unknown outcome ──
import { smsTwilioConnector } from '../src/lib/marketing/connectors/sms-twilio'
import { lookupPage } from '../src/lib/marketing/connectors/meta-graph'
import { googleJson } from '../src/lib/marketing/connectors/google-oauth'
import { networkFailure } from '../src/lib/marketing/connectors/common'
import { NotLiveShopError } from '../src/lib/marketing/live-fetch'

describe('ZP-1120 MM-15-AC2: a refusal at the door is certain and plain', () => {
  const uat = { GRACE_ENV: 'uat' }
  const note = /This server is the test copy \(UAT\), not the live shop/

  test('a text message whose gate passed but whose server is UAT is refused with the plain reason, not as an unknown outcome', async () => {
    const saved = { env: process.env.GRACE_ENV, live: process.env.GRACE_MARKETING_LIVE }
    process.env.GRACE_ENV = 'production'; process.env.GRACE_MARKETING_LIVE = 'true' // the gate's own view passes; the door is UAT
    try {
      const r = await smsTwilioConnector.send!({ to: '+263770000000', toName: null, text: 'x', subject: null, templateName: null, templateLanguage: 'en', templateVars: [], unsubscribeUrl: null },
        { credentials: { accountSid: 'AC' + 'a'.repeat(32), authToken: 'b'.repeat(32), from: '+15005550006' }, externalId: null, config: null, fetch: liveFetch(uat),
          gate: { settings: { liveEnabled: true }, channel: { status: 'CONNECTED', credentialsEnc: 'v1:x' }, post: { approvedBy: 'owner', approvedAt: new Date() } } } as never)
      assert.strictEqual(r.ok, false)
      assert.match((r as { error: string }).error, note)
      assert.ok(!(r as { uncertain?: boolean }).uncertain, 'nothing left the server, so the outcome is known')
    } finally {
      if (saved.env === undefined) delete process.env.GRACE_ENV; else process.env.GRACE_ENV = saved.env
      if (saved.live === undefined) delete process.env.GRACE_MARKETING_LIVE; else process.env.GRACE_MARKETING_LIVE = saved.live
    }
  })

  test('connecting Meta or calling Google on a test copy says so, instead of "could not reach"', async () => {
    await assert.rejects(() => lookupPage(liveFetch(uat), 'token', '12345'), (e: unknown) => e instanceof NotLiveShopError && note.test(e.message))
    await assert.rejects(() => googleJson(liveFetch(uat), 'GET', 'https://merchantapi.googleapis.com/x', 'token'), (e: unknown) => e instanceof NotLiveShopError && note.test(e.message))
    const f = networkFailure('Twilio', new NotLiveShopError('This server is a demo copy, not the live shop, so nothing goes out to real accounts.'))
    assert.deepStrictEqual(f, { ok: false, retryable: false, error: 'This server is a demo copy, not the live shop, so nothing goes out to real accounts.' })
  })
})
