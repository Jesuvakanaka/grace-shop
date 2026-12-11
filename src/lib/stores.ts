// Multi-store: the stores on this database, who works in each, and running work once per store. Server only.
// Store and StoreMember are not scoped by src/lib/db.ts (they are how a store is chosen), so every function here
// decides itself which stores it may see.
import type { PrismaClient, Prisma } from '@prisma/client'
import prisma from '@/lib/db'
import { isShopKey, runAsShop } from '@/lib/shop-key'
import { ADMIN_PAGE_SECTIONS } from '@/lib/host-routing'
import { WebsiteError } from '@/lib/website/http'

export const STORE_STATUSES = ['DRAFT', 'LIVE', 'PAUSED'] as const
export type StoreStatus = (typeof STORE_STATUSES)[number]
export const STORE_ROLES = ['OWNER', 'STAFF'] as const
export type StoreRole = (typeof STORE_ROLES)[number]

/**
 * Names a store can't take: every top-level path of the public site and the back office, so vyra.co.zw/<store>
 * never hides a page. tests/stores.test.ts fails if a new top-level storefront page is added without listing it here.
 */
export const RESERVED_STORE_KEYS: ReadonlySet<string> = new Set([
  // Storefront pages (src/app/site/*) and their clean URLs.
  'shop', 'new', 'collections', 'p', 'visit', 'about', 'privacy', 'review', 'stores', 'site',
  // Shared paths.
  'api', 'brand', '_next', 'admin', 'login', 'logout', 'setup', 'account', 'help', 'www', 'static', 'public',
  'favicon.ico', 'robots.txt', 'sitemap.xml', 'manifest.webmanifest', 'icon', 'apple-icon',
  ...ADMIN_PAGE_SECTIONS,
])

type Db = PrismaClient | Prisma.TransactionClient

/** Why this key can't be used, or null when it can. */
export function storeKeyProblem(key: string): string | null {
  if (!isShopKey(key)) return 'Use lowercase letters, numbers and dashes only (at most 40), starting with a letter or number.'
  if (key.length < 2) return 'Use at least 2 characters.'
  if (RESERVED_STORE_KEYS.has(key)) return `"${key}" is already a page on the site. Choose another name.`
  return null
}

/** A suggested key from a store's name: "Grace & Co." -> "grace-co". */
export function suggestStoreKey(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '')
}

export interface StoreSummary {
  key: string
  name: string
  status: StoreStatus
  createdAt: Date
}

const toSummary = (s: { key: string; name: string; status: string; createdAt: Date }): StoreSummary => ({
  key: s.key,
  name: s.name,
  status: (STORE_STATUSES as readonly string[]).includes(s.status) ? (s.status as StoreStatus) : 'DRAFT',
  createdAt: s.createdAt,
})

export async function listStores(db: Db = prisma, where: { status?: StoreStatus[] } = {}): Promise<StoreSummary[]> {
  const rows = await db.store.findMany({
    where: where.status ? { status: { in: where.status } } : {},
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })
  return rows.map(toSummary)
}

export async function getStore(key: string, db: Db = prisma): Promise<StoreSummary | null> {
  if (!isShopKey(key)) return null
  const row = await db.store.findUnique({ where: { key } })
  return row ? toSummary(row) : null
}

/** A store the public can see: LIVE only. */
export async function getLiveStore(key: string, db: Db = prisma): Promise<StoreSummary | null> {
  const s = await getStore(key, db)
  return s && s.status === 'LIVE' ? s : null
}

export interface Membership {
  storeKey: string
  storeName: string
  storeStatus: StoreStatus
  role: StoreRole
}

/** The stores a person works in (a paused store still lets its people in, to fix what made it paused). */
export async function membershipsOf(userId: number, db: Db = prisma): Promise<Membership[]> {
  const rows = await db.storeMember.findMany({
    where: { userId },
    include: { store: true },
    orderBy: [{ store: { createdAt: 'asc' } }, { id: 'asc' }],
  })
  return rows.map((r) => ({
    storeKey: r.storeKey,
    storeName: r.store.name,
    storeStatus: toSummary(r.store).status,
    role: r.role === 'OWNER' ? 'OWNER' : 'STAFF',
  }))
}

