// ZP-1673: About, Visit us and the list of categories in the Technology design. Only what the owner filled in.
import Link from "next/link";
import { notFound } from "next/navigation";
import { shopWords } from "@/lib/brand";
import { currentBrand } from "@/lib/business-context";
import { categoryTiles } from "@/lib/storefront/technology";
import { newestFirst } from "@/lib/storefront/feed-data";
import { getMenuData } from "@/lib/storefront/menu-data";
import { SITE_ROUTES, sitePath } from "@/lib/storefront/paths";
import { telHref } from "@/lib/storefront/product-enquiry";
import { getShellData } from "@/lib/storefront/shell";
import { WhatsAppLogoIcon } from "../icons";
import { VisitDetails } from "../VisitDetails";
import { TrackLink } from "./TrackLink";

const page = "mx-auto flex max-w-[720px] flex-col gap-5 px-4 pb-16 pt-8 sm:px-6 lg:pt-12";
const h1 = "m-0 font-head text-[28px] font-semibold leading-tight lg:text-[36px]";
const text = "m-0 whitespace-pre-line text-base leading-relaxed text-brand-ink-soft";
const outline = "sf-focus inline-flex min-h-12 items-center justify-center gap-2 rounded-[2px] border border-brand-ink/30! bg-white px-5 text-[15px] font-medium text-brand-ink hover:border-brand-ink!";

export async function AboutPage() {
  const about = (await getMenuData()).about;
  if (!about) notFound();
  return (
    <div className={page}>
      <h1 className={h1}>{about.headline ?? `About ${currentBrand().name}`}</h1>
      {about.imageUrl ? (
        // eslint-disable-next-line @next/next/no-img-element -- settings picture (public URL)
        <img src={about.imageUrl} alt="" decoding="async" className="block w-full max-w-[420px] rounded-[2px]" />
      ) : null}
      {about.paragraphs.map((p, i) => <p key={i} className={text}>{p}</p>)}
    </div>
  );
}

export async function VisitPage() {
  const [shell, menu] = await Promise.all([getShellData(), getMenuData()]);
  const call = telHref(shell.phone);
  return (
    <div className={page}>
      <h1 className={h1}>{menu.visit ? "Visit us" : "Contact us"}</h1>
      {menu.visit ? <VisitDetails visit={menu.visit} showToday={false} /> : <p className={text}>Ask us anything about our {shopWords(currentBrand(), "pieces")}.</p>}
      <div className="flex flex-wrap gap-3">
        {menu.whatsappHref ? <TrackLink type="whatsapp_enquire" screen="visit" href={menu.whatsappHref} className={outline}><WhatsAppLogoIcon className="h-5 w-5" />Chat on WhatsApp</TrackLink> : null}
        {call ? <TrackLink type="call" screen="visit" href={call} className={outline}>Call {shell.phone}</TrackLink> : null}
        {menu.mapHref && menu.mapHref !== menu.visit?.directionsHref ? <a href={menu.mapHref} target="_blank" rel="noopener noreferrer" className={outline}>Open the map<span className="sr-only"> (opens in a new tab)</span></a> : null}
      </div>
    </div>
  );
}

export async function CategoriesPage() {
  const [shell, all] = await Promise.all([getShellData(), newestFirst()]);
  const tiles = categoryTiles(shell.categories, all);
  return (
    <div className={page}>
      <h1 className={h1}>Categories</h1>
      <ul className="m-0 flex list-none flex-col p-0">
        {[{ name: shopWords(currentBrand(), "All pieces"), href: SITE_ROUTES.shop as string, count: all.length }, ...tiles.map((t) => ({ name: t.name, href: SITE_ROUTES.collection(t.slug), count: t.count }))].map((t) => (
          <li key={t.href}>
            <Link href={sitePath(shell.base, t.href)} className="sf-focus flex min-h-14 items-center justify-between gap-4 border-b border-brand-ink/10! text-lg font-medium text-brand-ink hover:text-brand-olive-700">
              {t.name}
              <span className="text-sm font-normal text-brand-ink-soft">{t.count}</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
