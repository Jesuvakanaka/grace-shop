// ZP-1623: what a second look at the Studio's work can say, and the wording rules that need no AI. Pure; no Next imports.
import type { ListingDraft } from '@/lib/ai/listing'
import type { Unit } from './prices'

/** PASSED: nothing found. LOOK: the owner has to look before using it. REJECTED: not kept and not charged. */
export type Verdict = 'PASSED' | 'LOOK' | 'REJECTED'
export type Code =
  | 'changed' // the product is not as in the owner's photos
  | 'added' // a thing, word or logo that the product does not have
  | 'person' // somebody in a picture that must show nobody
  | 'unseen' // a side that none of the owner's photos show
  | 'repeat' // the same picture as another of the set
  | 'claim' // words that neither the photos nor the owner's note support
  | 'number' // a figure that is not in the owner's note
  | 'flaw' // blurred, bent or cut off
  | 'unclear' // the photos are not good enough to compare
  | 'unchecked' // nobody could look
  | 'owner' // the owner said that it is wrong
export interface Finding { code: Code; sure: boolean; note: string }
/** What the owner's screen gets for one part. */
export interface CheckShown { verdict: Verdict; notes: string[] }

/** Ugly is for the owner to judge; only a wrong product, an invented fact or a repeat is refused, and only when it is certain. */
const REFUSED: readonly Code[] = ['changed', 'added', 'person', 'unseen', 'repeat', 'claim', 'owner']
export const refusing = (f: Finding): boolean => f.sure && REFUSED.includes(f.code)
export const verdictOf = (found: Finding[]): Verdict => (found.some(refusing) ? 'REJECTED' : found.length ? 'LOOK' : 'PASSED')

export const RULES_VERSION = 'rules-v1'
export const UNCHECKED: Finding = { code: 'unchecked', sure: false, note: 'The second check could not be done. Compare it with your own photos.' }

const flat = (s: string | null | undefined): string => (s ?? '').toLowerCase().replace(/[\s-]+/g, '')
/** Promises a customer can hold the shop to. Without the owner's word they are never written. */
const PROMISES = /\b(guaranteed?|warrant(?:y|ies)|genuine|authentic|unlocked|water[ -]?proof|water[ -]?resistant|factory[ -]sealed|brand[ -]new|refurbished)\b/gi
const MONEY = /(?:\bUS)?\$\s?\d|\b\d+\s?(?:USD|dollars?)\b|\bfree (?:delivery|shipping)\b/i
const FIGURES = /\b\d+(?:[.,]\d+)?\s?(?:gb|tb|mah|mp|megapixels?|hz|ghz|watts?|w|kg|grams?|cm|mm|ml|litres?|inch(?:es)?|years?|months?|%)(?![a-z])/gi
/** What cloth is made of cannot be seen. "Linen-look" says so itself. */
const FIBRES = /\b(cotton|silk|wool|linen|cashmere|polyester|viscose|rayon|nylon|leather|suede)\b(?![ -](?:look|like|style|effect|feel))/gi

const once = (words: RegExpMatchArray | null): string[] => [...new Map((words ?? []).map((w) => [flat(w), w.trim()])).values()]

/** Words that nothing supports, found without any AI: the same answer every time. */
export function wordingFindings(listing: ListingDraft, notes: string | null | undefined): Finding[] {
  const said = flat(notes), text = [listing.publicName, listing.description, listing.altText, listing.colours, listing.fabric, listing.care].filter(Boolean).join('. ')
  const unsaid = (words: RegExpMatchArray | null) => once(words).filter((w) => !said.includes(flat(w)))
  const found: Finding[] = []
  if (MONEY.test(text)) found.push({ code: 'claim', sure: true, note: 'The words speak of a price or delivery.' })
  for (const w of unsaid(text.match(PROMISES))) found.push({ code: 'claim', sure: true, note: `The words say “${w}”, and your note does not.` })
  for (const w of unsaid(text.match(FIGURES))) found.push({ code: 'number', sure: false, note: `Is “${w}” right? It is not in your note.` })
  for (const w of unsaid(text.match(FIBRES))) found.push({ code: 'claim', sure: false, note: `Is it really ${w.toLowerCase()}? It is not in your note.` })
  if (listing.sizes && listing.sizes.split(/[\s,;/]+/).some((s) => s && !said.includes(flat(s)))) found.push({ code: 'number', sure: false, note: `Are these the right sizes: ${listing.sizes}? They are not all in your note.` })
  return found
}

/** What the owner reads when a part was refused twice. */
export const refusedWords = (unit: Unit, found: Finding[]): string => {
  const why = found.find(refusing)?.note
  return `${unit === 'listing' ? 'The description was not right for your product' : 'The picture was not right'}, so we did not keep it and you were not charged for it.${why ? ` ${why}` : ''} Tap Retry to make another one.`
}
