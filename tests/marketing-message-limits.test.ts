// ZP-1128 (MM-12): quiet hours in Harare time and the per-person limit words. Pure, plus a sweep of every send path.
import { describe, test } from 'node:test'
import assert from 'node:assert'
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs'
import { join, relative } from 'node:path'
import { clock, harareMinutes, inQuietHours, overLimitReason, quietHoursNow } from '../src/lib/marketing/message-limits'

const Q = { quietHoursEnabled: true, quietHoursStart: 20 * 60, quietHoursEnd: 8 * 60 }
const at = (iso: string) => new Date(iso)

describe('ZP-1128: quiet hours, Harare time (UTC+2, no daylight saving)', () => {
  test('20:00 is quiet and 08:00 is not; 19:59 and 07:59 on either side', () => {
    assert.strictEqual(harareMinutes(at('2026-11-29T17:59:00Z')), 19 * 60 + 59)
    assert.strictEqual(inQuietHours(at('2026-11-29T17:59:00Z'), Q), false, '19:59')
    assert.strictEqual(inQuietHours(at('2026-11-29T18:00:00Z'), Q), true, '20:00')
    assert.strictEqual(inQuietHours(at('2026-11-30T05:59:00Z'), Q), true, '07:59')
    assert.strictEqual(inQuietHours(at('2026-11-30T06:00:00Z'), Q), false, '08:00')
  })

  test('across midnight, and across a month end and a year end', () => {
    assert.strictEqual(inQuietHours(at('2026-11-29T21:59:00Z'), Q), true, '23:59 Harare')
    assert.strictEqual(inQuietHours(at('2026-11-29T22:00:00Z'), Q), true, '00:00 Harare, next day')
    assert.strictEqual(inQuietHours(at('2026-11-30T21:59:00Z'), Q), true, '23:59 on 30 Nov')
    assert.strictEqual(inQuietHours(at('2026-11-30T22:30:00Z'), Q), true, '00:30 on 1 Dec (still 30 Nov in UTC)')
    assert.strictEqual(inQuietHours(at('2026-12-01T05:59:00Z'), Q), true, '07:59 on 1 Dec')
    assert.strictEqual(inQuietHours(at('2026-12-01T06:00:00Z'), Q), false, '08:00 on 1 Dec')
    assert.strictEqual(inQuietHours(at('2026-12-31T22:15:00Z'), Q), true, '00:15 on 1 Jan')
  })

  test('a window that does not cross midnight, switched off, and equal start and end', () => {
    const lunch = { quietHoursEnabled: true, quietHoursStart: 13 * 60, quietHoursEnd: 14 * 60 }
    assert.strictEqual(inQuietHours(at('2026-11-29T10:59:00Z'), lunch), false, '12:59')
    assert.strictEqual(inQuietHours(at('2026-11-29T11:00:00Z'), lunch), true, '13:00')
    assert.strictEqual(inQuietHours(at('2026-11-29T12:00:00Z'), lunch), false, '14:00')
    assert.strictEqual(inQuietHours(at('2026-11-29T18:30:00Z'), { ...Q, quietHoursEnabled: false }), false)
    assert.strictEqual(inQuietHours(at('2026-11-29T18:30:00Z'), { ...Q, quietHoursEnd: Q.quietHoursStart }), false)
  })

  test('the owner\'s words: times as 20:00, no codes', () => {
    assert.strictEqual(clock(480), '08:00'); assert.strictEqual(clock(1439), '23:59')
    assert.strictEqual(quietHoursNow(at('2026-11-29T17:00:00Z'), Q), null)
    assert.strictEqual(quietHoursNow(at('2026-11-29T18:00:00Z'), Q), 'Quiet hours: nothing is sent between 20:00 and 08:00, Harare time. The rest go after 08:00.')
    assert.strictEqual(overLimitReason('PROMOTION', { messagePerPersonLimit: 2, messagePerPersonDays: 7 }), 'Already had 2 offer or recommendation messages in the last 7 days.')
    assert.strictEqual(overLimitReason('REVIEW_REQUEST', { messagePerPersonLimit: 1, messagePerPersonDays: 1 }), 'Already had 1 feedback request in the last 1 day.')
  })
})

