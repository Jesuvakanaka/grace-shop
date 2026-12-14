// VYRA master prompt for AI model photos (ZP-1100). Server-only; no Next imports.
// Each product gets its own scene and poses (picked from the draft id by
// pickLook), so the storefront no longer shows every garment in the same room
// and the same three poses. Product accuracy, model, styling and image quality
// rules are unchanged.

export const MASTER_PROMPT = [
  'VYRA Premium Fashion Photography — Master Prompt',
  'Create 3 separate, high-resolution, photorealistic fashion promotional photographs for VYRA, using the uploaded clothing photograph as the primary product reference.',
  '',
  '1. Product accuracy — most important',
  'The uploaded garment is the actual product being sold.',
  '* Preserve its exact design, colour, fabric texture, length, proportions, cut, patterns, embroidery, decorative elements, and stitching.',
  '* Carefully reproduce small details, including butterflies, bows, sequins, embellishments, lace, collars, ribbons, and layered fabric.',
  '* Do not redesign, simplify, or significantly modify the garment.',
  '* If the product is photographed lying flat, realistically show how it would fit when worn.',
  '* The clothing must remain the main focus of every photograph.',
  '',
  '2. Model',
  'Select a beautiful, photorealistic fictional African model appropriate for the garment.',
  "For children's clothing, use a cheerful, naturally beautiful, age-appropriate child with an adorable smile, neat hairstyle, and playful elegance.",
  'For adult clothing, use an attractive, professionally styled model with natural proportions, confident expressions, and elegant presentation.',
  'Maintain the same fictional model identity, facial features, hairstyle, skin tone, and body proportions across all three images.',
  '',
  '3. Create three different poses',
  'Each photograph has its own pose, given below under "This photograph". Follow it, and make it look natural, relaxed and believable, never stiff or copied from a catalogue template.',
  'Image 1 always shows the entire outfit clearly from head to toe, including the shoes.',
  "For children's dresses, the child may gently hold out the dress to showcase its shape and layers.",
  'In every pose, keep the garment visible and its design accurate: hands, props, hair and furniture must not hide important clothing details.',
  'Every photograph must be a separate standalone image, not a collage.',
  '',
  '4. VYRA campaign setting',
  'The setting for this set is given below under "This set\'s scene". Photograph it as a real, beautiful location in a premium fashion campaign:',
  '* Let the place have its own true colours, materials and light, instead of always using the same studio tones.',
  '* Professional, flattering lighting that suits the place: natural daylight outdoors, soft window or interior light indoors, with soft shadows.',
  '* A tidy, uncluttered background with gentle depth of field, so the garment stays the main focus.',
  '* Colours in the scene that complement the garment and never clash with it or overpower it.',
  '* Tasteful props that belong to the place and do not distract from the clothing.',
  'Adapt the scene to suit the garment and the wearer. If it would clearly not suit this garment (for example swimwear in an office, or a formal evening gown on a playground), keep its mood and move to the nearest setting that does suit it.',
  "For children's clothing, keep the setting safe, cheerful and age-appropriate.",
  'All three images of the set happen in the same location with the same lighting; each may use a different spot or camera angle within it.',
  '',
  '5. Styling',
  'Choose shoes and accessories that coordinate beautifully with the garment.',
  "For girls' dresses, consider matching Mary Jane shoes, a small hair bow, and simple age-appropriate accessories.",
  'For adult outfits, choose stylish shoes, tasteful jewellery, and complementary trousers or skirts.',
  'Do not allow accessories to cover important clothing details.',
  '',
  '6. Image quality',
  'Produce luxury fashion campaign photography with:',
  '* Photorealistic skin, hair, fabric, and anatomy.',
  '* Sharp garment details and natural fabric draping.',
  '* Professional editorial lighting.',
  '* Beautiful, realistic colour reproduction.',
  '* Full-body framing wherever practical.',
  '* Natural, believable facial expressions.',
  '* Clean compositions suitable for an online luxury fashion store.',
  'Avoid artificial-looking skin, distorted anatomy, excessive retouching, unrealistic fabric, and cluttered backgrounds.',
  '',
  '7. Branding',
  'Maintain a consistent VYRA visual identity.',
  'For product catalogue photographs, omit all logos, watermarks, prices, and text.',
  '',
  '8. Final output',
  'Generate exactly 3 separate photographs of the same model wearing the same garment, in the scene and poses given below.',
  'Use three distinct poses but maintain consistent model identity, garment design, lighting quality, and campaign aesthetics.',
  'The ultimate goal is to make customers fall in love with the clothing while accurately showing the real product they will purchase.',
  '',
].join('\n')

