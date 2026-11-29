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

  test('no server file of the hub calls the global fetch, another HTTP client, or a socket; only the door does', () => {
    const direct = /(?<![.\w])fetch\s*\(|globalThis\.fetch|\bwindow\.fetch|from ['"](node-fetch|undici|axios|got|http|https|node:http|node:https|net|node:net|tls|node:tls)['"]|require\(['"](node-fetch|undici|axios|got|https?|node:https?)['"]\)/
    const offenders = serverFiles.filter((p) => rel(p) !== DOOR && rel(p) !== RESTORE_DRILL && direct.test(readFileSync(p, 'utf8'))).map(rel)
    assert.deepStrictEqual(offenders, [])
  })

  test('every route and job that hands a fetch to the hub hands it liveFetch()', () => {
    const entry = serverFiles.filter((p) => rel(p).startsWith(join('src', 'app')) || rel(p).startsWith('scripts'))
    const bad: string[] = []
    for (const p of entry) {
      const src = readFileSync(p, 'utf8')
      for (const m of src.matchAll(/\bfetch\s*:\s*([^,}\n]+)/g)) if (!/^liveFetch\(\)/.test(m[1].trim())) bad.push(`${rel(p)}: fetch: ${m[1].trim()}`)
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
