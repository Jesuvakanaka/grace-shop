// ZP-1552: the people of one business, in its own database. Server only. An invitation is a link for one person: it works
// once, for three days, and only with the phone number it was made for. Only the link's hash is kept.
import { createHash, randomBytes } from 'node:crypto'
import type { Prisma, PrismaClient, TeamChangeKind, User } from '@prisma/client'
import { isTeamRole, type TeamRole } from '@/lib/access'
import { hashPassword } from '@/lib/auth'
import { normalizePhone } from '@/lib/marketing/consent'
import { needPlaceInTeam } from '@/lib/plans/usage'
import { OFF } from '@/lib/second-step'
import { validateNewPassword } from '@/lib/password-policy'
import { WebsiteError } from '@/lib/website/error'

export const INVITE_DAYS = 3
export const MAX_WRONG = 5

export interface Person { id: number; fullName: string; username: string; role: string; active: boolean; phone: string | null; you: boolean; secondStep: boolean }
export interface OpenInvite { id: number; fullName: string; phone: string; role: string; userId: number | null; expiresAt: string; expired: boolean }
export interface Team { people: Person[]; invites: OpenInvite[] }

const hashOf = (token: string) => createHash('sha256').update(token).digest('hex')
const field = (name: string, message: string, status = 400) => new WebsiteError(status, message, { fieldErrors: { [name]: message } })
const log = (tx: Prisma.TransactionClient, kind: TeamChangeKind, p: { userId: number | null; person: string; role: string }, actor: string) => tx.teamChange.create({ data: { kind, ...p, actor } })
/** One second later than now, rounded down as a session's time is, so a session made in this very second is over too. */
const endSessions = () => new Date((Math.floor(Date.now() / 1000) + 1) * 1000)

export async function readTeam(db: PrismaClient, me: number): Promise<Team> {
  const [people, invites] = await Promise.all([
    db.user.findMany({ orderBy: [{ active: 'desc' }, { id: 'asc' }] }),
    db.teamInvite.findMany({ where: { usedAt: null, withdrawnAt: null, role: { not: 'OWNER' } }, orderBy: { id: 'desc' }, take: 50 }),
  ])
  return {
    people: people.map((u) => ({ id: u.id, fullName: u.fullName, username: u.username, role: u.role, active: u.active, phone: u.phone, you: u.id === me, secondStep: u.codeFrom !== null })),
    invites: invites.map((i) => ({ id: i.id, fullName: i.fullName, phone: i.phone, role: i.role, userId: i.userId, expiresAt: i.expiresAt.toISOString(), expired: i.expiresAt <= new Date() || i.wrongTries >= MAX_WRONG })),
  }
}

async function makeLink(tx: Prisma.TransactionClient, d: { userId: number | null; fullName: string; phone: string; role: string }, actor: string): Promise<string> {
  const token = randomBytes(24).toString('base64url')
  // An older link of the same person stops working.
  await tx.teamInvite.updateMany({ where: { usedAt: null, withdrawnAt: null, ...(d.userId ? { userId: d.userId } : { userId: null, phone: d.phone }) }, data: { withdrawnAt: new Date() } })
  await tx.teamInvite.create({ data: { ...d, tokenHash: hashOf(token), createdBy: actor, expiresAt: new Date(Date.now() + INVITE_DAYS * 86_400_000) } })
  return token
}

