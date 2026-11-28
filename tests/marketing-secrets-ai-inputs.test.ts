// ZP-1120 (MM-15-AC4): tokens are protected with their own key (no JWT_SECRET fallback in production), and secrets,
// email addresses and phone numbers never reach a model or a log line about one. Pure: env changes are put back.
import { describe, test, afterEach } from 'node:test'
import assert from 'node:assert'
import { createCipheriv, hkdfSync, randomBytes } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import Anthropic from '@anthropic-ai/sdk'
import { legacyMarketingKeyMaterial, marketingKeyMaterial } from '../src/lib/marketing/keys'
import { decryptSecret, encryptSecret } from '../src/lib/marketing/secrets'
import { signUnsubscribeToken, verifyUnsubscribeToken } from '../src/lib/marketing/unsubscribe'
import { REMOVED_MARKER_MESSAGE, redactForLog, redactForModel } from '../src/lib/security/model-input'
import { validateAdCopy } from '../src/lib/marketing/ai/ad-copy'
import { callJson } from '../src/lib/marketing/ai/call'
import { writeListing } from '../src/lib/ai/listing-text'

const env = process.env as Record<string, string | undefined>
const KEYS = ['MARKETING_TOKEN_KEY', 'JWT_SECRET', 'NODE_ENV', 'ANTHROPIC_API_KEY'] as const
const saved = Object.fromEntries(KEYS.map((k) => [k, env[k]]))
afterEach(() => { for (const k of KEYS) { if (saved[k] === undefined) delete env[k]; else env[k] = saved[k] } })

const JWT = 'zp1120-jwt-secret-0123456789abcdef0123456789'
const OWN = 'zp1120-marketing-key-0123456789abcdef01234567'
const prod = (own?: string) => { env.NODE_ENV = 'production'; env.JWT_SECRET = JWT; if (own === undefined) delete env.MARKETING_TOKEN_KEY; else env.MARKETING_TOKEN_KEY = own }

/** A token saved the way the code did before this change: key material straight from JWT_SECRET. */
function oldEncrypt(plain: string, secret: string): string {
  const k = Buffer.from(hkdfSync('sha256', secret, Buffer.alloc(0), 'grace-marketing-tokens-v1', 32))
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', k, iv)
  const data = Buffer.concat([c.update(plain, 'utf8'), c.final()])
  return `v1:${iv.toString('base64')}:${c.getAuthTag().toString('base64')}:${data.toString('base64')}`
}

describe('ZP-1120 MM-15-AC4: the token key', () => {
  test('production without MARKETING_TOKEN_KEY refuses to encrypt a new token or sign a new link (no JWT_SECRET fallback)', () => {
    prod()
    assert.throws(() => marketingKeyMaterial(), /MARKETING_TOKEN_KEY must be set outside development\/test/)
    assert.throws(() => encryptSecret('EAAtoken'), /MARKETING_TOKEN_KEY/)
    assert.throws(() => signUnsubscribeToken(5, 'SMS'), /MARKETING_TOKEN_KEY/)
  })

  test('a key shorter than 32 characters is refused everywhere', () => {
    env.NODE_ENV = 'development'
    env.MARKETING_TOKEN_KEY = 'short'
    assert.throws(() => marketingKeyMaterial(), /at least 32/)
  })

  test('development and test may use the session secret, so local work needs no extra setup', () => {
    env.NODE_ENV = 'test'
    env.JWT_SECRET = JWT
    delete env.MARKETING_TOKEN_KEY
    assert.strictEqual(decryptSecret(encryptSecret('hello')), 'hello')
    assert.strictEqual(legacyMarketingKeyMaterial(), null)
  })

  test('with its own key, new tokens cannot be read with JWT_SECRET alone', () => {
    prod(OWN)
    const enc = encryptSecret('EAAnew')
    assert.strictEqual(decryptSecret(enc), 'EAAnew')
    env.MARKETING_TOKEN_KEY = 'zp1120-a-different-key-0123456789abcdefghijk'
    assert.throws(() => decryptSecret(enc), /could not be decrypted/)
  })

  test('a token saved before the change (JWT_SECRET key) is still readable, with or without the new key', () => {
    const old = oldEncrypt('EAAold', JWT)
    prod(OWN)
    assert.strictEqual(decryptSecret(old), 'EAAold')
    prod()
    assert.strictEqual(decryptSecret(old), 'EAAold', 'connected channels keep working until the key is set')
  })

  test('an unsubscribe link sent before the change still works; new links use the new key', () => {
    env.NODE_ENV = 'test'; env.JWT_SECRET = JWT; delete env.MARKETING_TOKEN_KEY
    const oldLink = signUnsubscribeToken(42, 'EMAIL')
    prod(OWN)
    assert.deepStrictEqual(verifyUnsubscribeToken(oldLink), { contactId: 42, channel: 'EMAIL' })
    const newLink = signUnsubscribeToken(42, 'EMAIL')
    assert.notStrictEqual(newLink, oldLink)
    assert.deepStrictEqual(verifyUnsubscribeToken(newLink), { contactId: 42, channel: 'EMAIL' })
    prod()
    assert.deepStrictEqual(verifyUnsubscribeToken(oldLink), { contactId: 42, channel: 'EMAIL' }, 'old links work even before the key is set')
    assert.strictEqual(verifyUnsubscribeToken(newLink), null)
  })
})

