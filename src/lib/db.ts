import { Prisma, PrismaClient } from '@prisma/client'
import { currentBusiness, multiBusiness } from './business-context'
import { currentShopKey } from './shop-key'

// ZP-1120 (MM-15-AC1): every marketing record carries the shop it belongs to (shopKey). The client scopes every read,
// change and delete of those records to this deployment's shop, and stamps new ones with it, so a record of another
// shop is simply not found, whatever code path asks for it (UI, API or job). Raw SQL is not scoped: keep it out of
// marketing code. Nested creates through a relation get the column default ("vyra"); a second shop (MM-18) needs its own
// isolation tests before it can launch.
export const SHOP_SCOPED_MODELS: ReadonlySet<string> = new Set(
  Prisma.dmmf.datamodel.models.filter((m) => m.fields.some((f) => f.name === 'shopKey')).map((m) => m.name),
)

const WHERE_OPS = new Set(['findUnique', 'findUniqueOrThrow', 'findFirst', 'findFirstOrThrow', 'findMany', 'count', 'aggregate', 'groupBy', 'update', 'updateMany', 'updateManyAndReturn', 'delete', 'deleteMany', 'upsert'])
const CREATE_OPS = new Set(['create', 'createMany', 'createManyAndReturn'])

function stamp(data: unknown, shop: string): unknown {
  if (Array.isArray(data)) return data.map((d) => stamp(d, shop))
  if (!data || typeof data !== 'object') return data
  const d = data as Record<string, unknown>
  if (d.shopKey !== undefined && d.shopKey !== shop) throw new Error('A record can only be created for this shop.')
  return { ...d, shopKey: shop }
}

/** The query arguments with this shop's scope added. Exported for tests. */
export function scopeArgs(model: string, operation: string, args: Record<string, unknown> | undefined, shop: string): Record<string, unknown> | undefined {
  if (!SHOP_SCOPED_MODELS.has(model)) return args
  const a: Record<string, unknown> = { ...(args ?? {}) }
  if (WHERE_OPS.has(operation)) a.where = { ...((a.where as Record<string, unknown> | undefined) ?? {}), shopKey: shop }
  if (CREATE_OPS.has(operation)) a.data = stamp(a.data, shop)
  if (operation === 'upsert') a.create = stamp(a.create, shop)
  if ((operation === 'update' || operation === 'updateMany' || operation === 'upsert') && a.data && typeof a.data === 'object' && 'shopKey' in (a.data as object) && (a.data as Record<string, unknown>).shopKey !== shop) {
    throw new Error('A record cannot be moved to another shop.')
  }
  return a
}

function makeClient(url?: string): PrismaClient {
  return new PrismaClient(url ? { datasources: { db: { url } } } : undefined).$extends({
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }) {
          return query(scopeArgs(model, operation, args as Record<string, unknown> | undefined, currentShopKey()) as typeof args)
        },
      },
    },
  }) as unknown as PrismaClient
}

const globalForPrisma = globalThis as unknown as { prisma: PrismaClient; businessClients?: Map<string, { url: string; client: PrismaClient }> }

/**
 * ZP-975: several businesses on one server. Every use goes to the database of the business being served, one client per
 * business. With no business it throws; it never uses DATABASE_URL.
 */
function businessClient(): PrismaClient {
  const clients = (globalForPrisma.businessClients ??= new Map())
  const current = (): PrismaClient => {
    const b = currentBusiness()!
    let entry = clients.get(b.id)
    if (!entry || entry.url !== b.databaseUrl) {
      void entry?.client.$disconnect()
      entry = { url: b.databaseUrl, client: makeClient(b.databaseUrl) }
      clients.set(b.id, entry)
    }
    return entry.client
  }
  return new Proxy({} as PrismaClient, {
    get(_, name) {
      if (name === 'then' || typeof name === 'symbol') return undefined // awaited or printed, not a query
      const client = current()
      const value = Reflect.get(client, name)
      return typeof value === 'function' ? value.bind(client) : value
    },
  })
}

export const prisma = multiBusiness() ? businessClient() : globalForPrisma.prisma || makeClient()

if (process.env.NODE_ENV !== 'production' && !multiBusiness()) globalForPrisma.prisma = prisma

export default prisma