export async function invite(db: PrismaClient, d: { fullName?: unknown; phone?: unknown; role?: unknown }, actor: string): Promise<{ token: string; phone: string; fullName: string }> {
  const fullName = typeof d.fullName === 'string' ? d.fullName.trim().replace(/\s+/g, ' ') : ''
  if (!fullName || fullName.length > 80) throw field('fullName', 'Write their name.')
  const phone = normalizePhone(d.phone)
  if (!phone) throw field('phone', 'Write their WhatsApp number, for example 077 123 4567.')
  if (!isTeamRole(d.role)) throw field('role', 'Choose what they may do.')
  const role = d.role
  const known = await db.user.findFirst({ where: { phone }, select: { fullName: true, active: true } })
  if (known) throw field('phone', known.active ? `${known.fullName} has this number and is in your team already.` : `${known.fullName} had this number. Let them back in below.`, 409)
  const token = await db.$transaction(async (tx) => {
    await tx.teamInvite.updateMany({ where: { userId: null, phone, usedAt: null, withdrawnAt: null }, data: { withdrawnAt: new Date() } })
    await needPlaceInTeam(tx)
    const t = await makeLink(tx, { userId: null, fullName, phone, role }, actor)
    await log(tx, 'INVITED', { userId: null, person: fullName, role }, actor)
    return t
  })
  return { token, phone, fullName }
}

/** Somebody who forgot their password. Their old password works until they choose a new one. */
export async function newLink(db: PrismaClient, userId: number, typed: unknown, actor: string, allowOwner = false): Promise<{ token: string; phone: string; fullName: string }> {
  const user = await person(db, userId, allowOwner)
  if (!user.active) throw new WebsiteError(409, `${user.fullName} is not in your team now. Let them back in first.`)
  const phone = user.phone ?? normalizePhone(typed)
  if (!phone) throw field('phone', 'Write their WhatsApp number, for example 077 123 4567.')
  const token = await db.$transaction(async (tx) => {
    const t = await makeLink(tx, { userId, fullName: user.fullName, phone, role: user.role }, actor)
    await log(tx, 'NEW_LINK', { userId, person: user.fullName, role: user.role }, actor)
    return t
  })
  return { token, phone, fullName: user.fullName }
}

export async function withdraw(db: PrismaClient, inviteId: number, actor: string): Promise<void> {
  await db.$transaction(async (tx) => {
    const { count } = await tx.teamInvite.updateMany({ where: { id: inviteId, usedAt: null, withdrawnAt: null }, data: { withdrawnAt: new Date() } })
    if (!count) return
    const i = await tx.teamInvite.findUniqueOrThrow({ where: { id: inviteId } })
    await log(tx, 'WITHDRAWN', { userId: i.userId, person: i.fullName, role: i.role }, actor)
  })
}

/** The owner cannot be changed or removed from the app, so a business is never left without one. */
async function person(db: PrismaClient | Prisma.TransactionClient, id: number, allowOwner = false): Promise<User> {
  const user = await db.user.findUnique({ where: { id } })
  if (!user) throw new WebsiteError(404, 'Person not found')
  if (user.role === 'OWNER' && !allowOwner) throw new WebsiteError(409, 'The owner cannot be changed here.')
  return user
}
export async function setRole(db: PrismaClient, id: number, role: unknown, actor: string): Promise<void> {
  if (!isTeamRole(role)) throw field('role', 'Choose what they may do.')
  await db.$transaction(async (tx) => {
    const user = await person(tx, id)
    if (user.role === role) return
    await tx.user.update({ where: { id }, data: { role: role satisfies TeamRole } })
    await tx.teamInvite.updateMany({ where: { userId: id, usedAt: null }, data: { role } })
    await log(tx, 'ROLE', { userId: id, person: user.fullName, role }, actor)
  })
}
/** Out at once, on every phone. What they wrote down stays, with their name. */
export async function remove(db: PrismaClient, id: number, actor: string): Promise<void> {
  await db.$transaction(async (tx) => {
    const user = await person(tx, id)
    if (!user.active) return
    await tx.user.update({ where: { id }, data: { active: false, sessionsFrom: endSessions() } })
    await tx.teamInvite.updateMany({ where: { userId: id, usedAt: null, withdrawnAt: null }, data: { withdrawnAt: new Date() } })
    await log(tx, 'REMOVED', { userId: id, person: user.fullName, role: user.role }, actor)
  })
}
export async function letBack(db: PrismaClient, id: number, actor: string): Promise<void> {
  await db.$transaction(async (tx) => {
    const user = await person(tx, id)
    if (user.active) return
    await needPlaceInTeam(tx)
    await tx.user.update({ where: { id }, data: { active: true } })
    await log(tx, 'RETURNED', { userId: id, person: user.fullName, role: user.role }, actor)
  })
}

