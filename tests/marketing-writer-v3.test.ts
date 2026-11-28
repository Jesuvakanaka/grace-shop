// ZP-1110 post writer v3: alternative first lines come back, built only from the brief and the confirmed facts.
// The change file is copied byte for byte from the prompts document (block hash f0f147eb).
import { describe, test } from 'node:test'
import assert from 'node:assert'
import fs from 'node:fs'
import path from 'node:path'
import { REWRITE_INSTRUCTION, WRITER_PROMPT_VERSION, writerSystem } from '../src/lib/marketing/ai/writer'
import { shopIdentity } from '../src/lib/marketing/ai/shop'
import { APPROVED_DIR, rebuildV2, sha } from './helpers/writer-approved'

const CHANGES = fs.readFileSync(path.join(APPROVED_DIR, 'post-writer-v3-changes.txt'), 'utf8')
const blocks = CHANGES.split('\n\n').map((b) => {
  const [head, ...rest] = b.split('\n')
  const body = rest.map((l) => l.replace(/^  /, ''))
  const w = body.indexOf('with:')
  return { head, from: body.slice(0, w).join('\n'), to: body.slice(w + 1).join('\n') }
})

describe('post writer v3: the standing instruction', () => {
  const v3 = writerSystem(shopIdentity(null))

  test('is pinned: version mm-writer-v3 and its SHA-256 (any wording change needs a new version)', () => {
    assert.strictEqual(WRITER_PROMPT_VERSION, 'mm-writer-v3')
    assert.strictEqual(sha(v3), '3301dbc720bec2d401ccc2f72caf588cb95b346c8628d8bfc88d98ef0ba48fcb')
    assert.strictEqual(sha(CHANGES).slice(0, 8), 'f0f147eb')
  })

  test('equals approved v2 with the approved v3 change applied, character for character', () => {
    const sys = blocks.find((b) => b.head === 'WHAT TO RETURN, replace:')!
    const v2 = rebuildV2()
    assert.strictEqual(v2.split(sys.from).length, 2)
    assert.strictEqual(v3, v2.replace(sys.from, sys.to))
  })

  test('the rewrite instruction is the approved v3 wording', () => {
    const rw = blocks.find((b) => b.head.startsWith('REWRITE'))!
    assert.strictEqual(REWRITE_INSTRUCTION, rw.to)
    assert.ok(rw.to.startsWith(rw.from))
  })

  test('asks for two or three openings from confirmed facts only; no longer allows "none"', () => {
    assert.ok(v3.includes('openings (two or three other first lines'))
    assert.ok(v3.includes('use only the brief and the CONFIRMED FACTS'))
    assert.ok(!v3.includes('return fewer, or none'))
  })
})
