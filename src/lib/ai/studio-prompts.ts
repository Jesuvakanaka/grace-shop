// ZP-1674: what the Studio asks the AI for, for a business on Vyra Start. Pure; no Next imports.
// Grace Shop's own words (master-prompt.ts and listing-text.ts) are not changed: a single shop never comes here.
// The three ways a photo is made (photo-style.ts):
//   MODEL    clothes for adults, worn by a made-up model: the master prompt, without naming another shop
//   GARMENT  children's clothes, always without a person (VS11: "keep girls' garments garment-only")
//   PRODUCT  a phone or anything else that is not worn
import { buildPhotoPrompt } from './master-prompt'
import { listingSystem } from './listing-text'
import { againPrompt, type Again } from '@/lib/studio/again'
import type { PhotoStyle } from '@/lib/studio/photo-style'

/** The master prompt was written for one shop. Another business's pictures must not carry that shop's name. */
const unnamed = (text: string): string => text.replace(/for VYRA,/g, 'for an online shop,').replace(/\bVYRA /g, '')

const PLACES = {
  PRODUCT: [
    'A light oak desk by a window, with one green plant softly blurred behind, in clean morning daylight.',
    'A pale stone surface against a soft warm-grey wall, in gentle side light.',
    'A tidy living room table with a linen sofa softly blurred behind, in bright daylight.',
    'A smooth concrete shelf against a plain light wall, in cool, even light.',
    'A dark walnut table with warm evening light and a softly blurred room behind.',
    'A white surface with soft leaf shadows falling across the wall behind, in clear sunlight.',
  ],
  GARMENT: [
    'A bright, tidy room with a pale wall and a wooden peg rail, in soft morning light.',
    'A clean linen surface by a window, in soft natural daylight.',
    'A pale painted wall with one small vase of flowers beside, in gentle daylight.',
    'A light wooden floor with a soft woven rug, in bright, even light.',
  ],
} as const

const SHOTS: Record<'PRODUCT' | 'GARMENT', readonly [string, string, string]> = {
  PRODUCT: [
    'The whole product, upright and straight, on a clean, plain, very light background with a soft shadow under it. Show the side that the clearest reference photograph shows. The product fills about two thirds of the picture.',
    'The whole product in the setting given below, seen slightly from the side, true to its real size. Nothing covers it.',
    'A close view of one side that the reference photographs clearly show, sharp enough to see the material, the edges and the small parts. Do not show a side that is in none of them.',
  ],
  GARMENT: [
    'The whole garment from the front, neatly shaped on a plain wooden hanger or laid flat, on a clean, very light background. Every edge of the garment is inside the picture.',
    'The whole garment in the setting given below, hanging or laid out neatly, from a slightly different angle.',
    'A close view of the garment, sharp enough to see the fabric, the stitching and the decorations. Show only a part that the reference photographs clearly show.',
  ],
}

const RULES: Record<'PRODUCT' | 'GARMENT', string> = {
  PRODUCT: [
    'Take one realistic, high-quality photograph of a product for an online shop. The reference photographs show the actual product being sold.',
    '',
    '1. The product must stay true. This matters more than beauty.',
    '* Keep its exact shape, proportions, colour, material and finish.',
    '* Keep every camera, lens, light, button, port, speaker opening, hinge, handle and seam: the same number, the same size, the same place and the same arrangement.',
    '* Keep the maker\'s own marks that are printed or engraved on the product, exactly as they are and in the same place. Never add, complete or guess a mark, a name or a model number.',
    '* If the product shows wear, a scratch or a mark, keep it visible. A customer must see what they will receive.',
    '* If you cannot see a part in the reference photographs, do not show that part.',
    '* If it has a screen, show the screen as the reference photographs do. If they show it off, keep it off. Never add icons, words or a picture to it.',
    '* Show only what the reference photographs show. Do not add a box, charger, cable, case or other accessory.',
    '',
    '2. The photograph',
    '* No people, no hands and no faces.',
    '* Soft, natural-looking light with true colours, and no strong reflection that hides a part.',
    '* A tidy, uncluttered setting that suits the product and never competes with it. If the setting given would not suit this product, such as a large appliance on a desk, use the nearest one that does.',
    '* No text, price, logo, badge or watermark added to the picture.',
  ].join('\n'),
  GARMENT: [
    'Take one realistic, high-quality photograph of a piece of children\'s clothing for an online shop. The reference photographs show the actual garment being sold.',
    '',
    '1. No person',
    '* Show the garment alone. No child, no adult, no model, no face, no hands, no body and no lifelike mannequin, in any part of the picture, a mirror or a picture on the wall included.',
    '',
    '2. The garment must stay true. This matters more than beauty.',
    '* Keep its exact design, colour, fabric, length, cut, pattern, embroidery, decorations and stitching.',
    '* Carefully keep small details, such as bows, sequins, lace, collars, ribbons, buttons and layers: the same number and the same place.',
    '* Do not redesign or simplify it. If you cannot see a part in the reference photographs, do not show that part.',
    '* Do not add shoes, a bag, a hair bow or any other item that a customer could think is included.',
    '',
    '3. The photograph',
    '* Soft, natural-looking light with true colours.',
    '* A tidy, uncluttered setting that never competes with the garment.',
    '* No text, price, logo, badge or watermark added to the picture.',
  ].join('\n'),
}

