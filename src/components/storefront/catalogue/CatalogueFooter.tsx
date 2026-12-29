// ZP-1673: the bottom of every page of the Technology design: where the shop is and how to reach it. Only what is set.
import Link from "next/link";
import { currentBrand } from "@/lib/business-context";
import { getMenuData } from "@/lib/storefront/menu-data";
import { SITE_ROUTES, sitePath } from "@/lib/storefront/paths";
import { telHref } from "@/lib/storefront/product-enquiry";
import { getShellData } from "@/lib/storefront/shell";
import { SocialIcons } from "../SocialIcons";
import { VisitDetails } from "../VisitDetails";
import { TrackLink } from "./TrackLink";

const link = "sf-focus inline-flex min-h-11 items-center rounded-[2px] text-sm text-brand-ink underline decoration-brand-ink/30 underline-offset-4 hover:decoration-brand-ink";
const title = "m-0 mb-1 font-head text-base font-semibold";

export async function CatalogueFooter() {
  const [shell, menu] = await Promise.all([getShellData(), getMenuData()]);
  const brand = currentBrand();
  const to = (path: string) => sitePath(shell.base, path);
  const call = telHref(shell.phone);
  return (
    <footer className="border-t border-brand-ink/10! bg-brand-cream-50" data-testid="shop-footer">
      <div className="mx-auto grid max-w-[1200px] gap-8 px-4 py-8 sm:grid-cols-2 sm:px-6 lg:grid-cols-3">
        <div>
          <h2 className={title}>{brand.name}</h2>
          {brand.tagline ? <p className="m-0 text-sm text-brand-ink-soft">{brand.tagline}</p> : null}
          {menu.shopRating ? <p className="m-0 mt-2 text-sm text-brand-ink-soft">{menu.shopRating.line}</p> : null}
          {menu.social.length ? <SocialIcons social={menu.social} tone="light" className="mt-4" /> : null}
        </div>
        {menu.visit ? (
          <div>
            <h2 className={title}>Visit us</h2>
            <VisitDetails visit={menu.visit} showToday={false} />
          </div>
        ) : null}
        <div>
          <h2 className={title}>Ask us</h2>
          <ul className="m-0 flex list-none flex-col p-0">
            {menu.whatsappHref ? <li><TrackLink type="whatsapp_enquire" screen="other" href={menu.whatsappHref} className={link}>Chat on WhatsApp</TrackLink></li> : null}
            {call ? <li><TrackLink type="call" screen="other" href={call} className={link}>Call {shell.phone}</TrackLink></li> : null}
            {menu.about ? <li><Link href={to(SITE_ROUTES.about)} className={link}>About us</Link></li> : null}
            {brand.terms ? <li><Link href={to(SITE_ROUTES.terms)} className={link}>Paying and exchanges</Link></li> : null}
            <li><Link href={to(SITE_ROUTES.privacy)} className={link}>Privacy</Link></li>
          </ul>
        </div>
      </div>
    </footer>
  );
}
