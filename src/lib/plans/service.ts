// ZP-1558, ZP-992: until when a business's services are paid, in its own database. Server only, and only on a server with
// several businesses. Vyra's side is written by server/plans.ts after somebody has checked the money; the owner can stop a
// service and take that back. Every change is also a line in a journal the database never lets anyone edit.
import type { Prisma, PrismaClient, ServicePlanChangeKind } from '@prisma/client'
import { addShopDays, HARARE_OFFSET_MS, isShopDay, shopDayDate, storedShopDay } from '@/lib/shop-day'
import { WebsiteError } from '@/lib/website/error'
import { canKeep, KEPT_DAYS, NO_PLAN, planState, STUDIO, TRIAL_DAYS, TRIAL_KEPT_DAYS, websiteService, type Plan } from './stages'
import { daysFrom } from './bill'
import { billPaidBy, byHand, onePayment, tidyReference, type StillHeld } from './payment-once'
import { paidPeriods } from './periods'
import { isTier, rank, tierOf, tierOn, type Chosen, type Tier } from './tiers'

type Db = PrismaClient | Prisma.TransactionClient
export type StoredPlan = Plan & Chosen & { hold: string | null; noticeOn: string | null }

/** Today in Zimbabwe, for every business. */
export const planDay = (now = new Date()): string => new Date(now.getTime() + HARARE_OFFSET_MS).toISOString().slice(0, 10)
const key = (d: Date | null): string | null => (d ? storedShopDay(d) : null)
const date = (d: string | null): Date | null => (d ? shopDayDate(d) : null)

export async function readPlans(db: Db): Promise<Map<string, StoredPlan>> {
  return new Map((await db.servicePlan.findMany()).map((p) => [p.service, { paidUntil: key(p.paidUntil), trial: p.trial, stoppedOn: key(p.stoppedOn), hold: p.hold, noticeOn: key(p.noticeOn), tier: isTier(p.tier) ? p.tier : null, nextTier: isTier(p.nextTier) ? p.nextTier : null, nextFrom: key(p.nextFrom) }]))
}
export const NEW_PLAN: StoredPlan = { ...NO_PLAN, hold: null, noticeOn: null, tier: null, nextTier: null, nextFrom: null }

export async function websiteIsOnline(db: Db, websiteId: string, today = planDay()): Promise<boolean> {
  const p = await db.servicePlan.findUnique({ where: { service: websiteService(websiteId) } })
  return !p || planState({ paidUntil: key(p.paidUntil), trial: p.trial, stoppedOn: key(p.stoppedOn) }, today).online
}

export async function studioIsOff(db: Db): Promise<boolean> {
  return !!(await db.servicePlan.findUnique({ where: { service: STUDIO }, select: { stoppedOn: true } }))?.stoppedOn
}
export async function needStudioOn(db: Db): Promise<void> {
  if (await studioIsOff(db)) throw new WebsiteError(409, 'You turned AI photos off. Your credits and photos are kept. Turn them on again in "Your plan".')
}

type Change = { kind: ServicePlanChangeKind; plan: StoredPlan; reference?: string; note?: string }
/** One change at a time for each service: the row is locked, `make` says what changes, and the journal gets a line. */
type Make = (now: StoredPlan, tx: Prisma.TransactionClient) => Promise<Change | null> | Change | null
const change = (db: PrismaClient, service: string, actor: string, make: Make): Promise<StoredPlan> => db.$transaction((tx) => changeIn(tx, service, actor, make))
export async function changeIn(tx: Prisma.TransactionClient, service: string, actor: string, make: Make): Promise<StoredPlan> {
  await tx.servicePlan.createMany({ data: [{ service }], skipDuplicates: true })
  await tx.$queryRaw`SELECT 1 FROM "ServicePlan" WHERE service = ${service} FOR UPDATE`
  const now = (await readPlans(tx)).get(service) ?? NEW_PLAN
  const c = await make(now, tx)
  if (!c) return now
  const { paidUntil, trial, stoppedOn, hold, noticeOn, tier, nextTier, nextFrom } = c.plan
  await tx.servicePlan.update({ where: { service }, data: { paidUntil: date(paidUntil), trial, stoppedOn: date(stoppedOn), hold, noticeOn: date(noticeOn), tier, nextTier, nextFrom: date(nextFrom) } })
  await tx.servicePlanChange.create({ data: { service, kind: c.kind, reference: c.reference ?? null, paidUntil: date(paidUntil), note: c.note ?? null, actor } })
  return c.plan
}

