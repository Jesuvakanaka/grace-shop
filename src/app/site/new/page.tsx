import { isTechnology, shopWords } from "@/lib/brand";
import { currentBrand } from "@/lib/business-context";
import type { Metadata } from "next";
import { ProductsPage } from "@/components/storefront/catalogue/ProductsPage";
import { newestFirst } from "@/lib/storefront/feed-data";
import { FeedRoute } from "@/components/storefront/feed/FeedRoute";
import { SITE_ROUTES } from "@/lib/storefront/paths";
import { routeMetadata } from "@/lib/storefront/route-metadata";

// ZP-514: /new folds into the feed on New in; the address keeps working.
export function generateMetadata(): Promise<Metadata> {
  return routeMetadata(SITE_ROUTES.newArrivals, { title: "New in", description: `The newest ${currentBrand().name} ${shopWords(currentBrand(), "pieces, one look at a time.")}` });
}

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function NewPage({ searchParams }: Props) {
  if (isTechnology(currentBrand())) return <ProductsPage path={SITE_ROUTES.newArrivals} title={"New in"} products={(await newestFirst()).filter((p) => p.isNew)} params={await searchParams} />;
  return <FeedRoute route={{ route: "new" }} />;
}
