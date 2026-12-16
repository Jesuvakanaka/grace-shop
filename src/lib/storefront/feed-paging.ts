// ZP-1159: the feed's paging and keyboard rules, pure (no React, no browser), out of FlipFeed so they are tested on
// their own (tests/storefront-feed-paging.test.ts).
import type { FeedItem } from './feed'

/** How a loaded page joins the feed: it replaces the looks (a new tab) or is appended (more of the same tab). */
export type FeedPageMode = 'replace' | 'append'

/** The looks after a page arrives. Appending skips looks already shown, so a look is never in the feed twice. */
export function mergeFeedItems(prev: FeedItem[], next: FeedItem[], mode: FeedPageMode): FeedItem[] {
  if (mode === 'replace') return next
  const seen = new Set(prev.map((p) => p.slug))
  return [...prev, ...next.filter((p) => !seen.has(p.slug))]
}

/**
 * The slide a key moves the feed to, or null when the key is not the feed's (the browser keeps it).
 * `onFeed`: the key was pressed on the feed itself, not on a button inside it (Space presses a button).
 */
export function feedKeyTarget(key: string, opts: { shiftKey: boolean; onFeed: boolean; active: number; slideCount: number }): number | null {
  const last = opts.slideCount - 1
  const step = (dir: 1 | -1) => Math.min(last, Math.max(0, opts.active + dir))
  switch (key) {
    case 'ArrowDown':
    case 'PageDown':
      return step(1)
    case 'ArrowUp':
    case 'PageUp':
      return step(-1)
    case ' ':
      return opts.onFeed ? step(opts.shiftKey ? -1 : 1) : null
    case 'Home':
      return 0
    case 'End':
      return last
    default:
      return null
  }
}