export async function membership(userId: number, storeKey: string, db: Db = prisma): Promise<Membership | null> {
  return (await membershipsOf(userId, db)).find((m) => m.storeKey === storeKey) ?? null
}

export async function isPlatformAdmin(userId: number, db: Db = prisma): Promise<boolean> {
  const u = await db.user.findUnique({ where: { id: userId }, select: { platformAdmin: true, active: true } })
  return Boolean(u?.active && u.platformAdmin)
}

export interface CreateStoreInput {
  key: string
  name: string
  /** The first owner: an existing user id. */
  ownerUserId: number
}

export async function createStore(input: CreateStoreInput, actor: string, db: PrismaClient = prisma): Promise<StoreSummary> {
  const key = input.key.trim().toLowerCase()
  const name = input.name.trim()
  const problem = storeKeyProblem(key)
  if (problem) throw new WebsiteError(400, problem, { field: 'key' })
  if (!name || name.length > 80) throw new WebsiteError(400, 'Give the store a name (at most 80 characters).', { field: 'name' })
  const owner = await db.user.findUnique({ where: { id: input.ownerUserId }, select: { id: true, active: true } })
  if (!owner?.active) throw new WebsiteError(400, 'Choose an active person as the owner.', { field: 'ownerUserId' })
  try {
    const row = await db.store.create({
      data: { key, name, status: 'DRAFT', createdBy: actor, members: { create: { userId: owner.id, role: 'OWNER' } } },
    })
    return toSummary(row)
  } catch (error) {
    if ((error as { code?: string }).code === 'P2002') throw new WebsiteError(409, `A store at /${key} already exists.`, { field: 'key' })
    throw error
  }
}

export async function updateStore(key: string, patch: { name?: string; status?: StoreStatus }, db: PrismaClient = prisma): Promise<StoreSummary> {
  const data: { name?: string; status?: StoreStatus } = {}
  if (patch.name !== undefined) {
    const name = patch.name.trim()
    if (!name || name.length > 80) throw new WebsiteError(400, 'Give the store a name (at most 80 characters).', { field: 'name' })
    data.name = name
  }
  if (patch.status !== undefined) {
    if (!(STORE_STATUSES as readonly string[]).includes(patch.status)) throw new WebsiteError(400, 'Unknown status.', { field: 'status' })
    data.status = patch.status
  }
  const existing = await getStore(key, db)
  if (!existing) throw new WebsiteError(404, 'Store not found')
  return toSummary(await db.store.update({ where: { key }, data }))
}

/** Add a person to a store, or change their role there. */
export async function setMember(storeKey: string, userId: number, role: StoreRole, db: PrismaClient = prisma): Promise<void> {
  if (!(STORE_ROLES as readonly string[]).includes(role)) throw new WebsiteError(400, 'Unknown role.', { field: 'role' })
  if (!(await getStore(storeKey, db))) throw new WebsiteError(404, 'Store not found')
  const user = await db.user.findUnique({ where: { id: userId }, select: { active: true } })
  if (!user?.active) throw new WebsiteError(400, 'Choose an active person.', { field: 'userId' })
  await db.storeMember.upsert({ where: { storeKey_userId: { storeKey, userId } }, create: { storeKey, userId, role }, update: { role } })
}

/** Take a person out of a store. The last owner can't be removed, so a store always has someone to run it. */
export async function removeMember(storeKey: string, userId: number, db: PrismaClient = prisma): Promise<void> {
  await db.$transaction(async (tx) => {
    const m = await tx.storeMember.findUnique({ where: { storeKey_userId: { storeKey, userId } } })
    if (!m) throw new WebsiteError(404, 'This person is not in the store.')
    if (m.role === 'OWNER' && (await tx.storeMember.count({ where: { storeKey, role: 'OWNER' } })) <= 1) {
      throw new WebsiteError(409, 'A store needs at least one owner. Add another owner first.')
    }
    await tx.storeMember.delete({ where: { id: m.id } })
  })
}

/**
 * Run fn once per store, each inside that store's scope, one after another. Jobs (marketing runs, analytics rollups,
 * ranking) use this so they never read or write two stores at once. A failing store is reported and the rest run.
 */