/** Raise these when the words change, so that results of old and new instructions can be compared (ZP-1623). */
export const STUDIO_PHOTO_VERSION = 'studio-photo-v2'
export const STUDIO_LISTING_VERSION = 'studio-listing-v2'

/** What a check found in the version before, for the next try. */
const fixes = (found: string[] | undefined): string[] => (found?.length ? [`Not like the last try\nA check refused an earlier version for this. Look at the reference photographs again and do not repeat it:\n${found.map((f) => `* ${f}`).join('\n')}`] : [])

type PhotoOptions = Parameters<typeof buildPhotoPrompt>[0] & { style: PhotoStyle; again?: Again | null; fix?: string[] }

/** What the owner and the listing say about this piece, never reworded. */
function about(thing: string, o: Pick<PhotoOptions, 'notes' | 'details'>): string[] {
  const lines: string[] = []
  if (o.notes?.trim()) lines.push(`Owner's note: ${o.notes.trim()}`)
  const details = o.details.map((d) => d.trim()).filter(Boolean)
  if (details.length) lines.push(`Details that must be kept exactly:\n${details.map((d) => `* ${d}`).join('\n')}`)
  return lines.length ? [`About this ${thing}\n${lines.join('\n')}`] : []
}

/** The prompt for one photo. References in this order: the owner's photos, then photo 1 of the set, then the house model LAST. */
export function studioPhotoPrompt({ style, again, fix, ...o }: PhotoOptions): string {
  const last = [...(again ? [againPrompt(again)] : []), ...fixes(fix)]
  if (style === 'MODEL') {
    return [
      unnamed(buildPhotoPrompt({ ...o, notes: null, details: [] })),
      ...about('garment', o),
      ...last,
      'If this garment is made for a child, show the garment alone, without any person.',
    ].join('\n\n')
  }
  const thing = style === 'PRODUCT' ? 'product' : 'garment'
  const refs = [`The FIRST reference image(s) show the ${thing} being sold: take the ${thing} only from these.`]
  if (o.hasFirstPhoto) refs.push('The LAST reference image is photo 1 of this set, already made. Match its colours and quality of light, and make a clearly different picture: not the same angle, distance or background. Where it differs from the first images, the first images are right.')
  return [
    RULES[style],
    `About the reference images\n${refs.join('\n')}`,
    ...about(thing, o),
    ...(o.slot === 1 ? [`The setting\n${PLACES[style][o.seed % PLACES[style].length]}`] : []),
    `This photograph\nMake one single photograph, not a collage.\n${SHOTS[style][o.slot]}`,
    `Leave out swing tags, price tickets, shop stickers and packaging.${style === 'GARMENT' ? ' Keep every label, patch or badge that is sewn onto the garment itself.' : ''}`,
    ...last,
  ].join('\n\n')
}

export const PRODUCT_LISTING_VERSION = 'product-listing-v1'

const productListing = (shop: string) => `You are the copywriter for ${shop}. Write clear, friendly, honest product listings in British spelling and simple words.
Look at the product photos and the owner's note. Say only what you can clearly see there or what the owner's note says.
Customers buy on these words, so a wrong fact is worse than a missing one:
- Never state memory, storage, processor, battery, screen size, camera quality, network, power, year, capacity, weight or size unless the owner's note says it, or it can be read on the product itself in the photo.
- Name the maker or the model only when the owner's note says it or when it can be read on the product. Never guess it from the shape. Otherwise name the kind of product, for example "Black smartphone".
- Never say new, original, genuine, sealed, unlocked, waterproof, tested or guaranteed unless the owner's note says it.
- Never say that a box, charger, cable or other item is included unless the owner's note says it.
- If you can see wear or damage, say so plainly.
- Never mention price, delivery or stock.
"description" is 2 to 4 short sentences: what it is, what it looks like, and what the owner said about it.
"colours" is the colour you can see. "sizes", "fabric" and "care" are always null.
"altText" says in one sentence what the photo shows, for someone who cannot see it.
"details" is the checklist (up to 300 characters per item) a photo editor uses to keep the product exactly right. Up to 12 items, each one clear sentence:
- First: which sides of the product the photos show, for example "The photos show the back and the left side only".
- Then the shape, colour and finish.
- Then every camera, lens, light, button, port, opening, hinge, handle and mark, with how many there are, how they are arranged and where they sit.
- Any words or marks printed on the product, exactly as they are written.
- Any wear, scratch or damage, and where it is.
- Last: what is NOT there that an editor might wrongly add. Only say something is absent when you can clearly see that part.
- Leave out shop stickers, price tickets and packaging.
Choose categoryId only from the categories given, or null if none fits.`

/** `description` is the owner's own line about the shop, when there is one. */
export function studioListingSystem(style: PhotoStyle, description?: string | null, fix?: string[]): string {
  return [listingWords(style, description), ...fixes(fix)].join('\n\n')
}
function listingWords(style: PhotoStyle, description?: string | null): string {
  const shop = `an online shop${description?.trim() ? ` (${description.trim().replace(/\.+$/, '')})` : ''}`
  if (style === 'PRODUCT') return productListing(shop)
  const clothes = listingSystem(shop)
  return style === 'GARMENT' ? clothes.replace('reproduce the garment exactly on a model', 'reproduce the garment exactly, shown on its own without a person') : clothes
}
