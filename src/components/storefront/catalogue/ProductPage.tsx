// ZP-1673: a product's own page in the Technology design: photos, price, condition, its other versions and every fact.
import Link from "next/link";
import { shopWords } from "@/lib/brand";
import { currentBrand } from "@/lib/business-context";
import type { PublicProduct } from "@/lib/storefront";
import { cardOf, similarTo, versionsOf } from "@/lib/storefront/technology";
import type { FeedItem } from "@/lib/storefront/feed";
import { newestFirst } from "@/lib/storefront/feed-data";
import { alsoLikeTitle, chosenColour, howToBuy, type SheetExtras } from "@/lib/storefront/feed-sheet";
import { SITE_ROUTES, sitePath } from "@/lib/storefront/paths";
import { telHref } from "@/lib/storefront/product-enquiry";
import { getShellData } from "@/lib/storefront/shell";
import { cn } from "../cn";
import { ChosenPrice, HowToBuy, SizeAndFit } from "../feed/DetailsSheet";
import { AddToList } from "../list/ListButtons";
import { ProductEnquiryProvider } from "../product/ProductEnquiry";
import { BuyBox, ProductSeen, StickyAsk } from "./BuyBox";
import { Gallery } from "./Gallery";
import { productGrid, unbroken } from "./look";
import { ProductCard } from "./ProductCard";

const h2 = "m-0 font-head text-xl font-semibold";
const crumb = "sf-focus inline-flex min-h-11 items-center rounded-[2px] text-sm text-brand-ink-soft underline decoration-brand-ink/25 underline-offset-4 hover:text-brand-ink";
const REVIEWS = 3;

