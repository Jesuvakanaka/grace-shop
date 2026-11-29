// MM-16 (ZP-1121): the owner's screens keep labelled fields, 44px tap targets on a phone, readable text and plain
// words. CI has no browser, so this reads the source: the rules the phone sweep found broken, held in place.
import { describe, test } from 'node:test'
import assert from 'node:assert'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(__dirname, '..')
const rel = (f: string) => path.relative(ROOT, f).split(path.sep).join('/')
function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name)
    return e.isDirectory() ? walk(p) : /\.tsx$/.test(e.name) ? [p] : []
  })
}
/**
 * Screens not held by this file yet, each with its reason. The public shop has its own checks. The marketing, website
 * and Insights screens are fixed in the second part of this work (one pull request per area, to keep each reviewable)
 * and join this list's test when that part lands.
 */
const NOT_YET: Record<string, string> = {
  'src/components/storefront': 'the public shop, checked by its own tests',
  'src/app/(admin)/marketing': 'part 2 (marketing)',
  'src/components/marketing': 'part 2 (marketing)',
  'src/app/(admin)/website': 'part 2 (website)',
  'src/app/(admin)/insights': 'part 2 (Insights)',
  'src/components/insights': 'part 2 (Insights)',
}
const held = (f: string) => !Object.keys(NOT_YET).some((d) => rel(f).startsWith(d + '/'))
/** Every admin screen and the components they use, less the areas named above. */
const FILES = [...walk(path.join(ROOT, 'src/app/(admin)')), ...walk(path.join(ROOT, 'src/components'))].filter(held)
const read = (f: string) => fs.readFileSync(f, 'utf8')
/** The source without comments: JSX comment blocks, block comments that open a line, and line comments. */
const noComments = (s: string) => s.replace(/\{\s*\/\*[\s\S]*?\*\/\s*\}/g, '').replace(/^\s*\/\*[\s\S]*?\*\//gm, '').replace(/^\s*\/\/.*$/gm, '').replace(/([;,{(\s])\/\/ .*$/gm, '$1')

/** The text of the JSX tag that starts at `i` (to its closing `>`, skipping braces). */
function tagAt(s: string, i: number): string {
  let depth = 0
  for (let j = i; j < s.length; j++) {
    const c = s[j]
    if (c === '{') depth++
    else if (c === '}') depth--
    else if (c === '>' && depth === 0) return s.slice(i, j + 1)
  }
  return s.slice(i)
}

test('the screens are found (a wrong path would make every check below pass on nothing)', () => {
  assert.ok(FILES.length > 40, String(FILES.length))
  assert.ok(FILES.some((f) => rel(f) === 'src/app/(admin)/daily-log/page.tsx'))
})

describe('every field has a label', () => {
  test('each input, select and textarea has an id tied to a label, an aria-label, or sits inside its label', () => {
    const missing: string[] = []
    for (const f of FILES) {
      const s = noComments(read(f))
      const htmlFor = new Set([...s.matchAll(/htmlFor=("[^"]+"|\{[^}]+\})/g)].map((m) => m[1]))
      for (const m of s.matchAll(/<(input|select|textarea)\b/g)) {
        const tag = tagAt(s, m.index!)
        if (/type="(hidden|submit|button|reset)"/.test(tag)) continue
        // A file picker hidden behind its own button: the button carries the words.
        if (/type="file"/.test(tag) && /className="[^"]*\bhidden\b/.test(tag)) continue
        if (/aria-label(ledby)?=/.test(tag)) continue
        const id = tag.match(/\bid=("[^"]+"|\{[^}]+\})/)
        if (id && htmlFor.has(id[1])) continue
        // Inside a <label>…</label> that is still open at this point.
        const before = s.slice(0, m.index)
        if (before.lastIndexOf('<label') > before.lastIndexOf('</label>')) continue
        const line = s.slice(0, m.index).split('\n').length
        missing.push(`${rel(f)}:${line} ${tag.replace(/\s+/g, ' ').slice(0, 90)}`)
      }
    }
    assert.deepStrictEqual(missing, [])
  })
})

describe('tap targets are at least 44px on a phone', () => {
  test('no control is sized to 36 or 40px: the old "almost big enough" sizes', () => {
    const found: string[] = []
    for (const f of FILES) {
      const s = noComments(read(f))
      for (const m of s.matchAll(/\b(min-h-10|min-h-9|h-9|min-h-\[(?:36|40)px\])(?=[\s"'`])/g)) {
        const tag = s.slice(s.lastIndexOf('<', m.index), m.index! + 20)
        // A small round button may keep its look when an invisible ring makes its tap area 44px (before:-inset-1).
        const whole = tagAt(s, s.lastIndexOf('<', m.index))
        if (/^<(button|a|Link|summary|select|input|label)\b/.test(tag) && !/before:-inset-1/.test(whole)) found.push(`${rel(f)}:${s.slice(0, m.index).split('\n').length} ${m[1]}`)
      }
    }
    assert.deepStrictEqual(found, [])
  })
  test('the shared tab bars and small buttons are 44px tall on a phone', () => {
    assert.match(read(path.join(ROOT, 'src/components/MoneyNav.tsx')), /min-h-11/)
    assert.match(read(path.join(ROOT, 'src/components/AppShell.tsx')), /className="admin-shell /)
    const css = read(path.join(ROOT, 'src/app/globals.css'))
    const phone = css.slice(css.indexOf('@media (max-width: 1023px)', css.indexOf('MM-16')))
    assert.match(phone, /\.admin-shell \.btn-sm \{\s*min-height: 44px;/)
    assert.match(phone, /\.admin-shell label:has\(> input\[type="checkbox"\]\)/)
    assert.match(css, /\.btn \{[^}]*min-height: 44px;/)
  })
})

/** WCAG contrast of two #rrggbb colours. */
function contrast(a: string, b: string): number {
  const lum = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl
  }
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p)
  return (x + 0.05) / (y + 0.05)
}

describe('text is readable (4.5:1)', () => {
  const css = read(path.join(ROOT, 'src/app/globals.css'))
  const token = (name: string) => css.match(new RegExp(`--color-${name}:\\s*(#[0-9a-f]{6})`, 'i'))![1]
  test('the page subtitle on the cream page background', () => {
    const header = read(path.join(ROOT, 'src/components/PageHeader.tsx'))
    const cls = header.match(/\{subtitle && <p className="text-([a-z]+-\d+)/)![1]
    assert.ok(contrast(token(cls), token('brand-cream')) >= 4.5, `${cls} on the page background: ${contrast(token(cls), token('brand-cream')).toFixed(2)}`)
  })
  test('the coloured money figures on Day Closing, on their light tiles', () => {
    const page = read(path.join(ROOT, 'src/app/(admin)/closing/page.tsx'))
    const used = [...page.matchAll(/font-bold font-mono text-([a-z-]+-\d+) mt-1/g)].map((m) => m[1])
    assert.ok(used.length >= 5)
    // Tailwind's own reds and ambers, as this project uses them.
    const palette: Record<string, string> = { 'rose-700': '#c70036', 'amber-800': '#973c00' }
    for (const c of used) {
      const hex = palette[c] ?? token(c)
      assert.ok(contrast(hex, token('slate-50')) >= 4.5, `${c}: ${contrast(hex, token('slate-50')).toFixed(2)}`)
    }
  })
})

describe('plain words: no work-ticket codes in what the owner reads', () => {
  test('no ZP- or MM- code in a string or JSX text of the admin screens and their components', () => {
    const files = FILES
    const found: string[] = []
    for (const f of files) {
      const s = noComments(read(f))
      for (const m of s.matchAll(/\b(ZP|MM)-\d+/g)) found.push(`${rel(f)}:${s.slice(0, m.index).split('\n').length} ${m[0]}`)
    }
    assert.deepStrictEqual(found, [])
  })
})
