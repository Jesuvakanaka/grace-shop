import type { Metadata } from "next";
import { getSiteBase } from "@/lib/storefront/site-base";
import { loadMarketplace } from "@/lib/storefront/marketplace";
import { SITE_ROUTES, sitePath, storeBase } from "@/lib/storefront/paths";

// Multi-store: the VYRA main page (vyra.co.zw/, or /site on the admin host). Every LIVE store's newest pieces
// together, each linking to its own store's page (/<store>/p/<slug>), plus a row of the stores. Each store's own
// site is at /<store>. See docs/stores.md.
export const metadata: Metadata = {
  title: "VYRA – Every store, one place",
  description: "Shop pieces from every VYRA store. Enquire with the store on WhatsApp.",
  // Not launched yet: keep every storefront page out of search engines.
  robots: { index: false, follow: false },
};

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 });

export default async function MarketplacePage() {
  const [base, market] = await Promise.all([getSiteBase(), loadMarketplace()]);
  const storeHref = (key: string, path: string) => sitePath(storeBase(base, key), path);

  return (
    <div className="min-h-screen bg-brand-cream text-brand-ink" data-testid="marketplace">
      <a
        href="#main"
        className="sr-only z-50 bg-brand-ink px-4 py-4 text-brand-cream focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:inline-flex focus:min-h-11 focus:items-center"
      >
        Skip to content
      </a>
      <header className="border-b border-black/10 px-5 py-6 text-center sm:py-8">
        <p className="font-sans text-2xl font-medium tracking-[0.38em] sm:text-3xl">VYRA</p>
        <p className="mt-2 text-sm text-brand-ink-soft">Every store, one place.</p>
      </header>

      <main id="main" className="mx-auto max-w-6xl px-4 pb-16 pt-6 sm:px-6">
        {market.stores.length > 0 ? (
          <nav aria-label="Stores" className="-mx-4 overflow-x-auto px-4 pb-4 sm:mx-0 sm:px-0">
            <ul className="flex gap-3">
              {market.stores.map((s) => (
                <li key={s.key} className="shrink-0">
                  <a
                    href={storeHref(s.key, SITE_ROUTES.home)}
                    className="flex min-h-11 flex-col justify-center rounded-2xl border border-black/10 bg-white px-4 py-2 hover:border-brand-olive"
                    data-testid={`marketplace-store-${s.key}`}
                  >
                    <span className="font-medium">{s.name}</span>
                    <span className="text-xs text-brand-ink-soft">
                      {s.pieces === 1 ? "1 piece" : `${s.pieces} pieces`}
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        ) : null}

        <h1 className="mb-4 mt-2 font-serif text-2xl font-semibold sm:text-3xl">New in across VYRA</h1>
        {market.items.length === 0 ? (
          <p className="rounded-2xl bg-white p-6 text-center text-brand-ink-soft">New pieces are on their way. Please check back soon.</p>
        ) : (
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-5 lg:grid-cols-4">
            {market.items.map(({ store, product }) => {
              const image = product.images[0];
              return (
                <li key={`${store.key}/${product.slug}`}>
                  <a
                    href={storeHref(store.key, SITE_ROUTES.product(product.slug))}
                    className="group block overflow-hidden rounded-2xl bg-white"
                    data-testid="marketplace-piece"
                  >
                    <div className="aspect-[4/5] bg-black/5">
                      {image ? (
                        // eslint-disable-next-line @next/next/no-img-element -- public image API with its own srcset
                        <img
                          src={image.url}
                          srcSet={image.srcSet}
                          sizes="(min-width: 1024px) 25vw, (min-width: 640px) 33vw, 50vw"
                          alt={image.alt || product.name}
                          loading="lazy"
                          className="h-full w-full object-cover transition-transform group-hover:scale-[1.02]"
                        />
                      ) : null}
                    </div>
                    <div className="space-y-0.5 p-3">
                      <p className="text-xs font-medium uppercase tracking-[0.12em] text-brand-ink-soft">{store.name}</p>
                      <p className="line-clamp-2 text-sm font-medium">{product.name}</p>
                      <p className="text-sm">
                        {product.availability === "SOLD_OUT"
                          ? "Sold out"
                          : product.priceUsd !== null
                            ? usd.format(product.priceUsd)
                            : "Ask for price"}
                      </p>
                    </div>
                  </a>
                </li>
              );
            })}
          </ul>
        )}
      </main>
    </div>
  );
}