/** The owner's own two choices. Asking again changes nothing. */
export const stop = (db: PrismaClient, service: string, actor: string, today = planDay()) =>
  change(db, service, actor, (now) => (now.stoppedOn ? null : { kind: 'STOPPED', plan: { ...now, stoppedOn: today } }))
export const keep = (db: PrismaClient, service: string, actor: string, today = planDay()) =>
  change(db, service, actor, (now) => {
    if (!now.stoppedOn) return null
    if (service !== STUDIO && !canKeep(now, today)) throw new WebsiteError(409, 'This website needs a payment before it can go online again. Nothing is lost. Please speak to Vyra.')
    return { kind: 'KEPT', plan: { ...now, stoppedOn: null, noticeOn: null } }
  })

// ─── Vyra's side ──────────────────────────────────────────────────────────────

const needWebsite = (service: string) => { if (service === STUDIO) throw new Error('AI photos are paid with credits, not by the month.') }
function needLater(until: string, now: StoredPlan, today: string) {
  if (!isShopDay(until)) throw new Error('Write the last paid day as 2027-01-31.')
  if (now.paidUntil && until <= now.paidUntil) throw new Error(`It is already paid until ${now.paidUntil}.`)
  if (until < today) throw new Error('That day has passed.')
  if (until > addShopDays(today, 400)) throw new Error('That is more than 400 days from now. Look at the date again.')
}

/**
 * A payment somebody has checked. Its number counts once for the whole business: the same again, for the same website, day and
 * amount, is harmless however it is typed; anything else with that number is refused. Coming back is free.
 */
export const pay = (db: PrismaClient, service: string, until: string, reference: string, note: string, actor: string, today = planDay(), stillHeld?: StillHeld) => {
  needWebsite(service)
  const ref = tidyReference(reference) // tidied once, here; kept and compared only in this form
  if (!ref || !note.trim()) throw new Error('A payment needs its reference and the amount.')
  // One person at a time for one payment number, whatever it is for: see payment-once.ts.
  return db.$transaction(async (tx) => { await onePayment(tx, ref); const done = await changeIn(tx, service, actor, async (now) => {
    const bill = await billPaidBy(tx, ref)
    if (bill) throw new Error(`This payment already paid bill ${bill}. Nothing was changed.`)
    const used = await byHand(tx, ref)
    if (used.fund) throw new Error('This payment number was already used for credits. Nothing was changed.')
    if (used.plans.length) {
      const [p] = used.plans
      if (used.plans.length > 1 || p.service !== service) throw new Error('This payment number was already used for another website of this business. Nothing was changed.')
      if (p.kind !== 'PAID' || key(p.paidUntil) !== until || p.note !== note) throw new Error('This reference was already used with other details. Nothing was changed.')
      return null
    }
    needLater(until, now, today)
    return { kind: 'PAID', reference: ref, note, plan: { ...now, paidUntil: until, trial: false, stoppedOn: null, noticeOn: null } }
  }); await stillHeld?.(); return done })
}

/** The plan the owner agreed to. A bigger one counts now; a smaller one from the day after the last paid day. */
export const choosePlan = (db: PrismaClient, service: string, tier: Tier, actor: string, today = planDay()) => {
  needWebsite(service)
  return change(db, service, actor, (now) => {
    const has = tierOn(now, today)
    if (has === tier && (now.nextTier === null || now.nextTier === tier)) return null
    const later = has !== null && rank(tier) < rank(has) && !now.trial && now.paidUntil !== null && now.paidUntil >= today ? addShopDays(now.paidUntil, 1) : null
    if (later && now.nextTier === tier && now.nextFrom === later) return null
    return { kind: 'PLAN', note: `${tierOf(tier).name}${later ? ` from ${later}` : ''}`, plan: { ...now, ...(later ? { tier: has, nextTier: tier, nextFrom: later } : { tier, nextTier: null, nextFrom: null }) } }
  })
}

