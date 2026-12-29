"use client";

import { useBrand } from "@/components/BrandProvider";
import { NotFoundState, useSitePath } from "@/components/storefront";
import { shopWords } from "@/lib/brand";
import { SITE_ROUTES } from "@/lib/storefront/paths";

/** "This piece has moved on." with "Back to the looks" (the landing feed) for this host. */
export function StorefrontNotFoundContent() {
  const to = useSitePath();
  const brand = useBrand();
  return (
    <>
      {/* Next 16.4 renders a notFound() page on the client (the response is
          still a 404), where the segment metadata title is not re-applied.
          React 19 hoists this <title> into <head>. */}
      <title>{`Page not found – ${brand.name}`}</title>
      <NotFoundState
        title={shopWords(brand, "This piece has moved on.")}
        message={shopWords(brand, "It may have sold, or the link has changed. The newest looks are waiting.")}
        action={{ label: shopWords(brand, "Back to the looks"), href: to(SITE_ROUTES.home) }}
        className="sm:py-32"
      />
    </>
  );
}
