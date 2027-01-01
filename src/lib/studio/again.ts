// ZP-1666: why the owner wants a photo made again. Pure; safe on the client.
// The VS11 offer: "Vyra corrects its errors free of charge. A new creative direction requires a new quote."
//   error   the photo is not true to the product: free, every time
//   change  the photo is right, and the owner wants another look: a new quote, agreed first
export type Reason = 'error' | 'change'
/** `was`: the photo that was there when another look was asked, kept until the new one is made (Michael, 1 Jan 2027). */
export interface Again { reason: Reason; words: string; was?: string }
export const WORDS_MAX = 200
/** A photo that is still wrong after this many corrections needs a person at Vyra, not another try. Never a charge. */
export const FREE_BEFORE_REVIEW = 3

export function readAgain(reason: unknown, words: unknown): Again | string {
  if (reason !== 'error' && reason !== 'change') return 'Say what is wrong, or that you want another look.'
  const w = (typeof words === 'string' ? words : '').replace(/\s+/g, ' ').trim()
  if (w.length > WORDS_MAX) return `Use at most ${WORDS_MAX} letters.`
  if (w.length < 3) return reason === 'error' ? 'Say what is not right, for example: the sleeves are too short.' : 'Say what you want, for example: a darker background.'
  return { reason, words: w }
}
const saved = (all: unknown): Record<string, Again> => (all && typeof all === 'object' && !Array.isArray(all) ? (all as Record<string, Again>) : {})
export const againFor = (all: unknown, slot: number): Again | null => saved(all)[String(slot)] ?? null
/** The photo to put back when another look could not be made; null when there is none. */
export const keptFor = (all: unknown, slot: number): string | null => saved(all)[String(slot)]?.was || null
/** The same notes without the kept photo of one slot (the new one was made, or the old one was put back). */
export const withoutKept = (all: unknown, slot: number): Record<string, Again> => { const a = { ...saved(all) }, one = a[String(slot)]; if (one) { const { was: _was, ...rest } = one; a[String(slot)] = rest }; return a }
export const withAgain = (all: unknown, slot: number, again: Again): Record<string, Again> => ({ ...saved(all), [String(slot)]: again })

/** The last part of the photo's instructions. The product stays as it is in both cases. */
export const againPrompt = ({ reason, words }: Again): string =>
  reason === 'error'
    ? `Correct this\nAn earlier version of this photograph was wrong. The owner says: "${words}". Look at the reference photographs again and make this part exactly as they show it.`
    : `What the owner wants for this photograph\n"${words}". Follow this for the setting, the light, the angle and the mood only. The rules above about the product stay as they are.`