// ─── The sweep: one send point, and it applies the limits ──────────────────────────────────────────────────────────
const root = process.cwd()
const walk = (d: string, out: string[] = []): string[] => {
  if (!existsSync(d)) return out
  for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p, out); else if (/\.(ts|tsx)$/.test(f)) out.push(p) }
  return out
}
/** Code only: comments and string text removed, so a word in a sentence never counts. */
const code = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/.*$/gm, '$1').replace(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`/g, '""')

describe('ZP-1128: every message to a person passes the one send point, and it applies the limits', () => {
  const files = [...walk(join(root, 'src')), ...readdirSync(join(root, 'scripts')).filter((f) => f.endsWith('.ts')).map((f) => join(root, 'scripts', f))]
  // A connector's send is the only way a message reaches a person. Calls look like x.send(...) or x.send!(...).
  const SEND = /\.send!?\s*\(/g
  const DOOR = join('src', 'lib', 'marketing', 'broadcasts.ts')

  test('only broadcasts.ts calls a connector\'s send, once, inside continueSending', () => {
    // Browser files ('use client') cannot reach a connector or the database; their .send( is
    // an XMLHttpRequest upload (for example the product video in products/WebsiteVideo.tsx).
    const server = files.filter((p) => !p.includes(join('connectors', '')) && !/^\s*['"]use client['"]/.test(readFileSync(p, 'utf8')))
    const callers = server.filter((p) => code(readFileSync(p, 'utf8')).search(SEND) >= 0).map((p) => relative(root, p))
    assert.deepStrictEqual(callers, [DOOR], 'a new send path must go through continueSending')
    const src = code(readFileSync(join(root, DOOR), 'utf8'))
    assert.strictEqual(src.match(SEND)?.length, 1, 'one call')
    const start = src.indexOf('export async function continueSending(')
    const end = src.indexOf('\nexport ', start + 10)
    const body = src.slice(start, end)
    const sendAt = body.search(/\.send!?\s*\(/)
    assert.ok(start >= 0 && sendAt > 0, 'the call is inside continueSending')
    for (const check of ['checkCanGoLive(', 'quietHoursNow(', 'isOptedIn(', 'personLimitReason(', 'messageDailyCap']) {
      const i = body.indexOf(check)
      assert.ok(i >= 0 && i < sendAt, `${check} runs before the message is handed over`)
    }
    // The checks sit inside the per-person loop, so a message that waited is checked again when it wakes.
    const loop = body.indexOf('while (attempted < max)')
    for (const check of ['checkCanGoLive(', 'quietHoursNow(', 'isOptedIn(', 'personLimitReason(']) assert.ok(body.indexOf(check) > loop, `${check} is inside the loop`)
  })

  test('every way to start or carry on a send ends in continueSending: the button, the job, and nothing else', () => {
    const src = code(readFileSync(join(root, DOOR), 'utf8'))
    const fn = (name: string) => { const s = src.indexOf(`function ${name}(`); return src.slice(s, src.indexOf('\n}\n', s)) }
    assert.match(fn('startSending'), /return continueSending\(/)
    assert.match(fn('runDueBroadcasts'), /continueSending\(|broadcastAction\(/)
    for (const p of ['src/lib/marketing/quick-db.ts', 'src/lib/marketing/quick-advert.ts', 'src/lib/marketing/enquiries.ts', 'scripts/marketing-run.ts',
      // ZP-1128 step 3: follow-up tasks are reminders only
      'src/lib/marketing/followups.ts', 'src/app/api/marketing/follow-ups/route.ts', 'src/app/api/marketing/follow-ups/[id]/route.ts', 'src/app/(admin)/marketing/follow-ups/page.tsx', 'src/components/marketing/follow-ups.tsx',
      // ZP-1128 step 4: suggestions only make drafts
      'src/lib/marketing/suggestions.ts', 'src/app/api/marketing/message-suggestions/route.ts', 'src/components/marketing/message-suggestion.tsx']) {
      if (!existsSync(join(root, p))) continue
      assert.ok(!/\.send!?\s*\(/.test(code(readFileSync(join(root, p), 'utf8'))), `${p} never hands a message to a provider itself`)
    }
  })
})
