import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ProductsPage } from "@/components/storefront/catalogue/ProductsPage";
import { hasSearch } from "@/lib/brand";
import { currentBrand } from "@/lib/business-context";
import { newestFirst } from "@/lib/storefront/feed-data";
import { SITE_ROUTES } from "@/lib/storefront/paths";
import { routeMetadata } from "@/lib/storefront/route-metadata";

// ZP-1673: search and filters. It answers from the cached catalogue of the website being served, so it can never show
// another shop's products. VYRA, and a fashion shop that shows one piece at a time, have no such page.
type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata(): Promise<Metadata> {
  if (!hasSearch(currentBrand())) return {};
  return routeMetadata(SITE_ROUTES.search, { title: "Search", description: `Search every product at ${currentBrand().name}.` });
}

export default async function SearchPage({ searchParams }: Props) {
  if (!hasSearch(currentBrand())) notFound();
  return <ProductsPage path={SITE_ROUTES.search} products={await newestFirst()} params={await searchParams} />;
}
