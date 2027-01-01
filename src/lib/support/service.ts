// ZP-1557: help from Vyra. The owner opens the shop for a short time, only to look unless they tick that changes are allowed
// too. A person of Vyra then signs in with their own name, password and a code from their phone, and says why. All of it is
// kept in the business's own database, where it cannot be edited. Ending it counts from the next request. Server only.
import { Prisma, type PrismaClient } from '@prisma/client'
import type { HelpRole } from '@/lib/access'
import { verifyPassword } from '@/lib/auth'
import { stepOf } from '@/lib/one-time-code'
import { WebsiteError } from '@/lib/website/error'
import { HOURS, type HelpState } from './words'
import { staffList } from './staff'

/** After this long a person of Vyra signs in again, with a new code. */
export const VISIT_MINUTES = 60
const field = (name: string, message: string) => new WebsiteError(400, message, { fieldErrors: { [name]: message } })
const text = (v: unknown, name: string, ask: string): string => {
  const t = typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : ''
  if (t.length < 3) throw field(name, ask)
  if (t.length > 200) throw field(name, 'Make it shorter: 200 letters at most.')
  return t
}

// ─── The owner ────────────────────────────────────────────────────────────────

export async function readHelp(db: PrismaClient, now = new Date()): Promise<HelpState> {
  const list = await db.supportAccess.findMany({ orderBy: { id: 'desc' }, take: 20, include: { visits: { orderBy: { id: 'desc' }, include: { changes: { orderBy: { id: 'desc' }, take: 50 } } } } })
  return {
    list: list.map((a) => ({
      id: a.id, open: !a.endedAt && a.endsAt > now, mayChange: a.mayChange, reason: a.reason, openedBy: a.openedBy, from: a.createdAt.toISOString(), until: (a.endedAt && a.endedAt < a.endsAt ? a.endedAt : a.endsAt).toISOString(),
      visits: a.visits.map((v) => ({ id: v.id, fullName: v.fullName, reason: v.reason, at: v.createdAt.toISOString(), changes: v.changes.map((c) => ({ id: c.id, path: c.path, at: c.createdAt.toISOString() })) })),
    })),
  }
}

/** The owner types their password again: a phone left on a table must not be enough. */
export async function openHelp(db: PrismaClient, d: { userId: number; username: string; reason?: unknown; hours?: unknown; mayChange?: unknown; password?: unknown }): Promise<void> {
  const reason = text(d.reason, 'reason', 'Write what you need help with.')
  const hours = HOURS.find((h) => h === d.hours)
  if (!hours) throw field('hours', 'Choose how long.')
  const user = await db.user.findUniqueOrThrow({ where: { id: d.userId } })
  if (typeof d.password !== 'string' || !d.password || !(await verifyPassword(d.password, user.password))) throw field('password', 'The password is not right.')
  const now = new Date()
  try {
    await db.$transaction(async (tx) => {
      // What was open before ends, so there is never more allowed than the owner sees.
      await tx.supportAccess.updateMany({ where: { endedAt: null }, data: { endedAt: now, endedBy: d.username } })
      await tx.supportAccess.create({ data: { reason, mayChange: d.mayChange === true, openedBy: d.username, createdAt: now, endsAt: new Date(now.getTime() + hours * 3_600_000) } })
    })
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new WebsiteError(409, 'It was opened at this moment on another phone. Look at the list below.')
    throw error
  }
}
export async function endHelp(db: PrismaClient, who: string): Promise<void> {
  await db.supportAccess.updateMany({ where: { endedAt: null }, data: { endedAt: new Date(), endedBy: who } })
}

// ─── Vyra ─────────────────────────────────────────────────────────────────────

/** A hash of nothing anybody knows, so an unknown name takes as long to refuse. */
const NOBODY = '$2a$10$ag2JO1PiK3pOdLzjh6kc/e62DJpKprXRQzrAz/taOIv9pPx56yGXi'
const REFUSED = 'The name, the password or the code is not right. Use the newest code in your app; each works once.'

export async function comeIn(db: PrismaClient, d: { name?: unknown; password?: unknown; code?: unknown; reason?: unknown }): Promise<{ id: number; staff: string; endsAt: Date }> {
  const reason = text(d.reason, 'reason', 'Write why you come in. The owner reads this.')
  const person = staffList().find((s) => s.name === (typeof d.name === 'string' ? d.name.trim().toLowerCase() : ''))
  const right = await verifyPassword(typeof d.password === 'string' ? d.password : '', person?.password ?? NOBODY)
  const step = person ? stepOf(person.code, typeof d.code === 'string' ? d.code.replace(/\s/g, '') : '') : null
  if (!person || !right || step === null) throw new WebsiteError(401, REFUSED)
  const now = new Date(), access = await db.supportAccess.findFirst({ where: { endedAt: null, endsAt: { gt: now } } })
  if (!access) throw new WebsiteError(403, 'The owner has not opened this shop for Vyra. Ask them to do it: More, "Help from Vyra".')
  const endsAt = new Date(Math.min(access.endsAt.getTime(), now.getTime() + VISIT_MINUTES * 60_000))
  try {
    const visit = await db.supportVisit.create({ data: { accessId: access.id, staff: person.name, fullName: person.fullName, reason, codeStep: step, createdAt: now, endsAt }, select: { id: true, staff: true, endsAt: true } })
    // ZP-1557/ZP-1668: the owner is told that somebody came in, once for each visit. Telling must never stop the help itself.
    await db.ownerMessage.createMany({ data: [{ key: `support:visit:${visit.id}`, kind: 'support', title: 'Somebody from Vyra came in to help', text: `${person.fullName} from Vyra opened your shop to help, because you allowed it. The reason they gave: "${reason.slice(0, 300)}". ${access.mayChange ? 'They may change products and websites; every change is written down.' : 'They can look and cannot change anything.'} They never see your customers, sales or money. You can end this at any time: More, "Help from Vyra".` }], skipDuplicates: true }).catch(() => null)
    return visit
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new WebsiteError(401, REFUSED)
    throw error
  }
}

/** What this visit may do right now, or null when it is over: time, the owner's stop, or a person who left Vyra. */
export async function liveHelp(db: PrismaClient, visitId: number, username: string, now = new Date()): Promise<HelpRole | null> {
  const v = await db.supportVisit.findUnique({ where: { id: visitId }, include: { access: true } })
  if (!v || username !== `vyra:${v.staff}` || v.endsAt <= now || v.access.endedAt || v.access.endsAt <= now || !staffList().some((s) => s.name === v.staff)) return null
  return v.access.mayChange ? 'HELP_CHANGE' : 'HELP_LOOK'
}
export async function writeChange(db: PrismaClient, visitId: number, method: string, path: string): Promise<void> {
  await db.supportChange.create({ data: { visitId, method, path: path.slice(0, 200) } })
}
export async function helpUser(db: PrismaClient, visitId: number, role: HelpRole) {
  const v = await db.supportVisit.findUniqueOrThrow({ where: { id: visitId } })
  return { id: 0, username: `vyra:${v.staff}`, fullName: `${v.fullName} (Vyra)`, role, helpUntil: v.endsAt.toISOString() }
}
