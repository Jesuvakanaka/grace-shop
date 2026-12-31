import { priceSpan, type Priced } from "@/lib/websites/variants";
// Pure price helpers for the storefront (the feed caption, the details card,
// the piece's metadata). ZP-514: the product cards and their helpers went
// with the grid pages; the feed is the one view.

/** "$45" for whole dollars, "$45.50" otherwise; null when there is no public price. */
export function formatPriceUsd(priceUsd: number | null): string | null {
  if (priceUsd === null || !Number.isFinite(priceUsd) || priceUsd <= 0) return null;
  return Number.isInteger(priceUsd) ? `$${priceUsd}` : `$${priceUsd.toFixed(2)}`;
}

export const ASK_FOR_PRICE = "Ask for price";

/**
 * ZP-982: the price on a card. When a size or colour costs more or less, the
 * card says where the price begins ("From $24"), like the product page: the cheapest one that can still be chosen.
 */
/** `asked`: the prices of the choices that fit what a customer searched for (search.ts); without it, of everything that can be chosen. */
export function formatCardPriceUsd(p: Priced, asked?: { from: number; to: number }): string | null {
  if (p.priceUsd === null) return null;
  const span = asked ?? priceSpan(p);
  if (!span) return null;
  return span.from === span.to ? formatPriceUsd(span.from) : `From ${formatPriceUsd(span.from)}`;
}
