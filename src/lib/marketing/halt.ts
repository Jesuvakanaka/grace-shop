// ZP-1120 (MM-15-AC6): the owner can halt everything at once and see what still has to stop on a platform. Server only.
// Halting turns the live switch off (every send, post and ad start checks it before acting, including a message run
// already under way, which stops before its next message), then asks each platform to pause the ads that are running.
// Anything the app cannot stop by itself is listed as a pending stop, in plain words, with where to stop it.
import { writeAudit, type Db } from './audit'
import { transitionAdAction, type AdDeps } from './ads'
import { getChannel } from './channels'
import type { Actor } from './state'
import { currentShopKey } from '@/lib/shop-key'

export interface PendingStop {
  kind: 'ad' | 'message' | 'post'
  id: number
  name: string
  /** What is still happening, in owner words. */
  state: string
  /** What to do about it, in owner words. */
  todo: string
  href: string
}
export interface HaltStatus { halted: boolean; pending: PendingStop[] }
export interface HaltResult extends HaltStatus { paused: number[]; pauseFailed: { id: number; error: string }[] }

const platformOf = (kind: string) => (kind === 'GOOGLE_ADS' ? 'Google Ads' : 'Meta Ads Manager')

/** What is still going on, or may still be, on a platform. Shown whether or not the owner has halted. */
export async function pendingStops(db: Db): Promise<HaltStatus> {
  const settings = await db.marketingSettings.findUnique({ where: { shopKey: currentShopKey() }, select: { liveEnabled: true } })
  const [ads, messages, posts] = await Promise.all([
    db.marketingAd.findMany({ where: { status: { in: ['ACTIVE', 'CREATING'] } }, select: { id: true, headline: true, status: true, channelKind: true }, orderBy: { id: 'asc' } }),
    db.marketingBroadcast.findMany({ where: { status: 'SENDING' }, select: { id: true, name: true }, orderBy: { id: 'asc' } }),
    db.marketingPost.findMany({ where: { status: { in: ['PUBLISHING', 'UNCERTAIN'] } }, select: { id: true, status: true, channelKind: true, contentId: true, content: { select: { title: true } } }, orderBy: { id: 'asc' } }),
  ])
  const pending: PendingStop[] = [
    ...ads.map((a) => a.status === 'ACTIVE'
      ? { kind: 'ad' as const, id: a.id, name: a.headline, state: 'Still running and spending money.', todo: `Press Pause on the ad, or pause it in ${platformOf(a.channelKind)}.`, href: `/marketing/ads?ad=${a.id}` }
      : { kind: 'ad' as const, id: a.id, name: a.headline, state: 'Being made on the platform right now. It is made paused, so it spends nothing.', todo: `Check in ${platformOf(a.channelKind)} that it stays paused.`, href: `/marketing/ads?ad=${a.id}` }),
    ...messages.map((m) => ({ kind: 'message' as const, id: m.id, name: m.name, state: 'Being sent.', todo: settings?.liveEnabled ? 'Press Stop on the message.' : 'Sending stops before the next message. Nothing else to do.', href: `/marketing/messages/${m.id}` })),
    ...posts.map((p) => {
      const where = getChannel(p.channelKind)?.label ?? 'the platform'
      const name = `${p.content.title} on ${where}`
      return p.status === 'PUBLISHING'
        ? { kind: 'post' as const, id: p.id, name, state: 'Being posted right now. It may still go out.', todo: `Check ${where} in a few minutes and remove it there if needed.`, href: `/marketing/content/${p.contentId}` }
        : { kind: 'post' as const, id: p.id, name, state: 'Not sure whether it went out.', todo: `Check ${where}, then say whether it went out.`, href: `/marketing/content/${p.contentId}` }
    }),
  ]
  return { halted: !settings?.liveEnabled, pending }
}

/** Stop everything: the live switch goes off first, then each running ad is paused on its platform. */
export async function haltAll(db: Db, actor: Actor, reason: string | null, deps: AdDeps): Promise<HaltResult> {
  const before = await db.marketingSettings.findUnique({ where: { shopKey: currentShopKey() }, select: { liveEnabled: true } })
  await db.marketingSettings.upsert({ where: { shopKey: currentShopKey() }, update: { liveEnabled: false, updatedBy: actor.username }, create: { liveEnabled: false, updatedBy: actor.username } })
  const running = await db.marketingAd.findMany({ where: { status: 'ACTIVE' }, select: { id: true }, orderBy: { id: 'asc' } })
  const paused: number[] = []
  const pauseFailed: { id: number; error: string }[] = []
  for (const a of running) {
    try {
      await transitionAdAction(db, a.id, 'pause', actor, deps)
      paused.push(a.id)
    } catch (e) {
      pauseFailed.push({ id: a.id, error: (e instanceof Error ? e.message : 'The pause did not go through.').slice(0, 300) })
    }
  }
  const status = await pendingStops(db)
  await writeAudit(db, {
    actor: actor.username, action: 'marketing.halt', entity: 'settings', entityId: 1,
    detail: { adsPaused: paused.length, adsNotPaused: pauseFailed.length, stillPending: status.pending.length },
    changes: { liveEnabled: { from: before?.liveEnabled ?? false, to: false } },
    reason: reason ?? 'The owner stopped all marketing.',
  })
  return { ...status, paused, pauseFailed }
}
