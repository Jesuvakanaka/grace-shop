// ZP-1673: the facts of a phone or another electronics product, as the owner confirmed them. Every one is optional and
// public. Nothing here is ever guessed from a name or a photo. Pure; used by the owner's form, the API and the website.

export const CONDITIONS = { new: 'New', refurbished: 'Refurbished', used: 'Used' } as const
export type Condition = keyof typeof CONDITIONS
/** In GB. A list to pick from, so the same size is never spelt two ways. */
export const RAM_SIZES = [1, 2, 3, 4, 6, 8, 12, 16, 18, 24, 32, 36, 48, 64, 96, 128] as const
export const STORAGE_SIZES = [4, 8, 16, 32, 64, 128, 256, 512, 1024, 2048, 4096, 8192] as const
export const SPEC_TEXT_MAX = { brand: 40, model: 60, warranty: 80, inBox: 200 } as const

export interface ProductSpecs {
  brand?: string
  model?: string
  ramGb?: number
  storageGb?: number
  condition?: Condition
  warranty?: string
  inBox?: string
}
export const SPEC_KEYS = ['brand', 'model', 'ramGb', 'storageGb', 'condition', 'warranty', 'inBox'] as const satisfies readonly (keyof ProductSpecs)[]

export const isCondition = (v: unknown): v is Condition => typeof v === 'string' && Object.hasOwn(CONDITIONS, v)
export const isRam = (v: unknown): v is number => (RAM_SIZES as readonly unknown[]).includes(v)
export const isStorage = (v: unknown): v is number => (STORAGE_SIZES as readonly unknown[]).includes(v)
export const sizeLabel = (gb: number): string => (gb >= 1024 ? `${gb / 1024} TB` : `${gb} GB`)

/** What is stored, read leniently: anything that is not a known fact is left out. Null when nothing is left. */
export function readSpecs(json: unknown): ProductSpecs | null {
  if (typeof json !== 'object' || json === null || Array.isArray(json)) return null
  const j = json as Record<string, unknown>
  const out: ProductSpecs = {}
  for (const k of ['brand', 'model', 'warranty', 'inBox'] as const) {
    const v = j[k]
    if (typeof v === 'string' && v.trim()) out[k] = v.trim().slice(0, SPEC_TEXT_MAX[k])
  }
  if (isRam(j.ramGb)) out.ramGb = j.ramGb
  if (isStorage(j.storageGb)) out.storageGb = j.storageGb
  if (isCondition(j.condition)) out.condition = j.condition
  return Object.keys(out).length ? out : null
}

/** The same facts, whatever order they were stored in. */
export const sameSpecs = (a: ProductSpecs | null, b: ProductSpecs | null): boolean => SPEC_KEYS.every((k) => a?.[k] === b?.[k])

const squash = (s: string) => s.toLowerCase().replace(/\s+/g, '')

/**
 * The name customers see. Two versions of one phone often have the same name, so the memory and storage are added
 * unless the name says them already: they then stay apart in lists, shared links and WhatsApp messages.
 */
export function nameWithSizes(name: string, specs: ProductSpecs | null): string {
  const said = squash(name)
  const sizes = [specs?.ramGb, specs?.storageGb].filter((n): n is number => n !== undefined).map(sizeLabel)
  // "8GB", "8 GB RAM" and the short "8/256GB" all say 8 GB.
  const missing = sizes.filter((s) => !new RegExp(`(?<!\\d)(${squash(s)}|${parseInt(s)}[/+]\\d)`).test(said))
  return missing.length && missing.length === sizes.length ? `${name}, ${sizes.join(' / ')}` : missing.length ? `${name}, ${missing.join(' / ')}` : name
}

/** Label and value, in reading order, for the product's details. */
export function specRows(specs: ProductSpecs | null | undefined): { label: string; value: string }[] {
  if (!specs) return []
  const rows: [string, string | undefined][] = [
    ['Brand', specs.brand],
    ['Model', specs.model],
    ['Memory (RAM)', specs.ramGb && sizeLabel(specs.ramGb) || undefined],
    ['Storage', specs.storageGb && sizeLabel(specs.storageGb) || undefined],
    ['Condition', specs.condition && CONDITIONS[specs.condition]],
    ['Warranty', specs.warranty],
    ['In the box', specs.inBox],
  ]
  return rows.flatMap(([label, value]) => (value ? [{ label, value }] : []))
}
