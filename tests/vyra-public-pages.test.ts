// ZP-495: what the browser and search engines are told on Vyra's websites (pure parts).
// The whole of it, on the real build: experiments/vs11-isolation/public-safety.test.ts.
import assert from 'node:assert'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { BASE_HEADERS, pagePolicy, refuseNonsense, withBaseHeaders } from '../src/lib/security-headers'
import { mayBeFound, robotsText, sitemapXml } from '../src/lib/websites/search-engines'

test('a page runs only its own named scripts; the ad pixel only where a shop uses it', () => {
  const p = pagePolicy('abc'), scripts = /script-src[^;]*/.exec(p)![0]
  assert.match(scripts, /'nonce-abc'/); assert.doesNotMatch(scripts, /unsafe/); assert.doesNotMatch(p, /facebook|https?:/); assert.match(p, /frame-ancestors 'none'/)
  assert.match(pagePolicy('abc', { ads: true }), /connect\.facebook\.net/); assert.match(pagePolicy('abc', { dev: true }), /'unsafe-eval'/)
})

test('the base headers fill what an answer leaves out, and change nothing it says itself; nonsense is refused', async () => {
  const server = http.createServer((req, res) => {
    withBaseHeaders(res)
    if (refuseNonsense(req, res)) return
    res.writeHead(200, req.url === '/own' ? { 'Content-Security-Policy': "default-src 'self'" } : {}).end('ok')
  }).listen(0)
  await new Promise((r) => server.once('listening', r))
  const ask = (path: string, method = 'GET') => new Promise<http.IncomingMessage>((ok, no) => http.request({ port: (server.address() as AddressInfo).port, host: '127.0.0.1', path, method }, (r) => { r.resume(); ok(r) }).on('error', no).end())
  try {
    const plain = await ask('/'), own = await ask('/own')
    for (const [k, v] of Object.entries(BASE_HEADERS)) assert.strictEqual(plain.headers[k.toLowerCase()], v)
    assert.match(String(own.headers['x-frame-options']), /DENY/)
    assert.strictEqual((await ask('/p/%')).statusCode, 400); assert.strictEqual((await ask('/%C3%A9?x=%')).statusCode, 200); assert.strictEqual((await ask('/', 'TRACE')).statusCode, 405)
    assert.strictEqual(own.headers['content-security-policy'], "default-src 'self'")
  } finally { server.close() }
})

test('only a customer\'s website on the live server may be found', () => {
  const was = process.env.GRACE_MULTI_BUSINESS
  try {
    process.env.GRACE_MULTI_BUSINESS = 'true'
    assert.strictEqual(mayBeFound({ GRACE_ENV: 'production' }), true); assert.strictEqual(mayBeFound({ GRACE_ENV: 'uat' }), false); assert.strictEqual(mayBeFound({}), false)
    delete process.env.GRACE_MULTI_BUSINESS
    assert.strictEqual(mayBeFound({ GRACE_ENV: 'production' }), false)
  } finally { if (was === undefined) delete process.env.GRACE_MULTI_BUSINESS; else process.env.GRACE_MULTI_BUSINESS = was }
  assert.strictEqual(robotsText('a.example', false), 'User-agent: *\nDisallow: /\n'); assert.match(robotsText('a.example', true), /Sitemap: https:\/\/a\.example\/sitemap\.xml/)
  assert.match(sitemapXml('a.example', ['/p/a&b']), /<loc>https:\/\/a\.example\/p\/a&#38;b<\/loc>/)
})
