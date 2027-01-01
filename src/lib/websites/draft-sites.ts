// ZP-1331/ZP-981: what the product form kept of somebody's typing comes back after a reload. The ticks of the websites are
// part of it, and a tick is a yes: saved by the owner, it puts the product on show there. So a tick comes back only for a
// website that still has exactly what it had when the tick was made. Pure; used by ProductForm and tested without a browser.

export interface KeptSites { websiteIds: readonly string[]; offersWas?: Record<string, string> }
export interface SitesNow { websiteIds: readonly string[]; offersWas: Record<string, string> }

/**
 * `moved`: the websites that have something else for this product now than when the draft was kept (or all of them, when
 * the draft does not say what it saw). Their ticks are taken from how it is now; the others keep the draft's ticks.
 */
export function sitesOnRestore(draft: KeptSites, now: SitesNow): { websiteIds: string[]; moved: string[] } {
  const all = Object.keys(now.offersWas)
  const moved = all.filter((id) => draft.offersWas?.[id] !== now.offersWas[id])
  const ticked = (id: string) => (moved.includes(id) ? now.websiteIds.includes(id) : draft.websiteIds.includes(id))
  // A website that is not in `offersWas` (it shows the whole catalogue) has no offer of its own to move.
  const ids = [...new Set([...draft.websiteIds, ...now.websiteIds])].filter((id) => (all.includes(id) ? ticked(id) : draft.websiteIds.includes(id)))
  return { websiteIds: ids, moved }
}

/**
 * What a draft writes down as "seen" when it is kept again. While websites moved and the owner has not said they looked,
 * it stays what the draft saw BEFORE (also when that is nothing), so that the next reload asks again. Only the owner's
 * explicit "I have looked" makes today's state the seen one. (Review of 1 Jan 2027: a second reload dropped the question.)
 */
export function seenToKeep(draftWas: Record<string, string> | undefined, nowWas: Record<string, string> | undefined, moved: boolean, looked: boolean): Record<string, string> | undefined {
  return moved && !looked ? draftWas : nowWas
}
