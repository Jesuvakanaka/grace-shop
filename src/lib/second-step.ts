// ZP-1647: a second step at sign-in, on a server with several businesses. A person who turns it on types a code from an app
// on their phone after the password. The app's key is kept locked with the business's own key, spare codes only as a
// fingerprint made with it, and every code works once. Server only.
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, randomInt } from 'node:crypto'
import { jwtVerify, SignJWT } from 'jose'
import type { NextResponse } from 'next/server'
import type { PrismaClient, User } from '@prisma/client'
import qrcode from 'qrcode-generator'
import { getJwtSecret, verifyPassword } from '@/lib/auth'
import { WebsiteError } from '@/lib/website/error'
import { appLink, newSecret, stepOf } from '@/lib/one-time-code'
import { ownerNeedsSecondStep } from '@/lib/second-step-rule'

export const SPARE_CODES = 8
export const KNOWN_DAYS = 30

const key = (use: string) => Buffer.from(hkdfSync('sha256', getJwtSecret(), '', `second-step ${use}`, 32))
function lock(text: string): string {
  const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', key('lock'), iv), body = Buffer.concat([c.update(text, 'utf8'), c.final()])
  return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64url')
}
function unlock(text: string): string {
  try {
    const b = Buffer.from(text, 'base64url'), d = createDecipheriv('aes-256-gcm', key('lock'), b.subarray(0, 12))
    d.setAuthTag(b.subarray(12, 28))
    return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8')
  } catch {
    // The server's key was changed. The way back is a new link, never sign-in without the code.
    throw new WebsiteError(409, 'Your code cannot be checked. Ask for a new sign-in link: a helper asks the owner, the owner asks Vyra.')
  }
}
const fingerprint = (userId: number, code: string) => createHmac('sha256', key('spare')).update(`${userId} ${code}`).digest('base64url')
const digits = (typed: unknown) => (typeof typed === 'string' ? typed.replace(/[\s-]/g, '') : '')
const wrong = (name: string, message: string) => new WebsiteError(400, message, { fieldErrors: { [name]: message } })
const WRONG_CODE = 'This code is not right. Use the newest code in your app.'

/** True once for each code: from the app, or a spare one, which is then gone. */
export async function takeCode(db: PrismaClient, user: User, typed: unknown): Promise<boolean> {
  const code = digits(typed)
  if (!user.codeSecret) return false
  if (/^\d{10}$/.test(code)) {
    const f = fingerprint(user.id, code)
    return (await db.$executeRaw`UPDATE "User" SET "spareCodes" = array_remove("spareCodes", ${f}), "updatedAt" = now() WHERE id = ${user.id} AND ${f} = ANY("spareCodes")`) === 1
  }
  const step = stepOf(unlock(user.codeSecret), code)
  if (step === null) return false
  return (await db.user.updateMany({ where: { id: user.id, codeSecret: user.codeSecret, codeLast: { lt: step } }, data: { codeLast: step } })).count === 1
}

/** `required`: this person cannot work without it (ZP-1628), so turning it off only makes room for another phone. */
export interface SecondStep { on: boolean; spare: number; required: boolean }
export const stateOf = (u: Pick<User, 'role' | 'codeFrom' | 'spareCodes'>): SecondStep => ({ on: u.codeFrom !== null, spare: u.codeFrom ? u.spareCodes.length : 0, required: ownerNeedsSecondStep({ role: u.role, codeFrom: null }) })