/** The one free trial of a business. */
export const startTrial = (db: PrismaClient, service: string, actor: string, today = planDay()) => {
  needWebsite(service)
  return change(db, service, actor, async (now, tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(992, 1)`
    if (await tx.servicePlanChange.findFirst({ where: { kind: 'TRIAL' } })) throw new Error('This business has had its free trial.')
    if (await tx.website.findFirst({ where: { id: service.slice('website:'.length), openedAt: null } })) throw new Error('This website is still private. Its trial starts by itself when the owner opens it.')
    if (now.paidUntil) throw new Error('This website is paid for already.')
    return { kind: 'TRIAL', plan: { ...now, paidUntil: addShopDays(today, TRIAL_DAYS - 1), trial: true, stoppedOn: null } }
  })
}

/** Days paid while a website was private: they run from the day it opens. `from`: the first day written on its bill. */
export const waitingDays = async (db: Db, service: string): Promise<{ from: string } | null> => (await paidPeriods(db, service)).find((p) => p.onOpening) ?? null
export type TrialState = 'paid' | 'trial' | 'none'
/** How a private website is paid when it opens: a plan that runs, the business's one free trial, or nothing yet. */
export async function trialState(db: Db, service: string): Promise<TrialState> {
  if (await waitingDays(db, service)) return 'paid'
  const p = (await readPlans(db)).get(service)
  if (p?.paidUntil && planState(p, planDay()).online) return 'paid'
  return p?.paidUntil || (await db.servicePlanChange.findFirst({ where: { kind: 'TRIAL' } })) ? 'none' : 'trial'
}
/** `open` opens the website and says whether it did; its first day is then the first day of the trial, when it has no plan. */
export const startOnOpening = (db: PrismaClient, service: string, actor: string, open: (tx: Prisma.TransactionClient) => Promise<boolean>, today = planDay()) =>
  change(db, service, actor, async (now, tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(992, 1)` // one trial, also when two websites open at the same moment
    const wait = await waitingDays(tx, service) // read before it is open
    if (!(await open(tx))) return null
    // Days paid by a bill while it was private begin today, however long that took.
    if (now.paidUntil) return { kind: 'OPENED', plan: wait && wait.from < today ? { ...now, paidUntil: addShopDays(now.paidUntil, daysFrom(wait.from, today)) } : now }
    const plan = { ...now, paidUntil: addShopDays(today, TRIAL_DAYS - 1), trial: true, stoppedOn: null }
    await tx.servicePlanChange.create({ data: { service, kind: 'TRIAL', paidUntil: date(plan.paidUntil), actor } })
    return { kind: 'OPENED', plan }
  })

/** More days without a payment, for example while a payment is looked into. A trial stays a trial. */
export const extend = (db: PrismaClient, service: string, until: string, why: string, actor: string, today = planDay()) => {
  needWebsite(service)
  if (!why.trim()) throw new Error('Say why.')
  return change(db, service, actor, (now) => { needLater(until, now, today); return { kind: 'EXTENDED', note: why, plan: { ...now, paidUntil: until, noticeOn: null } } })
}

/** Keep everything whatever the date, for example because of a dispute or the law. */
export const hold = (db: PrismaClient, service: string, why: string, actor: string) => {
  if (!why.trim()) throw new Error('Say why.')
  return change(db, service, actor, (now) => (now.hold === why ? null : { kind: 'HELD', note: why, plan: { ...now, hold: why } }))
}
export const release = (db: PrismaClient, service: string, why: string, actor: string) => {
  if (!why.trim()) throw new Error('Say why.')
  return change(db, service, actor, (now) => (now.hold ? { kind: 'RELEASED', note: why, plan: { ...now, hold: null } } : null))
}

/** Writes down that somebody at Vyra wrote to the owner. Allowed only after the last kept day, and never during a hold. */
export const noteNotice = (db: PrismaClient, service: string, how: string, actor: string, today = planDay()) => {
  needWebsite(service)
  if (!how.trim()) throw new Error('Say how the owner was told.')
  return change(db, service, actor, (now) => {
    if (now.hold) throw new Error(`Everything is on hold: ${now.hold}`)
    if (planState(now, today).stage !== 'review') throw new Error(`Too early. It is kept for ${now.trial ? TRIAL_KEPT_DAYS : KEPT_DAYS} days first.`)
    return now.noticeOn ? null : { kind: 'NOTICE', note: how, plan: { ...now, noticeOn: today } }
  })
}
