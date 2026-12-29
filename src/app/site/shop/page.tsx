import { isTechnology, shopWords } from "@/lib/brand";
import { shownTagline } from "@/lib/storefront/shell-model";
import { currentBrand } from "@/lib/business-context";
import type { Metadata } from "next";
import { ProductsPage } from "@/components/storefront/catalogue/ProductsPage";
import { newestFirst } from "@/lib/storefront/feed-data";
import { FeedRoute } from "@/components/storefront/feed/FeedRoute";
import { SITE_ROUTES } from "@/lib/storefront/paths";
import { routeMetadata } from "@/lib/storefront/route-metadata";

// ZP-514: /shop folds into the feed (New in); the address keeps working.
export function generateMetadata(): Promise<Metadata> {
  return routeMetadata(SITE_ROUTES.shop, { title: "Shop", description: `Every ${currentBrand().name} ${shopWords(currentBrand(), "piece, one look at a time.")} ${shownTagline(currentBrand())}` });
}

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function ShopPage({ searchParams }: Props) {
  if (isTechnology(currentBrand())) return <ProductsPage path={SITE_ROUTES.shop} title={shopWords(currentBrand(), "All pieces")} products={await newestFirst()} params={await searchParams} />;
  return <FeedRoute route={{ route: "shop" }} />;
}
