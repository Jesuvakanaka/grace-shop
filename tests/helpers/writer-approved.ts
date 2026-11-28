// The post writer's approved text, rebuilt from the files copied byte for byte from the prompts document (ZP-1110).
import assert from 'node:assert'
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'

export const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex')
export const APPROVED_DIR = path.join(__dirname, '..', '..', 'docs', 'evidence', 'zp-1110', 'approved-text')

/** v1 with the approved v2 changes applied (copied byte for byte from the prompts document). v3 builds on this. */
export function rebuildV2(): string {
  // Both files are copied from the Marketing manager AI prompts document; their SHA-256 prefixes are the document's
  // own block hashes (55abfdb7 and a65c3e68), so they are byte-identical to what Michael approved.
  const dir = APPROVED_DIR
  const v1 = fs.readFileSync(path.join(dir, 'post-writer-v1.txt'), 'utf8')
  const changes = fs.readFileSync(path.join(dir, 'post-writer-v2-changes.txt'), 'utf8')
  assert.strictEqual(sha(v1).slice(0, 8), '55abfdb7')
  assert.strictEqual(sha(changes).slice(0, 8), 'a65c3e68')
  let out = v1
  for (const block of changes.split('\n\n')) {
    const [head, ...rest] = block.split('\n')
    const body = rest.map((l) => l.replace(/^  /, ''))
    if (head.endsWith(', add:')) {
      // "TRUTH RULES, add:" puts the lines at the end of that section.
      const section = head.replace(/, add:$/, '')
      const start = out.indexOf(`\n${section}`)
      assert.ok(start >= 0, section)
      const end = out.indexOf('\n\n', start + 1)
      out = `${out.slice(0, end)}\n${body.join('\n')}${out.slice(end)}`
      continue
    }
    const w = body.indexOf('with:')
    const from = body.slice(0, w).join('\n')
    // The first line's "[, your shop line from Settings]" with no line set is nothing after the name.
    const to = body.slice(w + 1).join('\n').replace('[, your shop line from Settings]', '').replace(' (Nothing after the name when the line is empty.)', '')
    assert.strictEqual(out.split(from).length, 2, from)
    out = out.replace(from, to)
  }
  return out
}

