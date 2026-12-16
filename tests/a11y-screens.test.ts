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
/** Screens not held by this file, each with its reason. */
const NOT_YET: Record<string, string> = {
  'src/components/storefront': 'the public shop, checked by its own tests',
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
  // className={pill(on)} and the like: read the helpers' own definitions in the same file (two levels deep).
  // .card and .card-hover pad 20px on every side, so a card that is a link is always taller than 44px.
  const SIZE = /(?<![\w-])(btn|btn-[a-z]+|card|card-hover|link-btn|tap|(?:max-lg:)?min-h-(?:1[1-9]|[2-9]\d)|(?:max-lg:)?h-(?:1[1-9]|[2-9]\d)|(?:max-lg:)?min-h-\[(?:4[4-9]|[5-9]\d)px\]|before:-inset-[\d.]+)(?![\w-])/
  const INLINE = /(?<![\w-])inline-link(?![\w-])/
  function unsized(tagName: RegExp, ok: RegExp[]): string[] {
    const bare: string[] = []
    for (const f of FILES) {
      const s = noComments(read(f))
      for (const m of s.matchAll(tagName)) {
        const tag = tagAt(s, m.index!)
        const at = tag.indexOf('className=')
        const cls = at < 0 ? '' : tag[at + 10] === '"' ? tag.slice(at + 10, tag.indexOf('"', at + 11) + 1) : tagAt(tag.slice(at + 10).replace(/^\{/, '{ '), 0)
        const define = (text: string) => [...text.matchAll(/\b([A-Za-z_]\w*)\b/g)].map((h) => { const i = s.indexOf(`const ${h[1]} = `); return i < 0 ? '' : s.slice(i, i + 400) }).join(' ')
        const helpers = define(cls)
        if (ok.some((r) => r.test(cls) || r.test(helpers) || r.test(define(helpers)))) continue
        bare.push(`${rel(f)}:${s.slice(0, m.index).split('\n').length} ${tag.replace(/\s+/g, ' ').slice(0, 90)}`)
      }
    }
    return bare
  }
  test('every button carries a size: a .btn, a word button (.link-btn or .tap), or 44px of its own', () => {
    assert.deepStrictEqual(unsized(/<button\b/g, [SIZE]), [])
  })
  test('every link carries a size, or is marked .inline-link inside a sentence', () => {
    // .inline-link is the one allowed exception: a link in the middle of a sentence whose place can
    // also be reached another way (a tab, the menu). A link on its own line needs 44px, like a button.
    assert.deepStrictEqual(unsized(/<(?:Link|a)\b(?=[\s>])/g, [SIZE, INLINE]), [])
  })
  test('each small inline link opens a place the marketing tabs also reach', () => {
    // The exception is counted here so a new one is a deliberate choice. Each place is also a tab in
    // MarketingTabs (a piece of content, a message and a contact open from their own tab's list).
    const tabs = [...read(path.join(ROOT, 'src/components/marketing/parts.tsx')).matchAll(/\['(\/marketing\/[a-z-]+)', /g)].map((m) => m[1])
    const reach: Record<string, string> = { 'it.contactHref as string': '/marketing/contacts' }
    const found: string[] = []
    for (const f of FILES) {
      const s = noComments(read(f))
      for (const m of s.matchAll(/<(?:Link|a)\b(?=[\s>])/g)) {
        const tag = tagAt(s, m.index!)
        if (!INLINE.test(tag)) continue
        const href = tag.match(/href=(?:"([^"]+)"|\{`?([^`}]+)`?\})/)!
        const to = href[1] ?? reach[href[2]] ?? href[2]
        assert.ok(tabs.some((t) => to.startsWith(t)), `${rel(f)}: ${to} is not a marketing tab, so the link needs 44px`)
        found.push(`${rel(f)} ${to}`)
      }
    }
    assert.strictEqual(found.length, 13, found.join('\n'))
  })
  test('a word button is a .link-btn, never a bare underline', () => {
    const found: string[] = []
    for (const f of FILES) {
      const s = noComments(read(f))
      for (const m of s.matchAll(/<button\b/g)) {
        const tag = tagAt(s, m.index!)
        if (/className=["`{][^>]*?(?<![\w-])underline(?![\w-])/.test(tag) && !/link-btn/.test(tag)) found.push(`${rel(f)}:${s.slice(0, m.index).split('\n').length}`)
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
    assert.match(css, /\.admin-shell \.link-btn,\s*\.admin-shell \.tap \{[^}]*min-height: 44px;[^}]*min-width: 44px;/)
    assert.match(css, /\.btn \{[^}]*min-height: 44px;/)
    assert.match(css, /\.input \{[^}]*min-height: 44px;/)
    assert.match(css, /\.select \{[^}]*min-height: 44px;/)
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
  test('no ZP- or MM- code in a string or JSX text of the admin screens, their components or the marketing wording', () => {
    const wording = fs.readdirSync(path.join(ROOT, 'src/lib/marketing')).filter((n) => n.endsWith('.ts')).map((n) => path.join(ROOT, 'src/lib/marketing', n))
    const files = [...FILES, ...wording]
    const found: string[] = []
    for (const f of files) {
      const s = noComments(read(f))
      for (const m of s.matchAll(/\b(ZP|MM)-\d+/g)) found.push(`${rel(f)}:${s.slice(0, m.index).split('\n').length} ${m[0]}`)
    }
    assert.deepStrictEqual(found, [])
  })
})

describe('changes are announced: save, send, refuse and failure messages reach a screen reader', () => {
  const BOX = /\{(\w+) (?:&&|\?) \(?\s*<(div|p|span) ([^>]*)>\s*\{\1\}\s*<\/\2>\s*\)?\s*(?::\s*null\s*)?\}/g
  const MESSAGE = /[Ee]rr|[Nn]ote$|[Mm]essage$|^done$|[Ss]aved$|[Ss]ent$|[Ss]uccess$/
  test('a message box shown after an action is a LiveMessage or an alert, not a silent box', () => {
    const found: string[] = []
    for (const f of FILES) {
      const s = noComments(read(f))
      for (const m of s.matchAll(BOX)) {
        if (!MESSAGE.test(m[1])) continue
        if (/[Ee]rr/.test(m[1]) && /role="alert"/.test(m[3])) continue
        found.push(`${rel(f)}:${s.slice(0, m.index).split('\n').length} ${m[1]}`)
      }
    }
    // Inside StopEverything the messages sit in a live region that is always there. The insights note is a description.
    assert.deepStrictEqual(found.filter((x) => !/StopEverything\.tsx|insights\/parts\.tsx/.test(x)), [])
  })
  test('no polite live region is added together with its words (it would often not be read out)', () => {
    const found: string[] = []
    for (const f of FILES) {
      const s = noComments(read(f))
      for (const m of s.matchAll(/(?:&&|\?)\s*\(?\s*<\w+\b[^>]*(?:role="status"|aria-live="polite")/g)) found.push(`${rel(f)}:${s.slice(0, m.index).split('\n').length}`)
    }
    assert.deepStrictEqual(found, [])
  })
  test('LiveMessage stays in the page while empty, and takes no room', async () => {
    const React = await import('react')
    const { renderToStaticMarkup } = await import('react-dom/server')
    const { LiveMessage } = await import('../src/components/LiveMessage')
    const html = (tone: 'error' | 'done', text: string | null) => renderToStaticMarkup(React.createElement(LiveMessage, { tone, className: 'box', 'data-testid': 't' } as never, text))
    assert.equal(html('done', null), '<div role="status" class="sr-only"></div>')
    assert.equal(html('error', ''), '<div role="alert" class="sr-only"></div>')
    assert.equal(html('done', 'Saved.'), '<div role="status" class="box" data-testid="t">Saved.</div>')
    assert.equal(html('error', 'Could not save.'), '<div role="alert" class="box" data-testid="t">Could not save.</div>')
  })
})

describe('states are not told by colour alone', () => {
  test('a cash variance says short, over or matches in words', async () => {
    const { varianceWords } = await import('../src/lib/variance-words')
    assert.equal(varianceWords(-5), 'Short: less cash than expected')
    assert.equal(varianceWords(2.5), 'Over: more cash than expected')
    assert.equal(varianceWords(0.001), 'Matches the expected cash')
    assert.equal(varianceWords(null), null)
    for (const p of ['cash/page.tsx', 'closing/page.tsx', 'reports/Screen.tsx']) assert.match(read(path.join(ROOT, 'src/app/(admin)', p)), /varianceWords\(/, p)
  })
  test('the chosen Quick post piece, line and audience carry a tick, not only a coloured border', () => {
    const quick = read(path.join(ROOT, 'src/app/(admin)/marketing/quick/page.tsx'))
    for (const when of ['piece?.id === p.id && <ChosenMark', 'line === l && <ChosenMark', 'audience === a && <ChosenMark']) assert.ok(quick.includes(when), when)
  })
  test('the ad limit and the character count say "close" in words, not only in red or amber', () => {
    assert.match(read(path.join(ROOT, 'src/app/(admin)/marketing/ads/page.tsx')), /pct >= 90 \? <p[^>]*>Close to the monthly limit/)
    assert.match(read(path.join(ROOT, 'src/components/marketing/PostCard.tsx')), /count\.near \? ` \(\$\{count\.left\} left\)`/)
  })
  test('the page you are on is named in every menu, not only highlighted', () => {
    for (const f of ['src/components/MoneyNav.tsx', 'src/components/Sidebar.tsx', 'src/components/marketing/parts.tsx']) assert.match(read(path.join(ROOT, f)), /aria-current=\{\w+ \? 'page' : undefined\}/, f)
    assert.equal(read(path.join(ROOT, 'src/components/BottomNav.tsx')).match(/aria-current=\{is\w+ \? 'page' : undefined\}/g)?.length, 3)
  })
})
