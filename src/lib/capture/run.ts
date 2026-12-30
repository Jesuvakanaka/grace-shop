// One processing step per call (ZP-1100). Server only. See "Processing" in
// docs/storefront/ai-capture.md. Cloud Run gives CPU only during a request, so the
// browser calls this again and again until the draft is READY.
import type { CaptureDraft, Prisma, PrismaClient } from '@prisma/client'
import { studioStatus } from '@/lib/ai/config'
import { charge, creditsOn, redo, reserve } from '@/lib/studio/credits'
import { againFor, readAgain, withAgain } from '@/lib/studio/again'
import { needStudioOn } from '@/lib/plans/service'
import { meter, needNotPaused, needTriesLeft, type ProviderClients } from '@/lib/studio/attempts'
import { sampleAi, sampleDeps } from '@/lib/studio/sample'
import { generateFashionPhoto } from '@/lib/ai/openai-images'
import { writeListing } from '@/lib/ai/listing-text'
import { shopIdentity, shopLine } from '@/lib/marketing/ai/shop'
import { parseListingDraft } from '@/lib/ai/listing'
import { studioListingSystem, studioPhotoPrompt } from '@/lib/ai/studio-prompts'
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
  storage: ImageStorage
  /** The AI providers' own clients, for tests. Used only where credits pay for the work. */
  clients?: ProviderClients
}

export const defaultDeps = (): RunDeps => ({ writeListing, generateFashionPhoto, ...(sampleAi() ? sampleDeps : {}), storage: getImageStorage() })

const MISSING_TEXT_KEY = 'No AI key set up for the listing text'
const MISSING_PHOTO_KEY = 'OpenAI key not set up'
const SAME_VIEW = 'The AI made the same picture twice, so we did not keep it and you were not charged for it. Tap Retry to make another one.'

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

  const claim = await db.captureDraft.updateMany({
    where: { id, updatedAt: row.updatedAt },
    data: { status: 'GENERATING', error: null, busySince: new Date() },
  })
  if (claim.count === 0) return (await getDraft(db, id))!

  let cost = 0
  const unit = step.kind === 'listing' ? 'listing' : (`photo-${step.slot}` as const)
  const meterOf = creditsOn() ? meter(db, id, unit, deps.clients) : null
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
        ...(credits ? { system: studioListingSystem(style, settings?.shopDescription) } : {}),
      })
      // Sizes, fabric and care are facts about clothes; for a product they could only be guesses.
      if (style === 'PRODUCT') Object.assign(result.listing, { sizes: null, fabric: null, care: null })
      data.listing = result.listing as unknown as Prisma.InputJsonValue
      cost = result.costCents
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
      const result = await deps.generateFashionPhoto({ ...meterOf?.forPhoto(), references, prompt: credits ? studioPhotoPrompt({ ...wanted, style, again: againFor(row.photoWords, step.slot) }) : buildPhotoPrompt(wanted) })
      if (credits) {
        cost = result.costCents // spent, also when the picture is refused
        for (const key of generatedKeys.filter(Boolean)) {
          if (await sameView(result.png, await readBytes(deps.storage, key))) throw new Error(SAME_VIEW)
        }
      }
      const saved = await saveProductImage(result.png, deps.storage)
      generatedKeys = [...generatedKeys]
      generatedKeys[step.slot] = saved.key
      data.generatedKeys = generatedKeys
      cost = result.costCents
    }

    const listingDone = step.kind === 'listing' || Boolean(row.listing)
    const remaining = !listingDone || generatedKeys.some((k) => !k)
    const saved = { where: { id }, data: { ...data, aiCostCents: { increment: cost }, status: remaining ? 'GENERATING' : 'READY', error: null, busySince: null } } satisfies Prisma.CaptureDraftUpdateArgs
    if (!credits) await db.captureDraft.update(saved)
    // Saved and charged together: never one without the other.
    else await db.$transaction(async (tx) => {
      await tx.captureDraft.update(saved)
      await charge(tx, id, unit, actor)
      await meterOf?.delivered(tx)
    })
  } catch (error) {
    if (!(error instanceof Error) || ![MISSING_TEXT_KEY, MISSING_PHOTO_KEY].includes(error.message)) {
      console.error('[capture] step failed for draft', id, error instanceof Error ? error.message : error)
    }
    cost = Math.max(cost, Math.ceil((meterOf?.spentMicroUsd() ?? 0) / 10_000)) // an answer that could not be used is paid for too
    await db.captureDraft.update({ where: { id }, data: { status: 'FAILED', error: ownerMessage(error), busySince: null, ...(cost ? { aiCostCents: { increment: cost } } : {}) } })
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
  generatedKeys[slot] = ''
  await db.$transaction(async (tx) => {
    const { count } = await tx.captureDraft.updateMany({
      where: { id, updatedAt: row.updatedAt },
      data: { generatedKeys, status: 'GENERATING', error: null, ...(again ? { photoWords: withAgain(row.photoWords, slot, again) as unknown as Prisma.InputJsonValue } : {}) },
    })
    if (count === 0) throw new WebsiteError(409, 'Someone else just changed this – try again')
    if (again) await redo(tx, id, `photo-${slot}`, again.reason, opts.agreed === true, opts.actor ?? 'owner')
  })
  return (await getDraft(db, id))!
}