/** The key for the app, shown once. Nothing changes at sign-in until a code from the app was typed. */
export async function start(db: PrismaClient, user: User, password: unknown, shop: string): Promise<{ secret: string; link: string; square: { size: number; path: string } }> {
  if (user.codeFrom) throw new WebsiteError(409, 'The second step is on already.')
  await needPassword(user, password)
  const secret = newSecret(), link = appLink(shop, user.username, secret)
  const { count } = await db.user.updateMany({ where: { id: user.id, codeFrom: null }, data: { codeSecret: lock(secret), codeLast: 0, spareCodes: [] } })
  if (!count) throw new WebsiteError(409, 'The second step is on already.')
  return { secret, link, square: square(link) }
}
/** On, with new spare codes. Every other phone is signed out. */
export async function turnOn(db: PrismaClient, user: User, code: unknown): Promise<{ user: User; codes: string[] }> {
  if (user.codeFrom) throw new WebsiteError(409, 'The second step is on already.')
  if (!user.codeSecret) throw new WebsiteError(409, 'Begin again, please.')
  const step = stepOf(unlock(user.codeSecret), digits(code))
  if (step === null) throw wrong('code', WRONG_CODE)
  const spare = newSpare(user.id), now = new Date()
  return { codes: spare.codes, user: await db.$transaction(async (tx) => {
    const { count } = await tx.user.updateMany({ where: { id: user.id, codeFrom: null, codeSecret: user.codeSecret }, data: { codeFrom: now, codeLast: step, spareCodes: spare.kept, sessionsFrom: new Date(Math.floor(now.getTime() / 1000) * 1000) } })
    if (!count) throw new WebsiteError(409, 'Begin again, please.')
    await tx.teamChange.create({ data: { kind: 'CODE_ON', userId: user.id, person: user.fullName, role: user.role, actor: user.username } })
    return tx.user.findUniqueOrThrow({ where: { id: user.id } })
  }) }
}
export const OFF = { codeSecret: null, codeFrom: null, codeLast: 0, spareCodes: [] }
export async function turnOff(db: PrismaClient, user: User, password: unknown, code: unknown): Promise<User> {
  if (!user.codeFrom) return user
  await needPassword(user, password)
  if (!(await takeCode(db, user, code))) throw wrong('code', WRONG_CODE)
  return db.$transaction(async (tx) => {
    await tx.teamChange.create({ data: { kind: 'CODE_OFF', userId: user.id, person: user.fullName, role: user.role, actor: user.username } })
    return tx.user.update({ where: { id: user.id }, data: OFF })
  })
}
/** Eight new spare codes; the old ones stop. */
export async function renewSpare(db: PrismaClient, user: User, code: unknown): Promise<{ user: User; codes: string[] }> {
  if (!user.codeFrom) throw new WebsiteError(409, 'Turn on the second step first.')
  if (!(await takeCode(db, user, code))) throw wrong('code', WRONG_CODE)
  const spare = newSpare(user.id)
  return { codes: spare.codes, user: await db.user.update({ where: { id: user.id }, data: { spareCodes: spare.kept } }) }
}
function newSpare(userId: number) {
  const codes = new Set<string>()
  while (codes.size < SPARE_CODES) codes.add(String(randomInt(10 ** 10)).padStart(10, '0'))
  return { codes: [...codes].map((c) => `${c.slice(0, 5)} ${c.slice(5)}`), kept: [...codes].map((c) => fingerprint(userId, c)) }
}
async function needPassword(user: User, password: unknown): Promise<void> {
  if (typeof password !== 'string' || !password || !(await verifyPassword(password, user.password))) throw wrong('password', 'The password is not right.')
}
/** The square a phone's camera reads, drawn here so the key goes to nobody else. */
function square(text: string): { size: number; path: string } {
  const q = qrcode(0, 'M')
  q.addData(text)
  q.make()
  const n = q.getModuleCount()
  let path = ''
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) path += `M${x + 4} ${y + 4}h1v1h-1z`
  return { size: n + 8, path }
}

// ─── A phone the person said not to ask again ─────────────────────────────────
const cookieName = (userId: number) => `known-phone-${userId}`
const stamp = (u: User) => `${u.id} ${u.codeFrom?.getTime()}`
export async function rememberPhone(response: NextResponse, user: User): Promise<void> {
  const token = await new SignJWT({}).setProtectedHeader({ alg: 'HS256' }).setAudience('known-phone').setSubject(stamp(user)).setIssuedAt().setExpirationTime(`${KNOWN_DAYS}d`).sign(key('phone'))
  response.cookies.set(cookieName(user.id), token, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/api/auth', maxAge: KNOWN_DAYS * 86_400 })
}
/** Not after a new password, a new code app, or a removal: each of them ends what was agreed before. */
export async function knownPhone(headers: Headers, user: User): Promise<boolean> {
  const token = new RegExp(`(?:^|;) *${cookieName(user.id)}=([^;]*)`).exec(headers.get('cookie') ?? '')?.[1]
  if (!token) return false
  try {
    const { payload } = await jwtVerify(token, key('phone'), { algorithms: ['HS256'], audience: 'known-phone', subject: stamp(user) })
    return !user.sessionsFrom || (payload.iat ?? 0) >= Math.floor(user.sessionsFrom.getTime() / 1000)
  } catch { return false }
}
