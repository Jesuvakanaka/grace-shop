// ZP-975: a website's own colours. Whatever the owner picks, the text on the shop pages stays easy to read.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { BACKGROUND_CHOICES, COLOUR_CHOICES, colourSheet, colourVars, contrast, DEFAULT_COLOURS, isColour, shadesOf, type SiteColours } from '../src/lib/websites/colours'
import { checkWebsitePatch } from '../src/lib/websites/validate'

const css = readFileSync('src/app/globals.css', 'utf8')
const own = (name: string) => new RegExp(`${name}: (#[0-9a-f]{6});`).exec(css)?.[1]

test('contrast is measured the standard way', () => {
  assert.equal(contrast('#000000', '#ffffff'), 21)
  assert.ok(Math.abs(contrast('#777777', '#ffffff') - 4.48) < 0.01)
})

test('every colour, on every background, keeps text readable', () => {
  const steps = ['00', '33', '66', '99', 'cc', 'ff']
  const all = [...COLOUR_CHOICES.map((c) => c.value), ...steps.flatMap((r) => steps.flatMap((g) => steps.map((b) => `#${r}${g}${b}`)))]
  const greys = ['--color-brand-ink', '--color-brand-ink-soft', '--color-slate-600'].map((n) => own(n)!)
  for (const mainColour of all) for (const { value: background } of BACKGROUND_CHOICES) {
    const s = shadesOf({ mainColour, background })
    const v = colourVars({ mainColour, background }) ?? {}
    const need = (a: string, b: string, least: number, what: string) => assert.ok(contrast(a, b) >= least, `${mainColour} ${background}: ${what} ${contrast(a, b).toFixed(2)}`)
    for (const x of Object.values(v)) assert.ok(isColour(x), x)
    need(s.button, '#ffffff', 4.5, 'white on a button')
    need(s.button, s.card, 4.5, 'the button colour as text on a card')
    need(s.text, '#ffffff', 4.5, 'white on a button under the mouse')
    need(s.highlight, own('--color-brand-ink')!, 6, 'black on the highlight')
    for (const page of [s.page, s.card, s.panel, s.soft]) {
      need(s.text, page, 4.5, 'links on the page')
      for (const grey of greys) need(grey, page, 4.5, 'ordinary text')
    }
    if (Object.keys(v).length) need(v['--color-brand-olive-800'], v['--color-brand-olive-100'], 4.5, 'the review label')
  }
})

test('a website that never chose, and VYRA, keep the green and cream they have', () => {
  assert.equal(colourSheet(undefined), null)
  assert.equal(colourSheet({ ...DEFAULT_COLOURS }), null)
  const s = shadesOf(DEFAULT_COLOURS)
  assert.deepEqual([s.button, s.page, s.card, s.panel, s.soft, s.line], ['olive', 'cream', 'cream-50', 'cream-100', 'cream-200', 'cream-300'].map((n) => own(`--color-brand-${n}`)))
})

test('every shade the shop pages use is one that changes', () => {
  const vars = colourVars({ mainColour: '#1d5fd1', background: 'white' })!
  for (const name of Object.keys(vars)) assert.ok(own(name), `${name} is in globals.css`)
  assert.match(colourSheet({ mainColour: '#1d5fd1', background: 'white' })!, /^:root\{(--color-[a-z0-9-]+:#[0-9a-f]{6};?)+\}$/)
  assert.equal(colourSheet({ mainColour: '</style><script>', background: 'white' } as SiteColours), null)
})

test('only a plain colour and a known background can be saved', () => {
  assert.deepEqual(checkWebsitePatch({ mainColour: '#1D5FD1', background: 'tint' }), { ok: true, value: { mainColour: '#1d5fd1', background: 'tint' } })
  for (const mainColour of ['red', '#fff', '#12345g', 'url(x)', '#123456;}', '#123456\n', null, 5]) assert.equal(checkWebsitePatch({ mainColour }).ok, false, String(mainColour))
  for (const background of ['CREAM', '', null, 'toString']) assert.equal(checkWebsitePatch({ background }).ok, false, String(background))
})