// ─── The invited person's side: no session, only the link ─────────────────────

const GONE = 'This link does not work any more. Ask the shop for a new one.'
async function openInvite(db: PrismaClient, token: unknown) {
  if (typeof token !== 'string' || !/^[\w-]{32}$/.test(token)) throw new WebsiteError(404, GONE)
  const i = await db.teamInvite.findUnique({ where: { tokenHash: hashOf(token) }, include: { user: true } })
  if (!i || i.usedAt || i.withdrawnAt || i.expiresAt <= new Date() || i.wrongTries >= MAX_WRONG || (i.user && !i.user.active)) throw new WebsiteError(404, GONE)
  return i
}
/** What the page shows before anything is typed. The number itself is not told. */
export async function lookAtInvite(db: PrismaClient, token: unknown): Promise<{ fullName: string; role: string; username: string | null }> {
  const i = await openInvite(db, token)
  return { fullName: i.fullName, role: i.role, username: i.user?.username ?? null }
}

export async function join(db: PrismaClient, d: { token?: unknown; phone?: unknown; username?: unknown; password?: unknown }): Promise<User> {
  const i = await openInvite(db, d.token)
  const username = i.user?.username ?? (typeof d.username === 'string' ? d.username.trim().toLowerCase() : '')
  // Everything that can be put right is told at once, and none of it counts as a wrong number.
  const errors: Record<string, string> = {}
  const phone = normalizePhone(d.phone)
  if (!phone) errors.phone = 'Write your WhatsApp number, for example 077 123 4567.'
  if (!i.user && !/^[a-z0-9][a-z0-9._-]{2,29}$/.test(username)) errors.username = 'Use 3 to 30 small letters or numbers, with no spaces.'
  const checked = validateNewPassword(username, d.password)
  if (!checked.ok) errors.password = checked.error
  if (Object.keys(errors).length) throw new WebsiteError(400, 'Please look at the marked places.', { fieldErrors: errors })
  if (phone !== i.phone) {
    // Counted in the database, so many tries at the same moment count too.
    await db.teamInvite.update({ where: { id: i.id }, data: { wrongTries: { increment: 1 } } })
    throw field('phone', 'This is not the number the link was sent to. Try again.')
  }
  const password = await hashPassword(d.password as string)
  try {
    return await db.$transaction(async (tx) => {
      const { count } = await tx.teamInvite.updateMany({ where: { id: i.id, usedAt: null, withdrawnAt: null, wrongTries: { lt: MAX_WRONG }, expiresAt: { gt: new Date() } }, data: { usedAt: new Date() } })
      if (!count) throw new WebsiteError(404, GONE)
      const user = i.userId
        ? await tx.user.update({ where: { id: i.userId }, data: { password, phone: i.phone, ...OFF, sessionsFrom: new Date(Math.floor(Date.now() / 1000) * 1000) } })
        : await tx.user.create({ data: { username, password, fullName: i.fullName, role: i.role, phone: i.phone } })
      // A new link is also the way back for somebody who lost the phone with the codes.
      if (i.user?.codeFrom) await log(tx, 'CODE_OFF', { userId: user.id, person: user.fullName, role: user.role }, user.username)
      await log(tx, i.userId ? 'NEW_PASSWORD' : 'JOINED', { userId: user.id, person: user.fullName, role: user.role }, user.username)
      return user
    })
  } catch (error) {
    if ((error as { code?: unknown }).code === 'P2002') throw field('username', 'Somebody has this sign-in name already. Choose another.', 409)
    throw error
  }
}
