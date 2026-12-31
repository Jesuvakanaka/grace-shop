// ZP-1673: a grid of products with filters: the search page, and in the Technology design all products and each category.
import { currentBrand } from "@/lib/business-context";
import { cardOf } from "@/lib/storefront/technology";
import type { PublicProduct } from "@/lib/storefront";
import { sitePath } from "@/lib/storefront/paths";
import { parseSearch, search, shownCount } from "@/lib/storefront/search";
import { getShellData } from "@/lib/storefront/shell";
import { SearchShop } from "../search/SearchShop";

type Props = {
  /** This page's own clean path; the filters are kept in its address. */
  path: string;
  /** What there is to choose from, newest first. */
  products: PublicProduct[];
  params: Record<string, string | string[] | undefined>;
  /** Without one it is the search page. */
  title?: string;
  intro?: string | null;
};

export async function ProductsPage({ path, products: all, params, title, intro }: Props) {
  const shell = await getShellData();
  const query = parseSearch(params);
  const shown = shownCount(params);
  const { products, asked, ...options } = search(all, query);
  // ZP-982: found by a size, colour or price, a card says what that costs.
  const cards = products.slice(0, shown).map((p) => cardOf(p, shell.base, currentBrand(), asked.get(p.slug)));
  return <SearchShop key={path} path={sitePath(shell.base, path)} initial={query} shown={shown} total={products.length} nothingToSell={all.length === 0} cards={cards} whatsappHref={shell.whatsappHref ?? null} title={title} intro={intro} {...options} />;
}
