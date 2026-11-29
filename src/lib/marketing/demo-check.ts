// ZP-1120 (MM-15-AC2): "Production contains no seed/demo results." A read-only report of anything in this shop's
// marketing records that looks like demo or test data. It reads and counts; it never changes, deletes or blocks
// anything, and it lists record numbers only (never names, phones or text). Server only.
import type { Db } from './audit'
import { currentShopKey } from '@/lib/shop-key'
import { serverEnvironment } from './environment'

/** Who made a record, when it was a demo or a test rather than a person. Matched without regard to case. */
const DEMO_WORDS = ['demo', 'seed', 'test', 'sample', 'example']
const byDemoActor = (field: string) => ({ OR: [...DEMO_WORDS.map((w) => ({ [field]: { contains: w, mode: 'insensitive' as const } })), { [field]: { startsWith: 'zp1', mode: 'insensitive' as const } }] })
const namedDemo = (field: string) => ({ OR: DEMO_WORDS.slice(0, 2).map((w) => ({ [field]: { contains: w, mode: 'insensitive' as const } })) })

/** `ids`: up to 20 record numbers, newest first. */
export interface DemoFinding { what: string; count: number; ids: number[] }
export interface DemoReport { server: string; findings: DemoFinding[]; clean: boolean }

const ids = (rows: { id: number }[]) => rows.map((r) => r.id)

export async function demoDataReport(db: Db, env: Record<string, string | undefined> = process.env): Promise<DemoReport> {
  const shopKey = currentShopKey()
  const findings: DemoFinding[] = []
  const add = (what: string, rows: { id: number }[]) => { if (rows.length) findings.push({ what, count: rows.length, ids: ids(rows).sort((a, b) => b - a).slice(0, 20) }) }

  // Results a platform must have reported, on a post or an advert the platform never knew about.
  const providerNumbers = { OR: [{ impressions: { gt: 0 } }, { reach: { gt: 0 } }, { clicks: { gt: 0 } }, { spendCents: { gt: 0 } }] }
  const unpublishedPosts = ids(await db.marketingPost.findMany({ where: { shopKey, externalId: null }, select: { id: true } }))
  const unsentAds = ids(await db.marketingAd.findMany({ where: { shopKey, externalAdId: null }, select: { id: true } }))
  add('platform results on a post that was never published to a platform', await db.marketingMetric.findMany({ where: { shopKey, entity: 'POST', entityId: { in: unpublishedPosts }, ...providerNumbers }, select: { id: true } }))
  add('platform results on an advert that never reached the platform', await db.marketingMetric.findMany({ where: { shopKey, entity: 'AD', entityId: { in: unsentAds }, ...providerNumbers }, select: { id: true } }))

  // Records made by a demo, seed or test account rather than by a person.
  add('content made by a demo or test account', await db.marketingContent.findMany({ where: { shopKey, ...byDemoActor('createdBy') }, select: { id: true } }))
  add('posts made by a demo or test account', await db.marketingPost.findMany({ where: { shopKey, ...byDemoActor('createdBy') }, select: { id: true } }))
  add('adverts made by a demo or test account', await db.marketingAd.findMany({ where: { shopKey, ...byDemoActor('createdBy') }, select: { id: true } }))
  add('campaigns made by a demo or test account', await db.marketingCampaign.findMany({ where: { shopKey, ...byDemoActor('createdBy') }, select: { id: true } }))
  add('contacts added by a demo or test account', await db.marketingContact.findMany({ where: { shopKey, ...byDemoActor('createdBy') }, select: { id: true } }))
  add('messages made by a demo or test account', await db.marketingBroadcast.findMany({ where: { shopKey, ...byDemoActor('createdBy') }, select: { id: true } }))
  add('enquiries recorded by a demo or test account', await db.marketingEnquiry.findMany({ where: { shopKey, ...byDemoActor('createdBy') }, select: { id: true } }))
  add('sale links recorded by a demo or test account', await db.marketingSaleAttribution.findMany({ where: { shopKey, ...byDemoActor('createdBy') }, select: { id: true } }))
  add('activity rows by a demo or test account', await db.marketingAuditLog.findMany({ where: { shopKey, ...byDemoActor('actor') }, select: { id: true } }))

  // Names that say "demo" or "seed".
  add('contacts named as a demo', await db.marketingContact.findMany({ where: { shopKey, ...namedDemo('name') }, select: { id: true } }))
  add('content titled as a demo', await db.marketingContent.findMany({ where: { shopKey, ...namedDemo('title') }, select: { id: true } }))
  add('campaigns named as a demo', await db.marketingCampaign.findMany({ where: { shopKey, ...namedDemo('name') }, select: { id: true } }))

  const server = serverEnvironment(env)
  return { server: server.production ? 'the live shop' : (server.name ?? 'not named'), findings, clean: findings.length === 0 }
}