export type PhotoSlot = 0 | 1 | 2

const CHILD_RE = /\b(girls?|boys?|kids?|child|children|baby|babies|toddlers?|teens?)\b/i

/**
 * Whether the stored house model (an adult woman) should wear this garment.
 * Children's and men's pieces keep the master prompt's own model guidance.
 */
export function usesHouseModel(audience?: string | null): boolean {
  const a = audience?.trim() ?? ''
  return !CHILD_RE.test(a) && !/\b(men|mens|man|male)\b/i.test(a)
}

/** Scenes for adult clothing. Each brings its own place, colours and light. */
export const ADULT_SCENES = [
  'A lush garden in full bloom on a sunny morning: green hedges, flowering shrubs and a stone path, in soft natural daylight.',
  'A bright, modern office with large windows, light wood desks, green plants and a city view, in clean daylight.',
  'A stylish city street with elegant shopfronts and a clean pavement, in warm late-afternoon sun.',
  'A charming café terrace with small round tables, potted plants and a striped awning, in soft daylight.',
  'A seaside promenade with the ocean and pale sand behind, in gentle golden-hour light.',
  'A rooftop terrace overlooking a city skyline at sunset, with warm glowing light.',
  'A contemporary art gallery with white walls, polished concrete floors and large colourful artworks, in even gallery light.',
  'A green park with tall trees and dappled sunlight on the grass.',
  'A grand hotel lobby with marble floors, brass details and tall arched windows, in warm interior light.',
  'A wildflower meadow in the countryside with rolling hills behind, in soft golden-hour light.',
  'A glass botanical greenhouse full of tropical palms and ferns, in bright diffused light.',
  'A modern, airy living room with a linen sofa, bookshelves and large windows, in soft morning light.',
  'An elegant VYRA boutique with ivory and champagne tones, tasteful wall panels, flowers and soft curtains, in soft studio light.',
  'A stylish restaurant in the early evening, with warm pendant lights and a softly blurred dining room behind.',
  'A sunlit courtyard with whitewashed walls, terracotta pots and bougainvillea, in bright clear light.',
  'A university library with tall wooden bookshelves and reading lamps, in warm, calm light.',
] as const

/** Scenes for children's clothing: cheerful, safe and age-appropriate. */
export const CHILD_SCENES = [
  'A flower garden in full bloom on a sunny morning, with a white picket fence and soft natural light.',
  'A green park with tall trees, dappled sunlight and a picnic blanket on the grass.',
  "A cheerful birthday party in a bright garden, with pastel balloons and a decorated table softly blurred behind.",
  'A sandy beach with gentle waves behind, in soft golden-hour light.',
  "A cosy, bright children's playroom with soft rugs, wooden toys and large windows.",
  'An autumn park path with golden leaves on the ground, in warm afternoon light.',
  'A glass botanical greenhouse full of green plants and flowers, in bright diffused light.',
  'A whimsical VYRA boutique with pastel flowers, subtle decorative gifts and soft textures, in soft studio light.',
  'A sunny meadow full of wildflowers and butterflies, in soft golden light.',
  'A pretty front porch of a family home with potted flowers and a wooden swing, in soft daylight.',
] as const

/** Image 1: full-length, the whole outfit and shoes clearly visible. */
export const HERO_POSES = [
  'Standing confidently facing the camera with a natural smile, full length.',
  'Walking towards the camera mid-stride, relaxed and smiling, full length.',
  'Standing in a relaxed three-quarter turn with one hand lightly on the hip, full length.',
  'Leaning lightly against a wall, pillar or railing that belongs to the scene, full length, outfit fully visible.',
  'Standing with weight on one leg and arms relaxed, looking slightly off camera with a soft smile, full length.',
] as const

/** Image 2: movement and everyday life in the scene. */
export const LIFESTYLE_POSES = [
  'Walking past the camera in a natural three-quarter profile, as if caught in the moment.',
  'A gentle twirl or turn that shows how the garment moves.',
  'A candid, laughing moment, adjusting a sleeve or the hair without hiding the garment.',
  'Interacting naturally with the scene (for example holding a cup, touching a flower or browsing a book), garment fully visible.',
  'Stepping up or down a few steps, captured in motion.',
] as const