export async function forEachStore<T>(
  fn: (store: StoreSummary) => Promise<T>,
  options: { status?: StoreStatus[]; db?: Db } = {},
): Promise<Array<{ store: string; ok: true; result: T } | { store: string; ok: false; error: string }>> {
  const stores = await listStores(options.db ?? prisma, { status: options.status })
  const out: Array<{ store: string; ok: true; result: T } | { store: string; ok: false; error: string }> = []
  for (const store of stores) {
    try {
      out.push({ store: store.key, ok: true, result: await runAsShop(store.key, () => fn(store)) })
    } catch (error) {
      out.push({ store: store.key, ok: false, error: error instanceof Error ? error.message : String(error) })
    }
  }
  return out
}

/**
 * A person made the old way (one shop: scripts/init-system.js, set-user, the first-run setup screen, before stores
 * existed) has no store yet. They join the default store with the role on their user record, exactly as the
 * migration did for everyone who existed then, and an owner made that way may also manage stores.
 */
export async function ensureMemberships(
  user: { id: number; role: string },
  defaultKey: string,
  db: PrismaClient = prisma,
): Promise<Membership[]> {
  const existing = await membershipsOf(user.id, db)
  if (existing.length > 0) return existing
  await db.store.upsert({ where: { key: defaultKey }, create: { key: defaultKey, name: defaultKey === 'vyra' ? 'VYRA' : defaultKey, status: 'LIVE', createdBy: 'sign-in' }, update: {} })
  const role: StoreRole = user.role === 'OWNER' ? 'OWNER' : 'STAFF'
  await db.storeMember.upsert({ where: { storeKey_userId: { storeKey: defaultKey, userId: user.id } }, create: { storeKey: defaultKey, userId: user.id, role }, update: {} })
  if (role === 'OWNER' && (await db.storeMember.count({ where: { storeKey: defaultKey } })) === 1) {
    // The very first person of a fresh install runs the whole site.
    await db.user.update({ where: { id: user.id }, data: { platformAdmin: true } })
  }
  return membershipsOf(user.id, db)
}

/** A new person for a store (the Stores screen): checked like a password change, stored hashed. */
export async function createPerson(
  input: { username: string; fullName: string; password: string },
  hash: (password: string) => Promise<string>,
  db: PrismaClient = prisma,
): Promise<{ id: number; username: string; fullName: string }> {
  const username = input.username.trim().toLowerCase()
  const fullName = input.fullName.trim()
  if (!/^[a-z0-9._-]{3,40}$/.test(username)) throw new WebsiteError(400, 'Use 3 to 40 letters, numbers, dots, dashes or underscores for the username.', { field: 'username' })
  if (!fullName || fullName.length > 80) throw new WebsiteError(400, 'Give the person a name (at most 80 characters).', { field: 'fullName' })
  if (input.password.length < 12) throw new WebsiteError(400, 'The password needs at least 12 characters.', { field: 'password' })
  if (input.password.trim().toLowerCase() === username) throw new WebsiteError(400, 'The password must not be the username.', { field: 'password' })
  try {
    // User.role is the legacy single-shop role; StoreMember.role decides. New people start as STAFF there.
    return await db.user.create({ data: { username, fullName, password: await hash(input.password), role: 'STAFF' }, select: { id: true, username: true, fullName: true } })
  } catch (error) {
    if ((error as { code?: string }).code === 'P2002') throw new WebsiteError(409, 'That username is taken.', { field: 'username' })
    throw error
  }
}

export async function listMembers(storeKey: string, db: Db = prisma) {
  const rows = await db.storeMember.findMany({ where: { storeKey }, include: { user: { select: { id: true, username: true, fullName: true, active: true } } }, orderBy: { id: 'asc' } })
  return rows.map((r) => ({ userId: r.userId, username: r.user.username, fullName: r.user.fullName, active: r.user.active, role: r.role === 'OWNER' ? 'OWNER' : 'STAFF' }))
}

export async function listPeople(db: Db = prisma) {
  return db.user.findMany({ where: { active: true }, select: { id: true, username: true, fullName: true }, orderBy: { fullName: 'asc' } })
}
