// ZP-1673: search and filters on an electronics website; ZP-982: sizes and colours, for a fashion website. Everything the customer chose is in the address, so it can be
// shared, reloaded and gone back to. Pure; safe on the client and server.
import { CONDITIONS, isCondition, isRam, isStorage, sizeLabel, type Condition } from '@/lib/storefront-model/specs'
import type { PublicProduct } from './dto'
import { splitOptions } from './product-enquiry'
import { choices, priceSpan, type Choice } from '@/lib/websites/variants'


export const SEARCH_SORTS = { newest: 'Newest first', 'price-asc': 'Lowest price first', 'price-desc': 'Highest price first' } as const
export type SearchSort = keyof typeof SEARCH_SORTS
export const SEARCH_STEP = 24
export const SEARCH_TEXT_MAX = 80
const MAX_VALUES = 20
const MAX_SHOWN = 960

export interface SearchQuery {
  q: string
  category: string[]
  brand: string[]
  model: string[]
  ram: number[]
  storage: number[]
  condition: Condition[]
  size: string[]
  colour: string[]
  min: number | null
  max: number | null
  warranty: boolean
  available: boolean
  sort: SearchSort
}
export const EMPTY_SEARCH: SearchQuery = { q: '', category: [], brand: [], model: [], ram: [], storage: [], condition: [], size: [], colour: [], min: null, max: null, warranty: false, available: false, sort: 'newest' }

/** The lists a customer ticks from, in the order they are shown. */
export const FACETS = ['category', 'size', 'colour', 'brand', 'model', 'ram', 'storage', 'condition'] as const
export type Facet = (typeof FACETS)[number]
export const FACET_LABELS: Record<Facet, string> = { category: 'Category', brand: 'Brand', model: 'Model', ram: 'Memory (RAM)', storage: 'Storage', condition: 'Condition', size: 'Size', colour: 'Colour' }

type Params = Record<string, string | string[] | undefined>
const list = (v: string | string[] | undefined): string[] => (v === undefined ? [] : Array.isArray(v) ? v : [v])
const key = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ')
const money = (v: string | string[] | undefined): number | null => {
  const t = (list(v)[0] ?? '').trim().replace(/^\$\s*/, '').replace(/,(?=\d{3}\b)/g, '')
  return /^\d{1,7}(\.\d{1,2})?$/.test(t) ? Number(t) : null
}

/** Anything that makes no sense in an address is ignored, never an error. */
export function parseSearch(p: Params): SearchQuery {
  const words = (v: string | string[] | undefined) => [...new Set(list(v).map((s) => key(s).slice(0, 80)).filter(Boolean))].slice(0, MAX_VALUES)
  const sizes = (v: string | string[] | undefined, ok: (n: unknown) => n is number) => [...new Set(list(v).map(Number).filter(ok))]
  const sort = list(p.sort)[0]
  return {
    q: (list(p.q)[0] ?? '').replace(/\s+/g, ' ').trimStart().slice(0, SEARCH_TEXT_MAX),
    category: words(p.category), brand: words(p.brand), model: words(p.model),
    ram: sizes(p.ram, isRam), storage: sizes(p.storage, isStorage),
    condition: [...new Set(list(p.condition).filter(isCondition))],
    size: words(p.size), colour: words(p.colour),
    min: money(p.min), max: money(p.max),
    warranty: list(p.warranty)[0] === '1', available: list(p.available)[0] === '1',
    sort: sort && Object.hasOwn(SEARCH_SORTS, sort) ? (sort as SearchSort) : 'newest',
  }
}

/** The address part for a choice; '' when nothing is chosen. */
export function searchString(s: SearchQuery, shown = SEARCH_STEP): string {
  const p = new URLSearchParams()
  const q = s.q.trim().replace(/\s+/g, ' ')
  if (q) p.set('q', q)
  for (const f of FACETS) for (const v of s[f]) p.append(f, String(v))
  if (s.min !== null) p.set('min', String(s.min))
  if (s.max !== null) p.set('max', String(s.max))
  if (s.warranty) p.set('warranty', '1')
  if (s.available) p.set('available', '1')
  if (s.sort !== 'newest') p.set('sort', s.sort)
  if (shown > SEARCH_STEP) p.set('shown', String(shown))
  const t = p.toString()
  return t ? `?${t}` : ''
}

export function shownCount(p: Params): number {
  const n = Number(list(p.shown)[0])
  return Number.isInteger(n) && n > SEARCH_STEP ? Math.min(MAX_SHOWN, Math.ceil(n / SEARCH_STEP) * SEARCH_STEP) : SEARCH_STEP
}

// ------------------------------------------------------------- matching

