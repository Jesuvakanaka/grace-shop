// ZP-1153: a screen keeps only the newest request for its selection. Pure: no database, no browser.
import { describe, test } from 'node:test'
import assert from 'node:assert'
import { LatestRequest, errorMessage, isAbort } from '../src/lib/latest-request'

const later = <T,>(ms: number, v: T) => new Promise<T>((r) => setTimeout(() => r(v), ms))

describe('LatestRequest', () => {
  test("Monday's slow answer arriving after Tuesday's is dropped", async () => {
    const latest = new LatestRequest()
    const shown: string[] = []
    const load = async (day: string, ms: number) => {
      const t = latest.start(day)
      const v = await later(ms, `${day} totals`)
      if (latest.isCurrent(t)) shown.push(v)
    }
    const monday = load('2026-12-14', 30)
    const tuesday = load('2026-12-15', 5)
    await Promise.all([monday, tuesday])
    assert.deepStrictEqual(shown, ['2026-12-15 totals'])
  })

  test('starting a new request aborts the previous one', () => {
    const latest = new LatestRequest()
    const a = latest.start('a')
    const b = latest.start('b')
    assert.strictEqual(a.signal.aborted, true)
    assert.strictEqual(latest.isCurrent(a), false)
    assert.strictEqual(latest.isCurrent(b), true)
  })

  test('the same key started again (a retry) supersedes the first attempt', () => {
    const latest = new LatestRequest()
    const first = latest.start('2026-12-14')
    const retry = latest.start('2026-12-14')
    assert.strictEqual(latest.isCurrent(first), false)
    assert.strictEqual(latest.isCurrent(retry), true)
  })

  test('cancel leaves nothing current', () => {
    const latest = new LatestRequest()
    const t = latest.start('x')
    latest.cancel()
    assert.strictEqual(latest.isCurrent(t), false)
    assert.strictEqual(t.signal.aborted, true)
  })
})

describe('helpers', () => {
  test('errorMessage keeps the message and falls back otherwise', () => {
    assert.strictEqual(errorMessage(new Error('Day is closed'), 'x'), 'Day is closed')
    assert.strictEqual(errorMessage('boom', 'Failed'), 'Failed')
    assert.strictEqual(errorMessage(new Error(''), 'Failed'), 'Failed')
  })
  test('isAbort recognises an aborted fetch', () => {
    const c = new AbortController()
    c.abort()
    assert.strictEqual(isAbort(c.signal.reason), true)
    assert.strictEqual(isAbort(new Error('x')), false)
    assert.strictEqual(isAbort(null), false)
  })
})
