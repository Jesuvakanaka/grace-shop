// ZP-1159: the feed's small browser helpers, out of FlipFeed. Client only.
import { customHistoryState } from "@/lib/storefront/feed-sheet";

export const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** After a deploy the old page's action id is unknown to the server: only a reload helps. */
export function isStaleDeployment(error: unknown): boolean {
  return error instanceof Error && /server action/i.test(error.message);
}

/** localStorage, or null where reading it throws (blocked storage, some private modes). */
export function localStore(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/**
 * replaceState, never throwing (Safari rate-limits history calls). Our part
 * of the entry's state is kept (ZP-510: the details sheet's marker), without
 * the Next.js keys, so Next still syncs its router (customHistoryState).
 */
export function replaceUrl(url: string) {
  try {
    if (url !== `${window.location.pathname}${window.location.search}${window.location.hash}`) {
      window.history.replaceState(customHistoryState(window.history.state), "", url);
    }
  } catch {
    // Rate-limited or blocked: the URL is a convenience; the feed works without it.
  }
}
