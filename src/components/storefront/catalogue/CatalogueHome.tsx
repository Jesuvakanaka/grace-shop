// ZP-1673: the front page of the designs with ordinary pages. Technology: search, categories, brands and the newest products.
// Classic: the newest product large, then the newest ones and the categories in tall photos.
import Link from "next/link";
import { isClassic, shopWords, type Brand } from "@/lib/brand";
import { currentBrand } from "@/lib/business-context";
import type { PublicProduct } from "@/lib/storefront";
import { brandLinks, cardOf, categoryTiles, newestOnSale } from "@/lib/storefront/technology";
import { newestFirst } from "@/lib/storefront/feed-data";
import { SITE_ROUTES, sitePath } from "@/lib/storefront/paths";
import { getShellData } from "@/lib/storefront/shell";
import { cn } from "../cn";
import { WhatsAppLogoIcon } from "../icons";
import { ImageFrame, StorefrontImg } from "../StorefrontImage";
import { productGrid, wholePhoto } from "./look";
import { ProductCard } from "./ProductCard";
import { SearchBox } from "./SearchBox";
import { TrackLink } from "./TrackLink";

const NEWEST = 8;
const h2 = "m-0 font-head text-xl font-semibold lg:text-2xl";

export async function CatalogueHome() {
  const [shell, all] = await Promise.all([getShellData(), newestFirst()]);
  const brand = currentBrand();
  const to = (path: string) => sitePath(shell.base, path);
  const count = (n: number) => `${n} ${shopWords(brand, n === 1 ? "piece" : "pieces")}`;
  const tiles = categoryTiles(shell.categories, all);
  const brands = brandLinks(all);
  const classic = isClassic(brand);
  // The photo at the top of the Classic front page, which the list below it does not repeat.
  const cover = classic ? newestOnSale(all, all.length).find((p) => p.images.length) : undefined;
  const newest = newestOnSale(cover && all.length > 1 ? all.filter((p) => p !== cover) : all, NEWEST);
  const ask = shell.whatsappHref ? (
    <section aria-labelledby="home-ask" className="flex flex-col items-start gap-3 rounded-[2px] bg-brand-cream-50 p-5 sm:flex-row sm:items-center sm:justify-between lg:p-8">
      <div>
        <h2 id="home-ask" className={h2}>Need help choosing?</h2>
        <p className="m-0 mt-1 text-[15px] text-brand-ink-soft">Tell us what you need and we will answer on WhatsApp.</p>
      </div>
      <TrackLink type="whatsapp_enquire" screen="shop" href={shell.whatsappHref} className="sf-focus inline-flex min-h-12 w-full items-center justify-center gap-2.5 rounded-[2px] bg-brand-olive px-6 text-[15px] font-medium text-white hover:bg-brand-olive-700 sm:w-auto">
        <WhatsAppLogoIcon className="h-5 w-5 shrink-0" />
        Ask on WhatsApp
      </TrackLink>
    </section>
  ) : null;
  const categoryPart = tiles.length > 1 ? (
    <section aria-labelledby="home-categories" className="flex flex-col gap-4">
      <h2 id="home-categories" className={h2}>Categories</h2>
      <ul className={cn("m-0 grid list-none grid-cols-2 gap-3 p-0 sm:grid-cols-3 lg:gap-5", classic && tiles.length % 4 === 3 ? null : "lg:grid-cols-4")} data-testid="home-categories">
        {tiles.map((t) => (
          <li key={t.slug}>
            <Link href={to(SITE_ROUTES.collection(t.slug))} className="sf-focus flex h-full flex-col overflow-hidden rounded-[2px] border border-brand-ink/10! bg-white text-brand-ink hover:border-brand-ink/40!">
              <ImageFrame ratio={classic ? "4 / 5" : "4 / 3"}>
                {t.image ? <StorefrontImg image={t.image} eager={!classic} highPriority={false} fit={classic ? "cover" : "contain"} className={classic ? undefined : wholePhoto} sizes="(min-width: 1024px) 280px, (min-width: 640px) 30vw, 46vw" /> : null}
              </ImageFrame>
              <span className="flex flex-col px-3 py-2.5">
                <span className="break-words text-base font-semibold leading-snug">{t.name}</span>
                <span className="text-[13px] text-brand-ink-soft">{count(t.count)}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  ) : null;
  const brandPart = brands.length ? (
    <section aria-labelledby="home-brands" className="flex flex-col gap-4">
      <h2 id="home-brands" className={h2}>Brands</h2>
      <ul className="m-0 flex list-none flex-wrap gap-2 p-0" data-testid="home-brands">
        {brands.map((b) => (
          <li key={b.search}>
            <Link href={to(SITE_ROUTES.search) + b.search} className="sf-focus inline-flex min-h-11 items-center gap-2 rounded-[2px] border border-brand-ink/25! bg-white px-4 text-[15px] font-medium text-brand-ink hover:border-brand-ink!">
              {b.label}
              <span className="text-[13px] font-normal text-brand-ink-soft"><span className="sr-only">, </span>{b.count}<span className="sr-only"> {shopWords(brand, b.count === 1 ? "piece" : "pieces")}</span></span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  ) : null;
  const newestPart = newest.length ? (
    <section aria-labelledby="home-newest" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-x-4">
        <h2 id="home-newest" className={h2}>{shopWords(brand, "Newest pieces")}</h2>
        <Link href={to(SITE_ROUTES.shop)} className="sf-focus inline-flex min-h-11 items-center text-sm font-medium text-brand-olive-700 underline underline-offset-4">See all {count(all.length)}</Link>
      </div>
      <ul className={cn(productGrid, "lg:grid-cols-4")} data-testid="home-newest">
        {newest.map((p, i) => <ProductCard key={p.slug} card={cardOf(p, shell.base, brand)} eager={i < 2} />)}
      </ul>
    </section>
  ) : (
    <p className="m-0 text-base text-brand-ink-soft">{shopWords(brand, "No pieces here yet.")} Please come back soon{shell.whatsappHref ? ", or ask us what we have" : ""}.</p>
  );
  return (
    <div className={cn("mx-auto flex max-w-[1200px] flex-col gap-10 px-4 pb-14 sm:px-6 lg:gap-14", cover ? null : "pt-6 lg:pt-12")}>
      {cover ? <Cover product={cover} brand={brand} href={to(SITE_ROUTES.product(cover.slug))} shopHref={to(SITE_ROUTES.shop)} /> : (
        <div className="flex flex-col gap-4">
          <h1 className="m-0 font-head text-[28px] font-semibold leading-tight text-balance lg:text-[40px]">{brand.tagline || brand.name}</h1>
          {all.length ? <SearchBox href={to(SITE_ROUTES.search)} className="lg:hidden" /> : null}
        </div>
      )}

      {classic ? <>{newestPart}{categoryPart}{brandPart}</> : <>{categoryPart}{brandPart}{newestPart}</>}
      {ask}
    </div>
  );
}

/** The newest product, large, beside the shop's own words. */
function Cover({ product, brand, href, shopHref }: { product: PublicProduct; brand: Brand; href: string; shopHref: string }) {
  const photo = product.images[0];
  return (
    <section aria-labelledby="home-title" className="-mx-4 grid sm:-mx-6 lg:mx-0 lg:grid-cols-2 lg:items-center lg:gap-14 lg:pt-10" data-testid="home-cover">
      <Link href={href} className="sf-focus group block lg:order-2" aria-label={product.name}>
        <ImageFrame ratio="4 / 5" className="max-h-[72svh] w-full lg:max-h-[640px]">
          <StorefrontImg image={{ src: photo.url, srcSet: photo.srcSet, alt: "" }} eager sizes="(min-width: 1024px) 560px, 100vw" />
        </ImageFrame>
      </Link>
      <div className="flex flex-col items-center gap-5 px-6 pt-7 text-center lg:items-start lg:px-0 lg:pt-0 lg:text-left">
        <h1 id="home-title" className="m-0 font-head text-[40px] font-medium leading-[1.05] text-balance lg:text-[68px]">{brand.tagline || brand.name}</h1>
        <Link href={shopHref} className="sf-focus inline-flex min-h-12 items-center justify-center rounded-[2px] bg-brand-olive px-8 text-[15px] font-medium text-white hover:bg-brand-olive-700">See {shopWords(brand, "all pieces")}</Link>
      </div>
    </section>
  );
}
