// ZP-503: what the full-screen menu and the product page's "Try it on in
// store" row show, built from the public site settings and the feed's
// collections. Pure: no fetching, no React; safe on the client and server
// (the menu works out "today" in the browser, when Visit us is opened).
// Every block is null/empty when its data is missing, never "TBC".
// Tested in tests/storefront-menu-product.test.ts.
import { hasSearch, hasPages, shopWords, VYRA_BRAND } from '@/lib/brand'
import { buildWhatsAppLink } from '@/lib/site-settings/whatsapp'
import { formatAverage, shopRatingLine, starsText, type RatingSummary } from '@/lib/reviews/aggregate'
import type { PublicSiteSettings } from '@/lib/site-settings/dto'
import type { OpeningHours } from '@/lib/site-settings/schema'
import type { SocialLink } from '@/components/storefront/types'
import { FEED_NEW_TAB, FEED_TAB_PARAM, looksLabel, type FeedTab } from './feed'
import { FEED_GUIDE_PARAM } from './feed-guide'
import { SITE_ROUTES, sitePath, type SiteBase } from './paths'
import { buildShellModel, formatOpeningHours, shownTagline } from './shell-model'
import { addressLines, dayInTimeZone, directionsLink, meaningfulText, SHOP_TIME_ZONE } from './visit-model'

/** `/?guide=1` replays the first-visit guide on the landing feed (ZP-509 reads and removes it; one constant, from feed-guide). */
export const GUIDE_PARAM = FEED_GUIDE_PARAM

// ------------------------------------------------------------------ hours

export type TodayLine = { text: string; open: boolean }

/** "Open today 09:00–17:30" or "Closed today", in the shop's time zone; null when no hours are set. */
export function todayLine(hours: OpeningHours | null, now: Date, timeZone: string = SHOP_TIME_ZONE): TodayLine | null {
  if (!hours) return null
  const h = hours[dayInTimeZone(now, timeZone)]
  if (!h || h.closed) return { text: 'Closed today', open: false }
  return { text: `Open today ${h.open}–${h.close}`, open: true }
}

// ------------------------------------------------------------------ about

/** ZP-514: the whole story as paragraphs (blank-line separated, placeholders dropped); [] when not set. */
export function aboutParagraphs(story: string | null | undefined): string[] {
  return (story ?? '')
    .replace(/\r\n?/g, '\n')
    .split(/\n\s*\n/)
    .map((p) => meaningfulText(p.trim()))
    .filter((p): p is string => p !== null)
}

/** ZP-514: the menu's About VYRA (the /about page lives here now). */
export type MenuAbout = { headline: string | null; paragraphs: string[]; imageUrl: string | null }

// ------------------------------------------------------------------ visit

export type StoreVisit = {
  /** Raw hours for working out "today" where it is shown; null when not set. */
  hours: OpeningHours | null
  /** The week, consecutive days with the same hours grouped ("Mon–Fri 09:00–17:30"); [] when not set. */
  week: string[]
  /** Address lines, placeholders dropped; [] when not set. */
  address: string[]
  holidayNote: string | null
  /** Google Maps directions; null without coordinates, address or map link. */
  directionsHref: string | null
}

/** The shop's visit details, or null when none is set (hide the block). */
export function buildStoreVisit(settings: PublicSiteSettings): StoreVisit | null {
  const { visit } = settings
  const week = formatOpeningHours(visit.hours)
  const address = addressLines(visit.address)
  const holidayNote = meaningfulText(visit.holidayNote)
  const directionsHref = directionsLink(visit)
  if (week.length === 0 && address.length === 0 && !holidayNote && !directionsHref) return null
  return { hours: week.length > 0 ? visit.hours : null, week, address, holidayNote, directionsHref }
}

// ------------------------------------------------------------------- menu

export type MenuCollection = {
  id: string
  label: string
  href: string
  /** "12 looks"; null when there are none. */
  count: string | null
}