/** Lower case, no accents, and a number kept with its unit: "8 GB" and "8gb" are the same word. */
function wordsOf(text: string): string[] {
  return text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/(\d)\s+(gb|tb|w|mah|mp|hz|inch)\b/g, '$1$2')
    .split(/[^\p{L}\p{N}.]+/u).map((w) => w.replace(/^\.+|\.+$/g, '')).filter(Boolean)
}
const textOf = (p: PublicProduct): string => {
  const s = p.specs
  return [p.name, p.category.name, p.description, p.colours, s?.brand, s?.model, s?.ramGb && sizeLabel(s.ramGb), s?.storageGb && sizeLabel(s.storageGb), s?.condition && CONDITIONS[s.condition], s?.inBox, p.ref].filter(Boolean).join(' ')
}
/** Every typed word starts a word of the product, or ("novax" for "Nova X") is in its name written as one word. */
function matchesText(p: PublicProduct, typed: string[]): boolean {
  if (!typed.length) return true
  const words = wordsOf(textOf(p))
  const joined = wordsOf(`${p.specs?.brand ?? ''} ${p.name}`).join('')
  return typed.every((t) => words.some((w) => w.startsWith(t) || (t.endsWith('s') && t.length > 3 && w.startsWith(t.slice(0, -1)))) || (t.length >= 4 && joined.includes(t)))
}

/** What a product has for a list. Sizes and colours can be several; the others are one or none. */
const valuesOf: Record<Facet, (p: PublicProduct) => { value: string | number; label?: string }[]> = {
  category: (p) => [{ value: p.category.slug, label: p.category.name }],
  // As on the product itself (splitOptions), and never one that is finished for now (ZP-981).
  size: (p) => splitOptions(p.sizes).filter((t) => !p.sizesOut?.includes(t)).map((t) => ({ value: key(t), label: t })),
  colour: (p) => splitOptions(p.colours).filter((t) => !p.coloursOut?.includes(t)).map((t) => ({ value: key(t), label: t })),
  brand: (p) => (p.specs?.brand ? [{ value: key(p.specs.brand), label: p.specs.brand }] : []),
  model: (p) => (p.specs?.model ? [{ value: key(p.specs.model), label: p.specs.model }] : []),
  ram: (p) => (p.specs?.ramGb ? [{ value: p.specs.ramGb }] : []),
  storage: (p) => (p.specs?.storageGb ? [{ value: p.specs.storageGb }] : []),
  condition: (p) => (p.specs?.condition ? [{ value: p.specs.condition }] : []),
}
const inFacet = (p: PublicProduct, s: SearchQuery, f: Facet) => {
  const chosen = s[f] as (string | number)[]
  return !chosen.length || valuesOf[f](p).some((v) => chosen.includes(v.value))
}
/** Clothes sizes in the order people expect; anything else (38, 40, "One size") by its number or letters. */
const SIZE_ORDER = ['xxs', 'xs', 's', 'm', 'l', 'xl', 'xxl', '2xl', 'xxxl', '3xl']
const orderOf = (f: Facet, v: string | number): number =>
  typeof v === 'number' ? v : f === 'condition' ? Object.keys(CONDITIONS).indexOf(v) : f === 'size' ? (SIZE_ORDER.includes(v) ? SIZE_ORDER.indexOf(v) : SIZE_ORDER.length) : 0

export interface FacetOption { value: string; label: string; count: number }
export interface SearchResult {
  products: PublicProduct[]
  /** For each list, what can still be ticked and how many products it gives. A list with nothing to choose is left out. */
  facets: { facet: Facet; label: string; options: FacetOption[] }[]
  /** Only offered when some product has it. */
  hasWarranty: boolean
  hasSoldOut: boolean
  hasPrices: boolean
  /** By slug, when a size, colour or price was asked for: the lowest and highest price among the choices that fit it. The card says that, not where the whole product begins. */
  asked: Map<string, { from: number; to: number }>
}

/** The lists that are about one thing a customer chooses (a size, a colour), not about the product as a whole. */
const CHOICE_FACETS = ['size', 'colour'] as const
type ChoiceFacet = (typeof CHOICE_FACETS)[number]
const isChoiceFacet = (f: Facet): f is ChoiceFacet => f === 'size' || f === 'colour'
/** What can be chosen of a product now. Only when nothing can (all finished, sold out) is it everything it comes in. */
const canChoose = (p: PublicProduct): Choice[] => { const all = choices(p), can = all.filter((c) => c.available); return can.length ? can : all }

