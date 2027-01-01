// One processing step per call (ZP-1100). Server only. See "Processing" in
// docs/storefront/ai-capture.md. Cloud Run gives CPU only during a request, so the
// browser calls this again and again until the draft is READY.
import type { CaptureDraft, Prisma, PrismaClient } from '@prisma/client'
import { studioStatus } from '@/lib/ai/config'
import { charge, creditsOn, redo, releaseLook, reserve } from '@/lib/studio/credits'
import { againFor, keptFor, readAgain, withAgain, withoutKept } from '@/lib/studio/again'
import { needStudioOn } from '@/lib/plans/service'
import { meter, needNotPaused, needTriesLeft, type ProviderClients } from '@/lib/studio/attempts'
import { sampleAi, sampleDeps } from '@/lib/studio/sample'
import { generateFashionPhoto, PHOTO_MODEL } from '@/lib/ai/openai-images'
import { LISTING_PROMPT_VERSION, OPENAI_LISTING_MODEL, listingModel, writeListing } from '@/lib/ai/listing-text'
import { CHECK_VERSION, checkResult, type CheckInput } from '@/lib/ai/studio-check'
import { RULES_VERSION, UNCHECKED, refusedWords, verdictOf, wordingFindings, type Finding } from '@/lib/studio/check'
import { listingKey, outputOf, ownerSaid, referencesOf, refusedBefore, seenBefore, writeCheck, type CheckRow } from '@/lib/studio/checks'
import { checkOf } from '@/lib/studio/prices'
import { shopIdentity, shopLine } from '@/lib/marketing/ai/shop'
import { parseListingDraft } from '@/lib/ai/listing'
import { PRODUCT_LISTING_VERSION, STUDIO_LISTING_VERSION, STUDIO_PHOTO_VERSION, studioListingSystem, studioPhotoPrompt } from '@/lib/ai/studio-prompts'
import { sameView } from './same-view'
import { buildPhotoPrompt, usesHouseModel, type PhotoSlot } from '@/lib/ai/master-prompt'
import { getImageStorage, saveProductImage, type ImageStorage } from '@/lib/storage/images'
import { WebsiteError } from '@/lib/website/http'
import { SLOT_COUNT, getDraft, isBusy, styleOf, toDraftDto, type CaptureDraftDto } from './drafts'
import { getHouseModelKey } from './house-model'
import { ownerMessage } from './owner-message'

export { ownerMessage }

export type RunDeps = {
  writeListing: typeof writeListing
  generateFashionPhoto: typeof generateFashionPhoto
  /** The second look (ZP-1623). Without it the owner is asked to look. Used only where credits pay for the work. */
  check?: typeof checkResult
  storage: ImageStorage
  /** The AI providers' own clients, for tests. Used only where credits pay for the work. */
  clients?: ProviderClients
}

export const defaultDeps = (): RunDeps => ({ writeListing, generateFashionPhoto, check: checkResult, ...(sampleAi() ? sampleDeps : {}), storage: getImageStorage() })

const MISSING_TEXT_KEY = 'No AI key set up for the listing text'
const MISSING_PHOTO_KEY = 'OpenAI key not set up'
const REPEAT: Finding = { code: 'repeat', sure: true, note: 'It was the same picture as another one of this product.' }

/** A part that the check refused. The first time the Studio simply tries again; after that the owner is told. */
class Refused extends Error {}

type Step = { kind: 'listing' } | { kind: 'photo'; slot: PhotoSlot } | { kind: 'done' }

function slotsOf(d: Pick<CaptureDraft, 'imageMode' | 'generatedKeys'>): string[] {
  if (d.imageMode !== 'AI') return []
  return Array.from({ length: SLOT_COUNT }, (_, i) => d.generatedKeys[i] ?? '')
}

function nextStep(d: CaptureDraft): Step {
  if (!d.listing) return { kind: 'listing' }
  const empty = slotsOf(d).findIndex((k) => !k)
  return empty >= 0 ? { kind: 'photo', slot: empty as PhotoSlot } : { kind: 'done' }
}

