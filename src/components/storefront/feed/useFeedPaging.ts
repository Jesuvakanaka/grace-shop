"use client";
// ZP-1159: the feed's looks and paging, out of FlipFeed: which tab is shown, its looks so far, the next page, loading
// another tab or more of this one through the server action, and starting afresh when the server sends new props
// (a soft navigation back to the page). Only the newest load may change the feed; an older one reports "stale".
import { useCallback, useRef, useState, type RefObject } from "react";
import { track } from "@/lib/analytics/client";
import { loadFeedAction, type FeedActionResult } from "@/lib/storefront/feed-actions";
import { feedLocation, type FeedItem } from "@/lib/storefront/feed";
import { mergeFeedItems, type FeedPageMode } from "@/lib/storefront/feed-paging";
import { isStaleDeployment, replaceUrl } from "./feed-browser";

/** A load's outcome: the result, "stale" (a newer request won) or "failed". */
export type LoadOutcome = FeedActionResult | "stale" | "failed";

/**
 * refs: owned by the feed, which reads them too. `tabRef` mirrors the tab at once (the URL-sync effect compares
 * against it); `pendingRef` is a slide to jump to once the items it needs have rendered (null slug: the first look).
 */
export function useFeedPaging(
  initial: { tab: string; items: FeedItem[]; nextOffset: number | null; total: number },
  refs: { tabRef: RefObject<string>; pendingRef: RefObject<{ slug: string | null } | null> },
) {
  const { tabRef, pendingRef } = refs;
  const [tab, setTab] = useState(initial.tab);
  const [items, setItems] = useState(initial.items);
  const [nextOffset, setNextOffset] = useState(initial.nextOffset);
  const [total, setTotal] = useState(initial.total);
  const [loadFailed, setLoadFailed] = useState(false);
  const request = useRef(0);
  const busy = useRef(false);

  // A soft navigation back to this page (new server props) starts afresh. `source` changes exactly then.
  const [source, setSource] = useState(initial.items);
  if (source !== initial.items) {
    setSource(initial.items);
    setTab(initial.tab);
    setItems(initial.items);
    setNextOffset(initial.nextOffset);
    setTotal(initial.total);
    setLoadFailed(false);
  }

  const apply = useCallback((result: FeedActionResult, mode: FeedPageMode) => {
    tabRef.current = result.tab;
    setTab(result.tab);
    setTotal(result.total);
    setNextOffset(result.nextOffset);
    setLoadFailed(false);
    setItems((prev) => mergeFeedItems(prev, result.items, mode));
  }, [tabRef]);

  /**
   * Fetch a page (server action). `scrollTo`: after it renders, jump to that
   * slug (null, or a slug not in the result: the first slide of the result).
   */
  const load = useCallback(
    async (args: { tab: string; offset: number; through?: string | null }, mode: FeedPageMode, scrollTo?: string | null): Promise<LoadOutcome> => {
      const id = ++request.current;
      busy.current = true;
      try {
        const result = await loadFeedAction(args);
        if (id !== request.current) return "stale";
        if (scrollTo !== undefined) pendingRef.current = { slug: scrollTo };
        apply(result, mode);
        return result;
      } catch (error) {
        if (id !== request.current) return "stale";
        if (isStaleDeployment(error)) window.location.reload();
        return "failed";
      } finally {
        if (id === request.current) busy.current = false;
      }
    },
    [apply, pendingRef],
  );

  /** Show another tab. On failure, fall back to a full page load of that tab. The result when the looks arrived, else null. */
  const switchTab = useCallback(
    async (id: string, slug: string | null): Promise<FeedActionResult | null> => {
      const outcome = await load({ tab: id, offset: 0, through: slug }, "replace", slug);
      if (outcome === "stale") return null;
      const url = feedLocation(window.location.pathname, window.location.search, id, slug);
      if (outcome === "failed") {
        track("action_failed", { action: "collection_switch" });
        window.location.assign(url);
        return null;
      }
      replaceUrl(feedLocation(window.location.pathname, window.location.search, outcome.tab, slug));
      return outcome;
    },
    [load],
  );

  const loadMore = useCallback(async () => {
    if (nextOffset === null || busy.current) return;
    const outcome = await load({ tab, offset: nextOffset }, "append");
    if (outcome === "failed") {
      setLoadFailed(true);
      track("action_failed", { action: "feed_load" });
    } else if (outcome !== "stale") {
      track("feed_load_more", { collection: tab, loaded: Math.min(10_000, nextOffset + outcome.items.length) });
    }
  }, [load, nextOffset, tab]);

  return { tab, items, nextOffset, total, loadFailed, setLoadFailed, source, load, switchTab, loadMore };
}
