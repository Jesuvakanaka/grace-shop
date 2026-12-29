"use client";

// ZP-1673: the search box of the Technology design. A plain form, so it also works before the page's script has loaded.
import { useRouter } from "next/navigation";
import { useBrand } from "@/components/BrandProvider";
import { EMPTY_SEARCH, SEARCH_TEXT_MAX, searchString } from "@/lib/storefront/search";
import { cn } from "../cn";
import { SearchIcon } from "../icons";

export function SearchBox({ href, className }: { href: string; className?: string }) {
  const router = useRouter();
  const brand = useBrand();
  return (
    <form
      role="search"
      action={href}
      className={cn("relative", className)}
      onSubmit={(e) => {
        e.preventDefault();
        const box = e.currentTarget.elements.namedItem("q") as HTMLInputElement;
        box.blur();
        router.push(href + searchString({ ...EMPTY_SEARCH, q: box.value }));
      }}
    >
      <input
        type="search"
        name="q"
        aria-label="Search products"
        placeholder={brand.sells === "other" ? "Name, brand or model" : "What are you looking for?"}
        autoComplete="off"
        enterKeyHint="search"
        maxLength={SEARCH_TEXT_MAX}
        className="sf-focus min-h-12 w-full rounded-[2px] border border-brand-ink/25! bg-white pl-4 pr-14 text-base text-brand-ink [&::-webkit-search-cancel-button]:hidden"
        data-testid="shop-search"
      />
      <button type="submit" aria-label="Search" className="sf-focus absolute right-0.5 top-0.5 flex h-11 w-12 items-center justify-center rounded-[2px] text-brand-ink">
        <SearchIcon className="h-5 w-5" />
      </button>
    </form>
  );
}
