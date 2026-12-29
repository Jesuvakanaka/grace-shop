// ZP-1673: search and filters on an electronics website. Everything the customer chose is in the address, so it can be
// shared, reloaded and gone back to. Pure; safe on the client and server.
import { CONDITIONS, isCondition, isRam, isStorage, sizeLabel, type Condition } from '@/lib/storefront-model/specs'
import type { PublicProduct } from './dto'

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
  min: number | null
  max: number | null
  warranty: boolean
  available: boolean
  sort: SearchSort
}
export const EMPTY_SEARCH: SearchQuery = { q: '', category: [], brand: [], model: [], ram: [], storage: [], condition: [], min: null, max: null, warranty: false, available: false, sort: 'newest' }

/** The lists a customer ticks from, in the order they are shown. */
export const FACETS = ['category', 'brand', 'model', 'ram', 'storage', 'condition'] as const
export type Facet = (typeof FACETS)[number]
export const FACET_LABELS: Record<Facet, string> = { category: 'Category', brand: 'Brand', model: 'Model', ram: 'Memory (RAM)', storage: 'Storage', condition: 'Condition' }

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

const valueOf: Record<Facet, (p: PublicProduct) => string | number | undefined> = {
  category: (p) => p.category.slug,
  brand: (p) => (p.specs?.brand ? key(p.specs.brand) : undefined),
  model: (p) => (p.specs?.model ? key(p.specs.model) : undefined),
  ram: (p) => p.specs?.ramGb,
  storage: (p) => p.specs?.storageGb,
  condition: (p) => p.specs?.condition,
}
const inFacet = (p: PublicProduct, s: SearchQuery, f: Facet) => {
  const chosen = s[f] as (string | number)[]
  const v = valueOf[f](p)
  return !chosen.length || (v !== undefined && chosen.includes(v))
}

export interface FacetOption { value: string; label: string; count: number }
export interface SearchResult {
  products: PublicProduct[]
  /** For each list, what can still be ticked and how many products it gives. A list with nothing to choose is left out. */
  facets: { facet: Facet; label: string; options: FacetOption[] }[]
  /** Only offered when some product has it. */
  hasWarranty: boolean
  hasSoldOut: boolean
  hasPrices: boolean
}

export function search(all: readonly PublicProduct[], s: SearchQuery): SearchResult {
  const typed = wordsOf(s.q)
  const [min, max] = s.min !== null && s.max !== null && s.min > s.max ? [s.max, s.min] : [s.min, s.max]
  const plain = all.filter((p) =>
    matchesText(p, typed) &&
    // A hidden price never hints at itself: such a product is left out as soon as a price is asked for.
    ((min === null && max === null) || (p.priceUsd !== null && p.priceUsd >= (min ?? 0) && p.priceUsd <= (max ?? Infinity))) &&
    (!s.warranty || !!p.specs?.warranty) &&
    (!s.available || p.availability !== 'SOLD_OUT'))
  const matches = plain.filter((p) => FACETS.every((f) => inFacet(p, s, f)))

  const label = (f: Facet, p: PublicProduct): string => {
    const v = valueOf[f](p)
    if (f === 'category') return p.category.name
    if (f === 'brand' || f === 'model') return p.specs![f]!
    return f === 'condition' ? CONDITIONS[v as Condition] : sizeLabel(v as number)
  }
  const facets = FACETS.flatMap((f) => {
    const options = new Map<string, FacetOption & { order: number }>()
    const add = (p: PublicProduct, n: number) => {
      const v = valueOf[f](p)
      if (v === undefined) return
      const o = options.get(String(v)) ?? { value: String(v), label: label(f, p), count: 0, order: typeof v === 'number' ? v : f === 'condition' ? Object.keys(CONDITIONS).indexOf(v) : 0 }
      o.count += n
      options.set(o.value, o)
    }
    for (const p of plain) if (FACETS.every((g) => g === f || inFacet(p, s, g))) add(p, 1)
    // What is ticked stays on the list with 0, so it can always be taken off again.
    for (const v of s[f] as (string | number)[]) if (!options.has(String(v))) { const p = all.find((x) => valueOf[f](x) === v); if (p) add(p, 0) }
    const list = [...options.values()].sort((a, b) => a.order - b.order || a.label.localeCompare(b.label, 'en', { numeric: true })).map(({ value, label, count }) => ({ value, label, count }))
    return list.length > 1 || s[f].length ? [{ facet: f, label: FACET_LABELS[f], options: list }] : []
  })

  const last = (p: PublicProduct) => Number(p.availability === 'SOLD_OUT')
  const dir = s.sort === 'price-asc' ? 1 : -1
  return {
    // `all` is newest first and the sort keeps that order; sold out and hidden prices go last.
    products: matches.sort((a, b) => last(a) - last(b) || (s.sort === 'newest' ? 0 : Number(a.priceUsd === null) - Number(b.priceUsd === null) || ((a.priceUsd ?? 0) - (b.priceUsd ?? 0)) * dir)),
    facets,
    hasWarranty: all.some((p) => p.specs?.warranty),
    hasSoldOut: all.some((p) => p.availability === 'SOLD_OUT'),
    hasPrices: all.some((p) => p.priceUsd !== null),
  }
}

/** How many choices are on, without the typed words and the order. */
export const filterCount = (s: SearchQuery): number => FACETS.reduce((n, f) => n + s[f].length, 0) + Number(s.min !== null || s.max !== null) + Number(s.warranty) + Number(s.available)