export async function ProductPage({ product, item, extras, preview }: { product: PublicProduct; item: FeedItem; extras: SheetExtras; preview: boolean }) {
  const [shell, all] = await Promise.all([getShellData(), newestFirst()]);
  const brand = currentBrand();
  const to = (path: string) => sitePath(shell.base, path);
  const versions = preview ? [] : versionsOf(all, product);
  const similar = preview ? [] : similarTo(all, product, versions);
  const buy = howToBuy({ soldOut: item.soldOut, hasWhatsApp: !!extras.contacts.whatsappNumber, holdHours: extras.buying.holdHours, paymentMethods: extras.buying.paymentMethods, todayText: null });
  const { summary, list } = extras.reviews;
  const visitHref = to(SITE_ROUTES.visit);
  return (
    <ProductEnquiryProvider
      contacts={extras.contacts}
      productName={product.name}
      productUrl={item.shareUrl}
      availability={extras.availability}
      preOrder={extras.preOrder ?? null}
      productRef={extras.ref}
      slug={product.slug}
      defaultColour={chosenColour({ colours: extras.colours, chosen: null })}
    >
      {preview ? null : <ProductSeen slug={product.slug} />}
      <article data-testid="product-page">
        <div className="mx-auto max-w-[1200px] px-4 pb-10 sm:px-6">
          <nav aria-label="Where you are" className="flex flex-wrap items-center gap-x-2 py-1.5 lg:py-3">
            <Link href={to(SITE_ROUTES.shop)} className={crumb}>{shopWords(brand, "All pieces")}</Link>
            <span aria-hidden="true" className="text-brand-ink-soft">/</span>
            <Link href={to(SITE_ROUTES.collection(product.category.slug))} className={crumb}>{product.category.name}</Link>
          </nav>
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:gap-12">
            <div className="min-w-0 lg:sticky lg:top-[136px] lg:self-start">
              <Gallery key={product.slug} slug={product.slug} name={product.name} photos={item.images} video={product.video ?? null} />
            </div>
            <div className="flex min-w-0 flex-col gap-6">
              <div className="flex flex-col gap-2">
                {item.badge ? <p className="m-0"><span className="inline-block rounded-[2px] bg-brand-ink px-2 py-1 text-xs font-semibold leading-none text-brand-cream-50">{item.badge.label}</span></p> : null}
                <h1 className="m-0 break-words font-head text-[26px] font-semibold leading-tight lg:text-[34px]">{unbroken(product.name)}</h1>
                <p className="m-0 text-2xl font-semibold"><span className="sr-only">Price: </span><ChosenPrice fallback={item.price} priced={extras.priced} extras={extras} /></p>
                {summary && item.rating ? <a href="#reviews" className="sf-focus inline-flex min-h-11 items-center self-start text-sm underline underline-offset-4" aria-label={item.rating.label}>{item.rating.text}</a> : null}
                <Facts product={product} />
              </div>

              {versions.length ? (
                <section aria-labelledby="versions" className="flex flex-col gap-2.5">
                  <h2 id="versions" className="m-0 font-sans text-sm font-medium">Choose a version</h2>
                  <ul className="m-0 grid list-none grid-cols-1 gap-2 p-0 min-[400px]:grid-cols-2" data-testid="versions">
                    {versions.map((v) => (
                      <li key={v.slug}>
                        <Link href={to(SITE_ROUTES.product(v.slug))} aria-current={v.current ? "true" : undefined} className={cn("sf-focus flex h-full min-h-14 flex-col justify-center rounded-[2px] border bg-white px-3.5 py-2 text-brand-ink", v.current ? "border-brand-ink! shadow-[inset_0_0_0_1px_var(--color-brand-ink)]" : "border-brand-ink/25! hover:border-brand-ink!")}>
                          <span className="text-[15px] font-medium leading-snug">{unbroken(v.label)}</span>
                          <span className="text-sm text-brand-ink-soft">{v.price}{v.soldOut ? " · Sold out" : ""}</span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </section>
              ) : null}

              <SizeAndFit extras={extras} slug={product.slug} />
              <div className="flex flex-col gap-3">
                <BuyBox name={product.name} shareUrl={item.shareUrl} callHref={telHref(shell.phone)} visitHref={visitHref} />
                {preview ? null : <AddToList slug={product.slug} name={product.name} />}
              </div>
              {buy.length > 1 || buy[0]?.text ? <HowToBuy cells={buy} /> : null}

              {extras.specs?.length || extras.fabric || extras.care ? (
                <section aria-labelledby="facts" className="flex flex-col gap-2">
                  <h2 id="facts" className={h2}>Details</h2>
                  <dl data-testid="product-specs" className="m-0 grid grid-cols-[minmax(110px,auto)_1fr] text-[15px]">
                    {[...(extras.specs ?? []), ...(extras.fabric ? [{ label: "Fabric", value: extras.fabric }] : []), ...(extras.care ? [{ label: "Care", value: extras.care }] : [])].map((s) => (
                      <div key={s.label} className="col-span-2 grid grid-cols-subgrid gap-x-6 border-b border-brand-ink/10! py-2.5">
                        <dt className="text-brand-ink-soft">{s.label}</dt>
                        <dd className="m-0 min-w-0 break-words font-medium">{s.value}</dd>
                      </div>
                    ))}
                  </dl>
                </section>
              ) : null}
              {extras.description ? (
                <section aria-labelledby="about" className="flex flex-col gap-2">
                  <h2 id="about" className={h2}>About it</h2>
                  <p className="m-0 max-w-[65ch] whitespace-pre-line break-words text-[15px] leading-relaxed text-brand-ink-soft">{extras.description}</p>
                </section>
              ) : null}
              {extras.ref && !preview ? <p className="m-0 text-xs text-brand-ink-soft">Reference {extras.ref}</p> : null}

              {summary ? (
                <section id="reviews" aria-labelledby="reviews-title" className="flex scroll-mt-20 flex-col gap-3">
                  <h2 id="reviews-title" className={h2}>Reviews</h2>
                  <Reviews list={list.slice(0, REVIEWS)} shop={brand.name} />
                  {list.length > REVIEWS ? (
                    <details>
                      <summary className="sf-focus flex min-h-11 cursor-pointer items-center text-sm font-medium text-brand-olive-700 underline underline-offset-4">Read {list.length - REVIEWS} more</summary>
                      <Reviews list={list.slice(REVIEWS)} shop={brand.name} />
                    </details>
                  ) : null}
                </section>
              ) : null}
            </div>
          </div>

          {similar.length ? (
            <section aria-labelledby="similar" className="mt-12 flex flex-col gap-4 border-t border-brand-ink/10! pt-8">
              <h2 id="similar" className={h2}>{alsoLikeTitle(item.soldOut)}</h2>
              <ul className={cn(productGrid, "lg:grid-cols-4")} data-testid="similar">
                {similar.map((p) => <ProductCard key={p.slug} card={cardOf(p, shell.base, brand)} eager={false} />)}
              </ul>
            </section>
          ) : null}
        </div>
        <StickyAsk price={<ChosenPrice fallback={item.price} priced={extras.priced} extras={extras} />} visitHref={visitHref} />
      </article>
    </ProductEnquiryProvider>
  );
}

/** What a buyer asks first: is it new, and what if it breaks. */
function Facts({ product }: { product: PublicProduct }) {
  const facts = [
    product.specs?.condition && { new: "New", used: "Used", refurbished: "Refurbished" }[product.specs.condition],
    product.specs?.warranty && `Warranty: ${product.specs.warranty}`,
  ].filter(Boolean);
  return facts.length ? <p className="m-0 text-[15px] text-brand-ink-soft" data-testid="product-facts">{facts.join(" · ")}</p> : null;
}

function Reviews({ list, shop }: { list: SheetExtras["reviews"]["list"]; shop: string }) {
  return (
    <ul className="m-0 flex list-none flex-col gap-3 p-0">
      {list.map((r, i) => (
        <li key={`${r.dateTime}-${i}`} className="flex flex-col gap-1 border-b border-brand-ink/10! pb-3">
          <span role="img" aria-label={r.starsLabel} className="text-sm tracking-[0.06em] text-brand-olive-700">{r.starsText}</span>
          <p className="m-0 whitespace-pre-line break-words text-[15px] leading-relaxed">{r.comment}</p>
          <span className="text-[13px] text-brand-ink-soft">{r.name} · Verified buyer · <time dateTime={r.dateTime}>{r.date}</time></span>
          {r.reply ? <p className="m-0 ml-3 whitespace-pre-line break-words border-l-2 border-brand-olive! pl-3 text-sm text-brand-ink-soft"><span className="block font-medium">Reply from {shop}</span>{r.reply}</p> : null}
        </li>
      ))}
    </ul>
  );
}