export type MenuModel = {
  homeHref: string
  /** New in (the landing feed), then each published category that has looks (`/?c=<slug>`). */
  collections: MenuCollection[]
  /** ZP-514: the whole About story (headline, paragraphs, picture); null hides the row. */
  about: MenuAbout | null
  /** Null hides the Visit us row. */
  visit: StoreVisit | null
  /** ZP-514: the owner's map link (Visit us), or null. */
  mapHref: string | null
  /** ZP-1673: the search page; null on a fashion shop, which has none. */
  searchHref: string | null
  /** ZP-982: the customer's own list; null on VYRA's shop, and without a WhatsApp number to send it to. */
  listHref: string | null
  /** The landing page with ?guide=1; null on a website that is not a feed, which needs no guide. */
  guideHref: string | null
  /** The staff sign-in page; null hides the link. */
  loginHref: string | null
  /** General-enquiry wa.me link; null hides the button. */
  whatsappHref: string | null
  social: SocialLink[]
  tagline: string
  /** ZP-508: the shop rating box ("Rated 4.8 out of 5 by 36 verified customers"); null until approved reviews exist. */
  shopRating: MenuShopRating | null
}

export type MenuShopRating = { average: string; stars: string; line: string }

/** The menu's shop rating box, or null (never "0 reviews"). */
export function menuShopRating(summary: RatingSummary | null | undefined): MenuShopRating | null {
  const line = shopRatingLine(summary ?? null)
  return summary && line ? { average: formatAverage(summary.average), stars: starsText(summary.average), line } : null
}

/**
 * Sign-in lives on the admin host. Its "/" on the admin host itself; from a
 * storefront host, that host's admin host, hidden when none is configured.
 */
export function menuLoginHref(base: SiteBase, adminHost: string | null | undefined): string | null {
  if (base !== '') return '/'
  return adminHost ? `https://${adminHost}/` : null
}

function menuAbout(settings: PublicSiteSettings): MenuAbout | null {
  const paragraphs = aboutParagraphs(settings.about.story)
  if (paragraphs.length === 0) return null
  return { headline: meaningfulText(settings.about.headline), paragraphs, imageUrl: settings.about.imageUrl }
}

export function buildMenuModel(input: {
  settings: PublicSiteSettings
  /** The feed's collections (feedTabs): New in, then categories with at least one look. */
  tabs: readonly FeedTab[]
  base: SiteBase
  /** ZP-508: the shop's approved-review summary; null/absent hides the rating box. */
  shopRating?: RatingSummary | null
  /** The admin host, for the staff sign-in link on a storefront host. */
  adminHost?: string | null
}): MenuModel {
  const { settings, tabs, base } = input
  const to = (path: string) => sitePath(base, path)
  const homeHref = to(SITE_ROUTES.home)
  const pages = hasPages(settings.brand)
  return {
    homeHref,
    collections: tabs.map((t) => ({
      id: t.id,
      label: pages && t.id === FEED_NEW_TAB ? shopWords(settings.brand!, 'All pieces') : t.label,
      href: pages ? to(t.id === FEED_NEW_TAB ? SITE_ROUTES.shop : SITE_ROUTES.collection(t.id)) : t.id === FEED_NEW_TAB ? homeHref : to(`/?${FEED_TAB_PARAM}=${encodeURIComponent(t.id)}`),
      count: t.count > 0 ? shopWords(settings.brand ?? VYRA_BRAND, pages ? `${t.count} ${t.count === 1 ? 'piece' : 'pieces'}` : looksLabel(t.count)) : null,
    })),
    about: menuAbout(settings),
    visit: buildStoreVisit(settings),
    mapHref: meaningfulText(settings.visit.mapUrl),
    searchHref: hasSearch(settings.brand) ? to(SITE_ROUTES.search) : null,
    listHref: settings.brand && buildWhatsAppLink(settings) ? to(SITE_ROUTES.list) : null,
    guideHref: pages ? null : to(`/?${GUIDE_PARAM}=1`),
    loginHref: menuLoginHref(base, input.adminHost),
    whatsappHref: buildWhatsAppLink(settings),
    // Same social list (labels, order) as the header and footer.
    social: buildShellModel({ settings, categories: [], base }).social,
    tagline: shownTagline(settings.brand),
    shopRating: menuShopRating(input.shopRating),
  }
}
