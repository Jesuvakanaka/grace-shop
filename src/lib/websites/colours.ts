// ZP-975: a website's own colours. The owner picks one main colour and one background; every shade the shop pages use is
// worked out from those two, so that text stays easy to read whatever is picked (WCAG AA). Pure; safe on the client.
import type { CSSProperties } from 'react'

export type SiteBackground = 'cream' | 'white' | 'tint'
export interface SiteColours {
  /** "#rrggbb", lower case. */
  mainColour: string
  background: SiteBackground
}

/** The green and cream of src/app/globals.css: a website that never chose keeps exactly those. */
export const DEFAULT_COLOURS: SiteColours = Object.freeze({ mainColour: '#5f7a1f', background: 'cream' })

/** Ready choices. The owner may also pick any other colour. */
export const COLOUR_CHOICES: { name: string; value: string }[] = [
  { name: 'Olive green', value: '#5f7a1f' },
  { name: 'Emerald', value: '#0f766e' },
  { name: 'Blue', value: '#1d5fd1' },
  { name: 'Navy', value: '#1e3a5f' },
  { name: 'Purple', value: '#6b3fa0' },
  { name: 'Pink', value: '#c2286f' },
  { name: 'Wine', value: '#8a2442' },
  { name: 'Red', value: '#c0281c' },
  { name: 'Orange', value: '#b9500f' },
  { name: 'Brown', value: '#7a4b2a' },
  { name: 'Gold', value: '#d9a514' },
  { name: 'Black', value: '#1e1e1e' },
]
export const BACKGROUND_CHOICES: { name: string; value: SiteBackground }[] = [
  { name: 'Warm cream', value: 'cream' },
  { name: 'White', value: 'white' },
  { name: 'Soft colour', value: 'tint' },
]

export const isColour = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-f]{6}$/.test(v)
export const isBackground = (v: unknown): v is SiteBackground => BACKGROUND_CHOICES.some((b) => b.value === v)

type Rgb = [number, number, number]
const rgb = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb
const hex = (c: Rgb): string => `#${c.map((n) => Math.round(n).toString(16).padStart(2, '0')).join('')}`
/** `part` of `b` in `a`: 0 is all `a`, 1 is all `b`. */
const mix = (a: string, b: string, part: number): string => {
  const y = rgb(b)
  return hex(rgb(a).map((n, i) => n + (y[i] - n) * part) as Rgb)
}
function light(colour: string): number {
  const [r, g, b] = rgb(colour).map((n) => (n / 255 <= 0.04045 ? n / 255 / 12.92 : ((n / 255 + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
/** 1 (the same) to 21 (black on white). Small text needs 4.5. */
export function contrast(a: string, b: string): number {
  const [x, y] = [light(a), light(b)].sort((p, q) => q - p)
  return (x + 0.05) / (y + 0.05)
}
/** `colour`, moved towards `to` only as far as `enough` asks. */
function until(colour: string, to: string, enough: (c: string) => boolean): string {
  for (let part = 0; part < 1; part += 0.02) {
    const c = mix(colour, to, part)
    if (enough(c)) return c
  }
  return to
}

const INK = '#1e1e1e', WHITE = '#ffffff', BLACK = '#000000'

/** Page, card, panel, soft panel and line colours. None may be darker than the app's own cream, so grey text stays readable. */
function pageColours({ mainColour, background }: SiteColours) {
  if (background === 'white') return { page: '#f5f5f5', card: WHITE, panel: '#fafafa', soft: '#ececec', line: '#d4d4d4' }
  if (background === 'cream') return { page: '#ede6d3', card: '#fbf9f4', panel: '#f6f2e8', soft: '#ede6d3', line: '#ded4ba' }
  const paler = (part: number) => until(mix(WHITE, mainColour, part), WHITE, (c) => light(c) >= 0.79)
  return { page: paler(0.1), card: paler(0.025), panel: paler(0.05), soft: paler(0.14), line: mix(WHITE, mainColour, 0.28) }
}

export interface Shades { button: string; text: string; highlight: string; page: string; card: string; soft: string }

/** What the owner's two choices become. */
export function shadesOf(c: SiteColours): Shades & ReturnType<typeof pageColours> {
  const pages = pageColours(c)
  // White text on it, and it is a text colour on cards.
  const button = until(c.mainColour, BLACK, (x) => contrast(x, WHITE) >= 4.5 && contrast(x, pages.card) >= 4.5)
  // Small text on every background, and the button under a mouse. A colour that is nearly black turns lighter instead.
  const text = until(light(button) < 0.02 ? mix(button, WHITE, 0.18) : mix(button, BLACK, 0.2), BLACK, (x) => [pages.page, pages.soft].every((p) => contrast(x, p) >= 4.6))
  // Black text on it, and it must stand out on dark photos.
  const highlight = until(c.mainColour, WHITE, (x) => contrast(x, INK) >= 6)
  return { ...pages, button, text, highlight }
}

/** The page's CSS variables, or null for the app's own green and cream. */
export function colourVars(c: SiteColours | undefined): Record<string, string> | null {
  if (!c || (c.mainColour === DEFAULT_COLOURS.mainColour && c.background === DEFAULT_COLOURS.background)) return null
  if (!isColour(c.mainColour)) return null // it goes into a <style>
  const s = shadesOf(c)
  return {
    '--color-brand-olive': s.button,
    '--color-brand-olive-100': mix(WHITE, s.button, 0.14),
    '--color-brand-olive-700': s.text,
    '--color-brand-olive-800': mix(s.text, BLACK, 0.2),
    '--color-brand-lime': s.highlight,
    '--color-brand-lime-300': mix(s.highlight, WHITE, 0.35),
    '--color-brand-cream': s.page,
    '--color-brand-cream-50': s.card,
    '--color-brand-cream-100': s.panel,
    '--color-brand-cream-200': s.soft,
    '--color-brand-cream-300': s.line,
    '--color-bg': s.page,
  }
}
export const colourStyle = (c: SiteColours | undefined): CSSProperties | undefined => (colourVars(c) as CSSProperties | null) ?? undefined
/** The same as a style sheet, for a whole page. */
export function colourSheet(c: SiteColours | undefined): string | null {
  const vars = colourVars(c)
  return vars && `:root{${Object.entries(vars).map(([k, v]) => `${k}:${v}`).join(';')}}`
}