export function search(all: readonly PublicProduct[], s: SearchQuery): SearchResult {
  const typed = wordsOf(s.q)
  const [min, max] = s.min !== null && s.max !== null && s.min > s.max ? [s.max, s.min] : [s.min, s.max]
  const priced = min !== null || max !== null
  // ZP-982: the size, the colour and the price that are asked for must all be true of ONE thing that can be chosen. A product
  // with Small at $25 and Medium at $30 has no Medium for $26, and nothing between $26 and $29. `skip`: for the numbers
  // beside a list, that list's own ticks do not count.
  // A hidden price never hints at itself: such a product is left out as soon as a price is asked for.
  const fits = (p: PublicProduct, c: Choice, skip?: Facet): boolean =>
    CHOICE_FACETS.every((f) => f === skip || !s[f].length || (!!c[f] && s[f].includes(key(c[f])))) &&
    (!priced || (p.priceUsd !== null && c.priceUsd !== null && c.priceUsd >= (min ?? 0) && c.priceUsd <= (max ?? Infinity)))
  const fitting = (p: PublicProduct, skip?: Facet): Choice[] => canChoose(p).filter((c) => fits(p, c, skip))
  const whole = (p: PublicProduct, skip?: Facet): boolean => FACETS.every((f) => f === skip || isChoiceFacet(f) || inFacet(p, s, f))
  const plain = all.filter((p) =>
    matchesText(p, typed) &&
    (!s.warranty || !!p.specs?.warranty) &&
    (!s.available || p.availability !== 'SOLD_OUT'))
  const matches = plain.filter((p) => whole(p) && fitting(p).length > 0)

  const label = (f: Facet, v: { value: string | number; label?: string }): string =>
    v.label ?? (f === 'condition' ? CONDITIONS[v.value as Condition] : sizeLabel(v.value as number))
  const facets = FACETS.flatMap((f) => {
    const options = new Map<string, FacetOption & { order: number }>()
    const add = (v: { value: string | number; label?: string }, n: number) => {
      const o = options.get(String(v.value)) ?? { value: String(v.value), label: label(f, v), count: 0, order: orderOf(f, v.value) }
      o.count += n
      options.set(o.value, o)
    }
    for (const p of plain) {
      if (!whole(p, f)) continue
      const left = fitting(p, f)
      if (!left.length) continue
      // A size counts a product once, and only when that size itself fits the colour and price asked for.
      if (isChoiceFacet(f)) for (const [value, text] of new Map(left.filter((c) => c[f]).map((c) => [key(c[f]), c[f]]))) add({ value, label: text }, 1)
      else for (const v of valuesOf[f](p)) add(v, 1)
    }
    // What is ticked stays on the list with 0, so it can always be taken off again.
    for (const v of s[f] as (string | number)[]) if (!options.has(String(v))) { const o = all.flatMap((x) => valuesOf[f](x)).find((x) => x.value === v); if (o) add(o, 0) }
    const list = [...options.values()].sort((a, b) => a.order - b.order || a.label.localeCompare(b.label, 'en', { numeric: true })).map(({ value, label, count }) => ({ value, label, count }))
    return list.length > 1 || s[f].length ? [{ facet: f, label: FACET_LABELS[f], options: list }] : []
  })

  // In price order, a product stands where the cheapest thing that fits what was asked puts it.
  const narrowed = priced || s.size.length > 0 || s.colour.length > 0
  const asked = new Map<string, { from: number; to: number }>()
  if (narrowed) for (const p of matches) { const prices = fitting(p).flatMap((c) => (p.priceUsd === null || c.priceUsd === null ? [] : [c.priceUsd])); if (prices.length) asked.set(p.slug, { from: Math.min(...prices), to: Math.max(...prices) }) }
  const lowest = (p: PublicProduct): number => asked.get(p.slug)?.from ?? priceSpan(p)?.from ?? p.priceUsd ?? 0
  const last = (p: PublicProduct) => Number(p.availability === 'SOLD_OUT')
  const dir = s.sort === 'price-asc' ? 1 : -1
  return {
    // `all` is newest first and the sort keeps that order; sold out and hidden prices go last.
    products: matches.sort((a, b) => last(a) - last(b) || (s.sort === 'newest' ? 0 : Number(a.priceUsd === null) - Number(b.priceUsd === null) || (lowest(a) - lowest(b)) * dir)),
    facets,
    hasWarranty: all.some((p) => p.specs?.warranty),
    hasSoldOut: all.some((p) => p.availability === 'SOLD_OUT'),
    hasPrices: all.some((p) => p.priceUsd !== null),
    asked,
  }
}

/** How many choices are on, without the typed words and the order. */
export const filterCount = (s: SearchQuery): number => FACETS.reduce((n, f) => n + s[f].length, 0) + Number(s.min !== null || s.max !== null) + Number(s.warranty) + Number(s.available)