describe('ZP-1120 MM-15-AC4: what reaches a model', () => {
  test('configured secret values and known token shapes are removed', () => {
    const e = { JWT_SECRET: JWT, OPENAI_API_KEY: 'sk-proj-abcdefghijklmnopqrstuvwx', SHOP_NAME: 'VYRA' }
    const out = redactForModel(`a ${JWT} b sk-ant-api03-ABCDEFGHIJKLMNOPQRSTUV c EAAB1234567890abcdefghijklmn d eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.abcdefghijklmnop e Bearer abcdefghijklmnopqrstuvwxyz f postgresql://u:p@host:5432/db g ya29.abcdefghijklmnopqrstuvwxyz`, e)
    for (const leaked of [JWT, 'sk-ant', 'EAAB12', 'eyJhbG', 'abcdefghijklmnopqrstuvwxyz', 'u:p@host']) assert.ok(!out.includes(leaked), leaked)
    assert.match(out, /^a \[secret removed\] b \[key removed\] c \[token removed\] d \[token removed\] e Bearer \[token removed\] f \[connection string removed\] g \[token removed\]$/)
    assert.ok(redactForModel('VYRA', e).includes('VYRA'), 'a short, ordinary setting is not treated as a secret')
  })

  test('email addresses and phone numbers are removed; prices, sizes, codes and dates stay', () => {
    const out = redactForModel('Ask Rudo at rudo.m@example.com or +263 77 123 4567 or 077 123 4567. Price $30, sizes 8-10, code ZPWV2-123456789, 28/11/2026, 100% cotton, 2 for $50.', {})
    assert.strictEqual(out, 'Ask Rudo at [email removed] or [phone removed] or [phone removed]. Price $30, sizes 8-10, code ZPWV2-123456789, 28/11/2026, 100% cotton, 2 for $50.')
  })

  test('local phone numbers are removed in their real shapes, and sizes, measurements, item numbers and references stay', () => {
    for (const phone of ['0771234567', '0771 234 567', '077 123 4567', '078-123-4567', 'WhatsApp: 263771234567', 'call me on 242 703 412'])
      assert.match(redactForModel(`Order: ${phone}.`, {}), /\[phone removed\]/, phone)
    for (const keep of ['Chest 090 100 110 cm', 'Sizes 032 034 036', 'SKU 040 123 456', 'Item 0123456789', 'Ref V-0771234567', 'Waist 070 075 080', 'Lengths 075 080 085 cm', 'Batch 07/11/2026', 'Order 0771234567890'])
      assert.strictEqual(redactForModel(keep, {}), keep, keep)
  })

  test('a model answer that repeats a removal marker is refused, wherever the output is checked', async () => {
    const answering = (text: string) => ({ messages: { create: async () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text }], usage: { input_tokens: 1, output_tokens: 1 } }) } }) as unknown as Pick<Anthropic, 'messages'>
    env.JWT_SECRET = JWT
    // Posts, checks, the one-liner, the selling profile and product capture all read answers through callJson.
    await assert.rejects(() => callJson({ system: 's', prompt: 'p', schema: {}, name: 't', task: 't' }, { client: answering('{"posts":[{"text":"Message us on [phone removed] to order."}]}') }), (e: Error) => e.message === REMOVED_MARKER_MESSAGE)
    await assert.rejects(() => callJson({ system: 's', prompt: 'p', schema: {}, name: 't', task: 't' }, { client: answering('{"text":"Write to [Email Removed]"}') }), (e: Error) => e.message === REMOVED_MARKER_MESSAGE)
    const ok = await callJson({ system: 's', prompt: 'p', schema: {}, name: 't', task: 't' }, { client: answering('{"text":"Message us to order."}') })
    assert.strictEqual(ok.text, '{"text":"Message us to order."}')
    // Listings.
    await assert.rejects(() => writeListing({ references: [], categories: [], notes: 'n', listingType: 'IN_STOCK', client: answering(JSON.stringify({ name: 'Dress', description: 'Call [phone removed].', categoryId: null, sizes: null, fabric: null, colour: null })) }), (e: Error) => e.message === REMOVED_MARKER_MESSAGE)
    // Ad copy.
    assert.throws(() => validateAdCopy({ headline: 'New in', primaryText: 'WhatsApp [phone removed] today.', description: null }), (e: Error) => e.message === REMOVED_MARKER_MESSAGE)
  })

  test('log lines about a failed call are redacted and short', () => {
    assert.strictEqual(redactForLog(new Error(`bad key ${OWN}`), { MARKETING_TOKEN_KEY: OWN }), 'bad key [secret removed]')
    assert.ok(redactForLog('x'.repeat(900), {}).length <= 500)
  })

  test('the marketing writer path sends redacted text, whatever the brief holds', async () => {
    env.JWT_SECRET = JWT
    let sent = ''
    const client = { messages: { create: async (b: { system: string; messages: { content: { type: string; text?: string }[] }[] }) => {
      sent = b.system + '\n' + b.messages[0].content.map((c) => c.text ?? '').join('')
      return { stop_reason: 'end_turn', content: [{ type: 'text', text: '{}' }], usage: { input_tokens: 1, output_tokens: 1 } }
    } } } as unknown as Pick<Anthropic, 'messages'>
    await callJson({ system: `You write for VYRA. Call 0771234567.`, prompt: `Brief: email me at owner@example.com, key ${JWT}`, schema: {}, name: 't', task: 't' }, { client })
    assert.ok(!sent.includes(JWT) && !sent.includes('owner@example.com') && !sent.includes('0771234567'), sent)
    assert.match(sent, /\[email removed\]/)
  })

  test('the listing writer sends redacted notes', async () => {
    let sent = ''
    const client = { messages: { create: async (b: { messages: { content: { type: string; text?: string }[] }[] }) => {
      sent = b.messages[0].content.map((c) => c.text ?? '').join('')
      return { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ name: 'Dress', description: 'A dress.', categoryId: null, sizes: null, fabric: null, colour: null }) }], usage: { input_tokens: 1, output_tokens: 1 } }
    } } } as unknown as Pick<Anthropic, 'messages'>
    await writeListing({ references: [], categories: [], notes: 'Supplier: +263 71 555 0000, orders@supplier.example', listingType: 'IN_STOCK', client }).catch(() => undefined)
    assert.ok(sent.length > 0, 'the request was made')
    assert.ok(!sent.includes('555 0000') && !sent.includes('orders@supplier.example'), sent)
  })
})

describe('ZP-1120 MM-15-AC4: the UAT stopgap', () => {
  test('MARKETING_TOKEN_KEY_FALLBACK=jwt lets a deployment without the key keep working, and only that value does', () => {
    prod()
    env.MARKETING_TOKEN_KEY_FALLBACK = 'jwt'
    try {
      assert.strictEqual(decryptSecret(encryptSecret('EAAuat')), 'EAAuat')
      assert.strictEqual(legacyMarketingKeyMaterial(), null)
      env.MARKETING_TOKEN_KEY_FALLBACK = 'yes'
      assert.throws(() => encryptSecret('x'), /MARKETING_TOKEN_KEY must be set/)
    } finally { delete env.MARKETING_TOKEN_KEY_FALLBACK }
  })
  test('the fallback is set for UAT only', () => {
    const wf = path.join(__dirname, '..', '.github', 'workflows')
    const using = fs.readdirSync(wf).filter((f) => fs.readFileSync(path.join(wf, f), 'utf8').includes('MARKETING_TOKEN_KEY_FALLBACK'))
    assert.deepStrictEqual(using, ['deploy-uat.yml'])
  })
})
