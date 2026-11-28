// ZP-1120 (MM-15-AC5): the names of the records audit rows point at, so the activity screen never shows a bare number.
// One query per kind of record, whatever the number of rows. Server only.
import type { Db } from './audit'
import type { ActivityNames } from './activity-words'
import { getChannel } from './channels'

interface Row { entity: string; entityId: number | null; detail: unknown }

const ids = (rows: Row[], entity: string) => [...new Set(rows.filter((r) => r.entity === entity && r.entityId).map((r) => r.entityId as number))]

function refIds(rows: Row[], keys: string[]): number[] {
  const out = new Set<number>()
  const take = (v: unknown) => { if (typeof v === 'number') out.add(v); else if (Array.isArray(v)) for (const x of v) if (typeof x === 'number') out.add(x) }
  for (const r of rows) {
    const d = r.detail && typeof r.detail === 'object' ? (r.detail as Record<string, unknown>) : {}
    const ch = d.changes && typeof d.changes === 'object' ? (d.changes as Record<string, { from?: unknown; to?: unknown }>) : {}
    for (const k of keys) { take(d[k]); take(ch[k]?.from); take(ch[k]?.to) }
  }
  return [...out]
}

export async function activityNames(db: Db, rows: Row[]): Promise<ActivityNames> {
  const contentIds = [...new Set([...ids(rows, 'content'), ...refIds(rows, ['contentId'])])]
  const [posts, contents, campaigns, broadcasts, ads, products, channels, audiences, partners] = await Promise.all([
    db.marketingPost.findMany({ where: { id: { in: ids(rows, 'post') } }, select: { id: true, channelKind: true, content: { select: { title: true } } } }),
    db.marketingContent.findMany({ where: { id: { in: contentIds } }, select: { id: true, title: true } }),
    db.marketingCampaign.findMany({ where: { id: { in: [...new Set([...ids(rows, 'campaign'), ...refIds(rows, ['campaignId'])])] } }, select: { id: true, name: true } }),
    db.marketingBroadcast.findMany({ where: { id: { in: ids(rows, 'broadcast') } }, select: { id: true, name: true } }),
    db.marketingAd.findMany({ where: { id: { in: ids(rows, 'ad') } }, select: { id: true, headline: true } }),
    db.product.findMany({ where: { id: { in: [...new Set([...ids(rows, 'product'), ...refIds(rows, ['productId', 'productIds'])])] } }, select: { id: true, productName: true } }),
    db.marketingChannel.findMany({ where: { id: { in: ids(rows, 'channel') } }, select: { id: true, kind: true } }),
    db.marketingAudience.findMany({ where: { id: { in: [...new Set([...ids(rows, 'audience'), ...refIds(rows, ['audienceId'])])] } }, select: { id: true, name: true } }),
    db.marketingPartner.findMany({ where: { id: { in: ids(rows, 'partner') } }, select: { id: true, name: true } }),
  ])
  const by = <T extends { id: number }>(list: T[], f: (x: T) => string) => Object.fromEntries(list.map((x) => [x.id, f(x)]))
  return {
    post: by(posts, (p) => `“${p.content.title}” on ${getChannel(p.channelKind)?.label ?? 'a channel'}`),
    content: by(contents, (c) => c.title),
    campaign: by(campaigns, (c) => c.name),
    broadcast: by(broadcasts, (b) => b.name),
    ad: by(ads, (a) => a.headline),
    product: by(products, (p) => p.productName),
    channel: by(channels, (c) => getChannel(c.kind)?.label ?? 'channel'),
    audience: by(audiences, (a) => a.name),
    partner: by(partners, (p) => p.name),
  }
}
