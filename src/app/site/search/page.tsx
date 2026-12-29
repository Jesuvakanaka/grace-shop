import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { feedBadge } from "@/lib/storefront/feed";
import { SearchShop, type SearchCard } from "@/components/storefront/search/SearchShop";
import { ASK_FOR_PRICE, formatPriceUsd } from "@/components/storefront/product";
import { currentBrand } from "@/lib/business-context";
import { CONDITIONS } from "@/lib/storefront-model/specs";
import { newestFirst } from "@/lib/storefront/feed-data";
import { SITE_ROUTES, sitePath } from "@/lib/storefront/paths";
import { routeMetadata } from "@/lib/storefront/route-metadata";
import { parseSearch, search, shownCount } from "@/lib/storefront/search";
import { getShellData } from "@/lib/storefront/shell";

// ZP-1673: search and filters on a website that does not sell fashion. It answers from the cached catalogue of the
// website being served, so it can never show another shop's products. A fashion shop (and VYRA) has no such page.
type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

const enabled = () => currentBrand().sells === "other";

export async function generateMetadata(): Promise<Metadata> {
  if (!enabled()) return {};
  return routeMetadata(SITE_ROUTES.search, { title: "Search", description: `Search every product at ${currentBrand().name}.` });
}

export default async function SearchPage({ searchParams }: Props) {
  if (!enabled()) notFound();
  const [params, shell, all] = await Promise.all([searchParams, getShellData(), newestFirst()]);
  const query = parseSearch(params);
  const shown = shownCount(params);
  const { products, ...options } = search(all, query);
  // Only what a card shows goes to the phone.
  const cards = products.slice(0, shown).map((p): SearchCard => {
    const image = p.images[0];
    return {
      slug: p.slug,
      name: p.name,
      href: sitePath(shell.base, SITE_ROUTES.product(p.slug)),
      price: formatPriceUsd(p.priceUsd) ?? ASK_FOR_PRICE,
      badge: feedBadge(p, currentBrand())?.label ?? null,
      facts: [p.specs?.condition && CONDITIONS[p.specs.condition], p.specs?.warranty && `Warranty: ${p.specs.warranty}`].filter((x): x is string => !!x).join(" · "),
      image: image ? { src: image.url, srcSet: image.srcSet, alt: "" } : null,
    };
  });
  return <SearchShop path={sitePath(shell.base, SITE_ROUTES.search)} initial={query} shown={shown} total={products.length} nothingToSell={all.length === 0} cards={cards} whatsappHref={shell.whatsappHref ?? null} {...options} />;
}