async function readBytes(storage: ImageStorage, key: string): Promise<Buffer> {
  const stored = await storage.get(key)
  if (!stored) throw new Error('A saved photo is missing. Please add the garment again.')
  return Buffer.from(await new Response(stored.stream).arrayBuffer())
}


/** A photo this making wrote to storage and the draft did not keep: removed, unless something else shows the same file. */
async function dropUnkept(db: PrismaClient, storage: RunDeps['storage'], id: number, key: string): Promise<void> {
  try {
    const used = (await db.captureDraft.count({ where: { OR: [{ generatedKeys: { has: key } }, { ownKeys: { has: key } }, { referenceKeys: { has: key } }] } })) + (await db.productImage.count({ where: { imageKey: key } }))
      + Number((await db.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM "CaptureDraft" WHERE strpos("photoWords"::text, ${key}) > 0`)[0].n) // a first photo kept during another look
    if (!used) await storage.delete(key)
  } catch (e) { console.error('[capture] a photo that was not kept could not be removed for draft', id, e instanceof Error ? e.message : e) }
}

/** The draft was thrown away or finished while a part was being made. */
class Closed extends Error {}

/**
 * Do the next step of a draft and return it. A conditional update claims the
 * step (the claim is `busySince`), so two parallel calls never
 * make the same photo: the second just returns the draft as it is.
 */
export async function runNextStep(db: PrismaClient, id: number, deps: RunDeps = defaultDeps(), actor = 'owner'): Promise<CaptureDraftDto> {
  const row = await db.captureDraft.findUnique({ where: { id } })
  if (!row) throw new WebsiteError(404, 'Draft not found')
  if (row.status === 'APPROVED' || row.status === 'REJECTED') {
    throw new WebsiteError(400, `This draft is ${row.status.toLowerCase()}.`)
  }
  const step = nextStep(row)
  if (step.kind === 'done') {
    if (row.status !== 'READY' || row.error) {
      await db.captureDraft.updateMany({ where: { id, updatedAt: row.updatedAt }, data: { status: 'READY', error: null } })
    }
    return (await getDraft(db, id))!
  }
  if (isBusy(row)) return toDraftDto(row)

  const claimedAt = new Date()
  const claim = await db.captureDraft.updateMany({
    where: { id, updatedAt: row.updatedAt },
    data: { status: 'GENERATING', error: null, busySince: claimedAt },
  })
  if (claim.count === 0) return (await getDraft(db, id))!

  let cost = 0
  let again = false
  let savedKey = '' // a photo written to storage by this making; removed again if the draft does not keep it
  const unit = step.kind === 'listing' ? 'listing' : (`photo-${step.slot}` as const)
  const meterOf = creditsOn() ? meter(db, id, unit, deps.clients) : null
  const checkMeter = creditsOn() ? meter(db, id, checkOf(unit), deps.clients) : null
  const spent = () => (meterOf?.spentMicroUsd() ?? 0) + (checkMeter?.spentMicroUsd() ?? 0)
  const refusedEarlier = creditsOn() ? await refusedBefore(db, id, unit) : { times: 0, notes: [] }
  let checked: CheckRow | null = null
  /** ZP-1623: `rules` need no AI. What they refuse is not shown to the second AI, which costs money. */
  const secondLook = async (rules: Finding[], made: CheckInput['made'], about: Pick<CheckInput, 'references' | 'details' | 'maker'>, by: Pick<CheckRow, 'output' | 'maker' | 'makerVersion'>) => {
    let findings = rules, evaluator = 'rules', evaluatorVersion = RULES_VERSION
    if (verdictOf(rules) !== 'REJECTED') {
      try {
        if (!deps.check) throw new Error('no second check')
        const seen = await deps.check({ ...about, style: styleOf(row), notes: row.notes, made, clients: checkMeter?.forListing() ?? {} })
        await checkMeter?.delivered(db)
        findings = [...rules, ...seen.findings]; evaluator = seen.model; evaluatorVersion = `${CHECK_VERSION}+${RULES_VERSION}`
      } catch (error) {
        console.error('[capture] second check failed for draft', id, unit, error instanceof Error ? error.name : '')
        findings = [...rules, UNCHECKED]
      }
    }
    checked = { ...by, draftId: id, unit, savedAs: null, references: referencesOf(row, about.details), evaluator, evaluatorVersion, findings }
    if (verdictOf(findings) !== 'REJECTED') return
    await writeCheck(db, checked)
    again = refusedEarlier.times === 0
    throw new Refused(refusedWords(unit, findings))
  }
  try {
    const data: Prisma.CaptureDraftUpdateInput = {}
    let generatedKeys = slotsOf(row)

    const credits = meterOf !== null
    if (credits) {
      await needNotPaused(db)
      await needStudioOn(db)
      await needTriesLeft(db, id, unit)
    }
    const style = styleOf(row)
    if (step.kind === 'listing') {
      if (!studioStatus().text) throw new Error(MISSING_TEXT_KEY)
      if (credits) await reserve(db, row, actor) // ZP-1666: the whole quote is set aside before any work
      const categories = await db.category.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } })
      const references = await Promise.all(row.referenceKeys.map((k) => readBytes(deps.storage, k)))
      // ZP-1130: the shop is named only as the owner described it in Marketing settings (read, never created here).
      const settings = await db.marketingSettings.findUnique({ where: { id: 1 }, select: { shopDescription: true, market: true } })
      const result = await deps.writeListing({
        references,
        categories,
        shop: shopLine(shopIdentity(settings), settings?.market),
        audience: row.audience,
        notes: row.notes,
        listingType: row.listingType,
        ...meterOf?.forListing(),
        ...(credits ? { system: studioListingSystem(style, settings?.shopDescription, refusedEarlier.notes) } : {}),
      })
      // Sizes, fabric and care are facts about clothes; for a product they could only be guesses.
      if (style === 'PRODUCT') Object.assign(result.listing, { sizes: null, fabric: null, care: null })
      cost = result.costCents
      if (credits) {
        await secondLook(wordingFindings(result.listing, row.notes), { listing: result.listing }, { references, details: result.listing.details, maker: result.writer === 'claude' ? 'anthropic' : 'openai' },
          { output: outputOf(result.listing), maker: sampleAi() ? 'sample' : result.writer === 'claude' ? listingModel() : OPENAI_LISTING_MODEL, makerVersion: style === 'PRODUCT' ? PRODUCT_LISTING_VERSION : `${STUDIO_LISTING_VERSION}/${LISTING_PROMPT_VERSION}` })
        checked!.savedAs = listingKey(result.listing)
      }
      data.listing = result.listing as unknown as Prisma.InputJsonValue
    } else {
      if (!studioStatus().photos) throw new Error(MISSING_PHOTO_KEY)
      if (credits) await reserve(db, row, actor) // a draft from before credits; otherwise already done
      const listing = parseListingDraft(row.listing, [])
      const references = await Promise.all(row.referenceKeys.map((k) => readBytes(deps.storage, k)))
      // Order matters, the prompt names it: garment, then Image 1, then the house model LAST.
      const hasFirstPhoto = step.slot > 0 && Boolean(generatedKeys[0])
      if (hasFirstPhoto) references.push(await readBytes(deps.storage, generatedKeys[0]))
      const houseKey = style === 'MODEL' && usesHouseModel(row.audience) ? await getHouseModelKey(db) : null
      if (houseKey) references.push(await readBytes(deps.storage, houseKey))
      const wanted = { slot: step.slot, seed: row.id, audience: row.audience, notes: row.notes, details: listing.details, hasFirstPhoto, hasHouseModel: Boolean(houseKey) }
      const result = await deps.generateFashionPhoto({ ...meterOf?.forPhoto(), references, prompt: credits ? studioPhotoPrompt({ ...wanted, style, again: againFor(row.photoWords, step.slot), fix: refusedEarlier.notes }) : buildPhotoPrompt(wanted) })
      if (credits) {
        cost = result.costCents // spent, also when the picture is refused
        const output = outputOf(result.png)
        let repeat = await seenBefore(db, id, output)
        for (const key of generatedKeys.filter(Boolean)) repeat ||= await sameView(result.png, await readBytes(deps.storage, key))
        await secondLook(repeat ? [REPEAT] : [], { photo: result.png, slot: step.slot }, { references: references.slice(0, row.referenceKeys.length), details: listing.details, maker: 'openai' },
          { output, maker: sampleAi() ? 'sample' : PHOTO_MODEL, makerVersion: `${STUDIO_PHOTO_VERSION}/${style}` })
      }
      const saved = await saveProductImage(result.png, deps.storage)
      generatedKeys = [...generatedKeys]
      generatedKeys[step.slot] = saved.key
      savedKey = saved.key
      data.generatedKeys = generatedKeys
      // The new look is there: the photo kept in case it failed is not needed any more.
      if (credits && keptFor(row.photoWords, step.slot)) data.photoWords = withoutKept(row.photoWords, step.slot) as unknown as Prisma.InputJsonValue
      if (checked) (checked as CheckRow).savedAs = saved.key
      cost = result.costCents
    }

    cost = Math.max(cost, Math.ceil(spent() / 10_000))
    const listingDone = step.kind === 'listing' || Boolean(row.listing)
    const remaining = !listingDone || generatedKeys.some((k) => !k)
    const saved = { where: { id }, data: { ...data, aiCostCents: { increment: cost }, status: remaining ? 'GENERATING' : 'READY', error: null, busySince: null } } satisfies Prisma.CaptureDraftUpdateArgs
    if (!credits) await db.captureDraft.update(saved)
    // Saved and charged together: never one without the other.
    else await db.$transaction(async (tx) => {
      // A draft that was thrown away or finished while this part was being made (a making that took very long) keeps
      // nothing of it: its credits have gone back, so nothing more is saved, charged or shown.
      // The same when this making was given up as too slow and the draft went on without it (another making began or
      // ended, a photo was asked again): what this one read at its start is old, and saving it would wipe paid photos.
      const [still] = await tx.$queryRaw<{ status: string; busySince: Date | null }[]>`SELECT status::text AS status, "busySince" FROM "CaptureDraft" WHERE id = ${id} FOR UPDATE`
      if (still?.status === 'REJECTED' || still?.status === 'APPROVED' || still?.busySince?.getTime() !== claimedAt.getTime()) throw new Closed()
      // Only this making's own part is written, onto the draft as it is NOW. A making that was given up by time alone
      // (nobody took a new turn) still holds what it read at its start; meanwhile a photo may have been sent back or
      // another look asked, and saving the old picture of the draft would undo that.
      const final: Prisma.CaptureDraftUpdateArgs = { where: { id }, data: { ...saved.data } }
      if (step.kind === 'photo') {
        const cur = await tx.captureDraft.findUniqueOrThrow({ where: { id }, select: { generatedKeys: true, imageMode: true, photoWords: true, listing: true } }), keys = slotsOf(cur)
        // The place is taken, or this photo was asked again in other words since: this answer is for a question nobody has any more.
        if (keys[step.slot] || JSON.stringify(againFor(cur.photoWords, step.slot)) !== JSON.stringify(againFor(row.photoWords, step.slot))) throw new Closed()
        keys[step.slot] = savedKey
        final.data = { ...saved.data, generatedKeys: keys, status: !cur.listing || keys.some((k) => !k) ? 'GENERATING' : 'READY', photoWords: keptFor(cur.photoWords, step.slot) ? (withoutKept(cur.photoWords, step.slot) as unknown as Prisma.InputJsonValue) : undefined }
      }
      await tx.captureDraft.update(final)
      await charge(tx, id, unit, actor)
      await meterOf?.delivered(tx)
      if (checked) await writeCheck(tx, checked)
    })
  } catch (error) {
    if (creditsOn() && savedKey) await dropUnkept(db, deps.storage, id, savedKey)
    if (error instanceof Closed) return (await getDraft(db, id))!
    if (!(error instanceof Refused) && (!(error instanceof Error) || ![MISSING_TEXT_KEY, MISSING_PHOTO_KEY].includes(error.message))) {
      console.error('[capture] step failed for draft', id, error instanceof Error ? error.message : error)
    }
    cost = Math.max(cost, Math.ceil(spent() / 10_000)) // an answer that could not be used is paid for too
    const failed = { status: again ? ('GENERATING' as const) : ('FAILED' as const), error: again ? null : error instanceof Refused ? error.message : ownerMessage(error), busySince: null, ...(cost ? { aiCostCents: { increment: cost } } : {}) }
    // With credits: only while this making is still the draft's own (not thrown away, finished or overtaken). A single shop: as before.
    // Another look that could not be made (Michael, 1 Jan 2027): the photo that was there is put back, what was set aside
    // for the look goes back at once, and nothing more is charged. The owner is told in plain words.
    const kept = creditsOn() && !again && step.kind === 'photo' ? keptFor(row.photoWords, step.slot) : null
    if (kept) {
      const slot = step.kind === 'photo' ? step.slot : 0
      await db.$transaction(async (tx) => {
        const [now] = await tx.$queryRaw<{ status: string; busySince: Date | null }[]>`SELECT status::text AS status, "busySince" FROM "CaptureDraft" WHERE id = ${id} FOR UPDATE`
        if (!now || now.status === 'REJECTED' || now.status === 'APPROVED' || now.busySince?.getTime() !== claimedAt.getTime()) return
        const cur = await tx.captureDraft.findUniqueOrThrow({ where: { id }, select: { generatedKeys: true, imageMode: true, photoWords: true } }), keys = slotsOf(cur)
        if (!keys[slot]) keys[slot] = kept
        const back = await releaseLook(tx, id, `photo-${slot}`, actor)
        await tx.captureDraft.update({ where: { id }, data: { ...failed, generatedKeys: keys, photoWords: withoutKept(cur.photoWords, slot) as unknown as Prisma.InputJsonValue, error: `The new look could not be made. Your first photo is kept${back ? `, and the ${back} credits for the new look are back` : ''}. You can ask again.` } })
      })
    } else if (creditsOn()) await db.captureDraft.updateMany({ where: { id, busySince: claimedAt, status: { notIn: ['REJECTED', 'APPROVED'] } }, data: failed })
    else await db.captureDraft.update({ where: { id }, data: failed })
  }
  return (await getDraft(db, id))!
}

/** Clear one AI photo and queue it to be made again (the next run makes it). */
export async function regenerateSlot(db: PrismaClient, id: number, slot: unknown, opts: { reason?: unknown; words?: unknown; agreed?: boolean; actor?: string } = {}): Promise<CaptureDraftDto> {
  if (slot !== 0 && slot !== 1 && slot !== 2) throw new WebsiteError(400, 'slot must be 0, 1 or 2', { field: 'slot' })
  const row = await db.captureDraft.findUnique({ where: { id } })
  if (!row) throw new WebsiteError(404, 'Draft not found')
  if (row.imageMode !== 'AI') throw new WebsiteError(400, 'This draft uses your own photos.')
  const again = creditsOn() ? readAgain(opts.reason, opts.words) : null
  if (typeof again === 'string') throw new WebsiteError(400, again, { field: 'words' })
  if (again) await needStudioOn(db) // before the old photo goes
  if (row.status === 'APPROVED' || row.status === 'REJECTED') throw new WebsiteError(400, `This draft is ${row.status.toLowerCase()}.`)
  if (isBusy(row)) throw new WebsiteError(409, 'A photo is being made right now. Try again in a moment.')
  const generatedKeys = slotsOf(row)
  if (again && !generatedKeys[slot]) return toDraftDto(row) // asked for already, and not made yet: never paid twice
  const was = generatedKeys[slot]
  generatedKeys[slot] = ''
  // Another look keeps the photo that is there until the new one is made; a mistake is not kept.
  const note = again ? (again.reason === 'change' && was ? { ...again, was } : again) : null
  await db.$transaction(async (tx) => {
    const { count } = await tx.captureDraft.updateMany({
      where: { id, updatedAt: row.updatedAt },
      data: { generatedKeys, status: 'GENERATING', error: null, ...(note ? { photoWords: withAgain(row.photoWords, slot, note) as unknown as Prisma.InputJsonValue } : {}) },
    })
    if (count === 0) throw new WebsiteError(409, 'Someone else just changed this – try again')
    if (again?.reason === 'error') await ownerSaid(tx, row, `photo-${slot}`)
    if (again) await redo(tx, id, `photo-${slot}`, again.reason, opts.agreed === true, opts.actor ?? 'owner')
  })
  return (await getDraft(db, id))!
}