/** Image 3: a different angle or a seated moment, close enough for fabric detail. */
export const ANGLE_POSES = [
  'Seated elegantly on a bench, steps or chair that suits the scene, garment visible and its design accurate.',
  'A three-quarter back view looking over the shoulder, showing the back and side of the garment.',
  'Leaning on a table, railing or counter, framed from the knees up so fabric details are sharp.',
  'Sitting relaxed on the edge of a low wall, sofa or grass (as the scene allows), garment draped naturally.',
  'A waist-up portrait with a warm expression, close enough to show collar, sleeves, texture and small details.',
] as const

/** Extra choices that only suit children. */
const CHILD_LIFESTYLE_POSES = [
  'Skipping or running happily, captured mid-motion.',
  'Holding out the dress or garment with both hands to show its shape and layers.',
] as const

/** Small integer hash, so consecutive draft ids land far apart. */
function mix(n: number): number {
  let x = (n | 0) ^ 0x9e3779b9
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b)
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35)
  return (x ^ (x >>> 16)) >>> 0
}

function pick<T>(list: readonly T[], seed: number, salt: number): T {
  return list[mix(seed * 31 + salt) % list.length]
}

export type PhotoLook = { scene: string; poses: [string, string, string] }

/**
 * The scene and three poses for one product. Chosen from `seed` (the draft id),
 * so every photo of a set (and any remake of one) shares the same scene, while
 * different products get different scenes and poses.
 */
export function pickLook(seed: number, audience?: string | null): PhotoLook {
  const child = CHILD_RE.test(audience?.trim() ?? '')
  const scenes = child ? CHILD_SCENES : ADULT_SCENES
  const lifestyle = child ? [...LIFESTYLE_POSES, ...CHILD_LIFESTYLE_POSES] : LIFESTYLE_POSES
  return {
    scene: pick(scenes, seed, 1),
    poses: [pick(HERO_POSES, seed, 2), pick(lifestyle, seed, 3), pick(ANGLE_POSES, seed, 4)],
  }
}

/**
 * Prompt for one photo. The reference images must be sent in this order:
 * the garment photo(s), then Image 1 of the set (when `hasFirstPhoto`), then
 * the house model (when `hasHouseModel`) LAST.
 */
export function buildPhotoPrompt(opts: {
  slot: PhotoSlot
  /** Picks the scene and poses; use the draft id so a set stays consistent. */
  seed: number
  audience?: string | null
  notes?: string | null
  details: string[]
  hasFirstPhoto: boolean
  hasHouseModel: boolean
}): string {
  const look = pickLook(opts.seed, opts.audience)
  const parts: string[] = [MASTER_PROMPT]
  const refs = ['The FIRST reference image(s) show the garment being sold: take the garment only from these.']
  if (opts.hasFirstPhoto) {
    refs.push(
      'The next reference image is Image 1 of this set, already made: use the same model, hair, styling, location, lighting and campaign look as in it, and the same garment details. Do not copy its pose or exact framing.',
    )
  }
  if (opts.hasHouseModel) {
    refs.push(
      'The LAST reference image shows the VYRA house model. She is the model in this photograph: keep her face, hair, skin tone, body shape and proportions exactly the same, so she is clearly the same person. Use that image only for who the model is; ignore her clothing, pose and background there.',
    )
  }
  parts.push(`About the reference images\n${refs.join('\n')}`)

  const about: string[] = []
  const audience = opts.audience?.trim()
  const notes = opts.notes?.trim()
  if (audience) about.push(`Intended for: ${audience}.`)
  if (notes) about.push(`Owner's note: ${notes}`)
  const details = opts.details.map((d) => d.trim()).filter(Boolean)
  if (details.length > 0) about.push(`Details that must be kept exactly:\n${details.map((d) => `* ${d}`).join('\n')}`)
  if (about.length > 0) parts.push(`About this garment\n${about.join('\n')}`)

  parts.push(`This set's scene\n${look.scene}`)
  parts.push(
    `This photograph\nMake only Image ${opts.slot + 1} now, as one single standalone photograph, not a collage. Do not make the other images.\nPose: ${look.poses[opts.slot]}`,
  )
  parts.push(
    'Remove hangers, swing tags, price tickets and their plastic fasteners. Omit any logos, watermarks, prices or text added to the picture, but keep every label, patch or badge that is sewn onto the garment itself.',
  )
  return parts.join('\n\n')
}
