import { Prisma, PrismaClient } from '@prisma/client'
import { resolveShopKey } from './shop-key'

// Multi-store (ZP-1120 MM-15-AC1 for marketing, now every business table): every scoped record carries the store it
// belongs to (shopKey). The client scopes every read, change and delete of those records to the current store
// (src/lib/shop-key.ts) and stamps new ones with it, nested creates included, so a record of another store is simply
// not found, whatever code path asks for it (UI, API or job). Raw SQL is not scoped: every raw query on a scoped table
// must filter on "shopKey" itself (tests/multi-store-isolation-db.test.ts lists the ones that do).
export const SHOP_SCOPED_MODELS: ReadonlySet<string> = new Set(
  Prisma.dmmf.datamodel.models.filter((m) => m.fields.some((f) => f.name === 'shopKey')).map((m) => m.name),
)

const WHERE_OPS = new Set(['findUnique', 'findUniqueOrThrow', 'findFirst', 'findFirstOrThrow', 'findMany', 'count', 'aggregate', 'groupBy', 'update', 'updateMany', 'updateManyAndReturn', 'delete', 'deleteMany', 'upsert'])
const CREATE_OPS = new Set(['create', 'createMany', 'createManyAndReturn'])

/** For each model, its relation fields that point at a scoped model (nested writes there must be stamped too). */
const SCOPED_RELATIONS: ReadonlyMap<string, ReadonlyMap<string, string>> = new Map(
  Prisma.dmmf.datamodel.models.map((m) => [
    m.name,
    new Map(m.fields.filter((f) => f.kind === 'object' && SHOP_SCOPED_MODELS.has(f.type)).map((f) => [f.name, f.type])),
  ]),
)

const each = (v: unknown, fn: (x: unknown) => unknown): unknown => (Array.isArray(v) ? v.map(fn) : fn(v))

/** Stamp the nested creates inside a create or update payload of `model`. */
function stampNested(model: string, data: Record<string, unknown>, shop: string): Record<string, unknown> {
  const rel = SCOPED_RELATIONS.get(model)
  if (!rel || rel.size === 0) return data
  let out: Record<string, unknown> | null = null
  for (const [field, target] of rel) {
    const ops = data[field]
    if (!ops || typeof ops !== 'object') continue
    const o: Record<string, unknown> = { ...(ops as Record<string, unknown>) }
    if (o.create !== undefined) o.create = stamp(target, o.create, shop)
    if (o.createMany && typeof o.createMany === 'object') {
      const cm = o.createMany as Record<string, unknown>
      o.createMany = { ...cm, data: stamp(target, cm.data, shop) }
    }
    if (o.connectOrCreate !== undefined) {
      o.connectOrCreate = each(o.connectOrCreate, (x) => ({ ...(x as object), create: stamp(target, (x as Record<string, unknown>).create, shop) }))
    }
    if (o.upsert !== undefined) {
      o.upsert = each(o.upsert, (x) => {
        const u = x as Record<string, unknown>
        return { ...u, create: stamp(target, u.create, shop), update: stampUpdate(target, u.update, shop) }
      })
    }
    if (o.update !== undefined) {
      o.update = each(o.update, (x) => {
        const u = x as Record<string, unknown>
        return u && typeof u === 'object' && 'data' in u ? { ...u, data: stampUpdate(target, u.data, shop) } : stampUpdate(target, u, shop)
      })
    }
    ;(out ??= { ...data })[field] = o
  }
  return out ?? data
}

function stampUpdate(model: string, data: unknown, shop: string): unknown {
  if (!data || typeof data !== 'object') return data
  const d = data as Record<string, unknown>
  if ('shopKey' in d && d.shopKey !== shop) throw new Error('A record cannot be moved to another shop.')
  return stampNested(model, d, shop)
}

function stamp(model: string, data: unknown, shop: string): unknown {
  if (Array.isArray(data)) return data.map((d) => stamp(model, d, shop))
  if (!data || typeof data !== 'object') return data
  const d = data as Record<string, unknown>
  if (d.shopKey !== undefined && d.shopKey !== shop) throw new Error('A record can only be created for this shop.')
  return stampNested(model, { ...d, shopKey: shop }, shop)
}

/** The query arguments with this shop's scope added. Exported for tests. */
export function scopeArgs(model: string, operation: string, args: Record<string, unknown> | undefined, shop: string): Record<string, unknown> | undefined {
  if (!SHOP_SCOPED_MODELS.has(model)) {
    // An unscoped model (User, Store, StoreMember) can still create scoped records through a relation.
    if (!args || !SCOPED_RELATIONS.get(model)?.size) return args
    const a: Record<string, unknown> = { ...args }
    if (CREATE_OPS.has(operation) || operation === 'update' || operation === 'updateMany') a.data = each(a.data, (x) => stampUpdate(model, x, shop))
    if (operation === 'upsert') { a.create = stampUpdate(model, a.create, shop); a.update = stampUpdate(model, a.update, shop) }
    return a
  }
  const a: Record<string, unknown> = { ...(args ?? {}) }
  if (WHERE_OPS.has(operation)) a.where = { ...((a.where as Record<string, unknown> | undefined) ?? {}), shopKey: shop }
  if (CREATE_OPS.has(operation)) a.data = stamp(model, a.data, shop)
  if (operation === 'upsert') a.create = stamp(model, a.create, shop)
  if (operation === 'update' || operation === 'updateMany' || operation === 'updateManyAndReturn' || operation === 'upsert') {
    a.data = each(a.data, (x) => stampUpdate(model, x, shop))
    if (operation === 'upsert') a.update = stampUpdate(model, a.update, shop)
  }
  return a
}

function makeClient(): PrismaClient {
  return new PrismaClient().$extends({
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }) {
          // Only work that touches a store's records needs a store (a sign-in reads User and Store without one).
          if (!SHOP_SCOPED_MODELS.has(model) && !SCOPED_RELATIONS.get(model)?.size) return query(args)
          return query(scopeArgs(model, operation, args as Record<string, unknown> | undefined, await resolveShopKey()) as typeof args)
        },
      },
    },
  }) as unknown as PrismaClient
}

const globalForPrisma = globalThis as unknown as { prisma: PrismaClient }

export const prisma = globalForPrisma.prisma || makeClient()

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = prisma

export default prisma
