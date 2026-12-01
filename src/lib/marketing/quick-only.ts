// Show only Quick post: which Marketing screens stay when the owner turns it on. Pure and client safe.
// Quick post needs a few other screens to work end to end, so they stay reachable:
//   Approvals: every post Quick post makes waits there for approval.
//   Ads: an advert from Quick post is approved and started there.
//   Settings: the ad spend cap, and this switch itself (so the rest can be turned back on).
//   Channels: where keys are entered (linked from Quick post → Connections).
//   One content item (/marketing/content/<id>): the Edit button on an approval opens it.
// Everything else is hidden from the tabs, and opening it sends the owner to Quick post. Nothing is deleted, and
// nothing that runs in the background is stopped by this switch.

/** The tabs shown while only Quick post is on, in this order. */
export const QUICK_ONLY_TABS = ['/marketing/quick', '/marketing/approvals', '/marketing/ads', '/marketing/channels', '/marketing/settings'] as const

const under = (pathname: string, base: string) => pathname === base || pathname.startsWith(`${base}/`)

/** May this Marketing screen be shown while only Quick post is on? */
export function quickOnlyAllows(pathname: string): boolean {
  const p = pathname.replace(/\/+$/, '') || '/'
  if (QUICK_ONLY_TABS.some((base) => under(p, base))) return true
  // One content item (the approval's Edit button), but not the content list or "new content".
  return /^\/marketing\/content\/\d+$/.test(p)
}
