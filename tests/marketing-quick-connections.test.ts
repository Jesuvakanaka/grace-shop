// ZP-1131 Quick post Connections: every channel has plain words, the state and "Ready: N of M" are right,
// and the Test button checks only what is saved (it never contacts the platform). Pure, no database.
import { describe, test } from 'node:test'
import assert from 'node:assert'
import { CHANNELS } from '../src/lib/marketing/channels'
import { CONNECTION_INFO, QUICK_PLACES, connectionState, readyCount, testConnection } from '../src/lib/marketing/quick-connections'

const item = (kind: string, effectiveStatus: string) => ({ ...CHANNELS.find((c) => c.kind === kind)!, effectiveStatus })

describe('Connections', () => {
  test('every channel the hub knows has what you need and the platform wait in plain words', () => {
    for (const c of CHANNELS) {
      const info = CONNECTION_INFO[c.kind]
      assert.ok(info, `${c.kind} has no plain words`)
      assert.ok(info.need.length > 10 && info.wait.length > 3 && info.useFor.length > 3)
    }
  })

  test('the state: connected, you post it, problem, not connected, coming soon', () => {
    assert.strictEqual(connectionState(item('FACEBOOK_PAGE', 'CONNECTED')), 'READY')
    assert.strictEqual(connectionState(item('WHATSAPP_STATUS', 'MANUAL')), 'BY_HAND')
    assert.strictEqual(connectionState(item('FACEBOOK_PAGE', 'ERROR')), 'PROBLEM')
    assert.strictEqual(connectionState(item('FACEBOOK_PAGE', 'NOT_CONNECTED')), 'NOT_CONNECTED')
    const noConnector = CHANNELS.find((c) => c.mode === 'api' && !c.connector)
    if (noConnector) assert.strictEqual(connectionState({ ...noConnector, effectiveStatus: 'NOT_CONNECTED' }), 'COMING_SOON')
  })

  test('ready counts connected channels and the ones you post yourself', () => {
    const r = readyCount([item('FACEBOOK_PAGE', 'CONNECTED'), item('INSTAGRAM', 'NOT_CONNECTED'), item('WHATSAPP_STATUS', 'MANUAL')])
    assert.deepStrictEqual(r, { ready: 2, total: 3, connected: 1, byHand: 1 })
  })

  test('the Test button: plain checks, says it sends nothing, and reports why posting stays off', () => {
    const off = testConnection('FACEBOOK_PAGE', null, { liveEnabled: false }, {})
    assert.strictEqual(off.ok, false)
    assert.ok(off.checks.some((c) => /Not connected yet/.test(c.text)))
    assert.match(off.note, /does not contact the platform/)
    const on = testConnection('FACEBOOK_PAGE', { status: 'CONNECTED', credentialsEnc: 'x', lastError: null }, { liveEnabled: false }, {})
    assert.strictEqual(on.ok, true)
    assert.ok(on.checks.some((c) => /Posting stays off/.test(c.text)))
    assert.ok(on.checks.every((c) => !/GRACE_|[A-Z]+_[A-Z]+/.test(c.text)), 'no setting names in the owner\'s words')
    assert.ok(!JSON.stringify(on).includes('"x"'), 'the saved key never comes back')
    assert.strictEqual(testConnection('WHATSAPP_STATUS', null, null, {}).ok, true)
    assert.strictEqual(testConnection('NOPE', null, null, {}).ok, false)
  })

  test('what you need is short and plain for every channel', () => {
    for (const [kind, info] of Object.entries(CONNECTION_INFO)) {
      assert.ok(info.need.length <= 80, `${kind}: ${info.need.length} characters`)
      assert.ok(!/vyra\.co\.zw|API|DNS|OAuth/.test(info.need), `${kind}: ${info.need}`)
    }
  })

  test('Quick post places come first: its six channels and Meta adverts, all known to the registry', () => {
    assert.strictEqual(QUICK_PLACES.length, 7)
    for (const k of QUICK_PLACES) assert.ok(CHANNELS.some((c) => c.kind === k), k)
  })
})
