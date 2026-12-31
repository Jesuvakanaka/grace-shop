# Landing page: the flip feed (ZP-500)

The storefront landing page (`/` on a storefront host, `/site` on UAT) is a
full-screen vertical feed: **one published piece per screen**. Flick up or
down to move one look at a time; swipe sideways through that piece's photos.
It replaces the ZP-488 home sections (the files in
`src/components/storefront/home/*` are no longer used by the page; their
pure model and tests stay).

## Files

| File | What it does |
| --- | --- |
| `src/app/site/page.tsx` | Server page: reads `?c=`, loads the first 12 slides, renders `FlipFeed`. |
| `src/lib/storefront/feed.ts` | Pure: order, tabs, tab filter, paging, slide DTO, URL state. Tested in `tests/storefront-feed.test.ts` (ZP-1019 ladies-first partition: `tests/storefront-feed-ladies-first.test.ts`). |
| `src/lib/storefront/feed-data.ts` | Server only: builds the feed from the cached catalogue, categories and settings. |
| `src/lib/storefront/feed-actions.ts` | Server action `loadFeedAction` for "load more" and tab switches. |
| `src/components/storefront/feed/FlipFeed.tsx` | Client: the feed, top bar, collection pill, clean view, keyboard, end slide, URL state, menu. |
| `src/components/storefront/feed/FeedSlide.tsx` | Client: one look (photos, progress bars, "Show details" eye, caption, rail). |
| `src/components/storefront/feed/CollectionSheet.tsx` | Client: the collections bottom sheet. |
| `src/lib/storefront/feed-sheet.ts` | Pure (ZP-510): details sheet URL / history rules (`?d=`), height, drag, "More" pill, extras DTO, content model. Tested in `tests/storefront-feed-sheet.test.ts`. |
| `src/lib/storefront/feed-sheet-data.ts`, `feed-sheet-actions.ts` | Server (ZP-510): the sheet's extras for one piece, and the server action that returns them. |
| `src/components/storefront/feed/DetailsSheet.tsx` | Client (ZP-510): the details bottom sheet. |
| `src/components/storefront/feed/StorefrontFrame.tsx` | Layout flag: no header/footer on the landing page. |
| `src/lib/storefront/feed-guide.ts` | Pure (ZP-518): the pop-up's "hidden" storage, when it opens, `?guide=1`, the tips; the photo tour. Tested in `tests/storefront-feed-guide.test.ts`. |
| `src/components/storefront/feed/FeedGuide.tsx` | Client (ZP-518): the navigation pop-up. |
| `src/lib/storefront/feed-media.ts` | Pure (ZP-502): strip / gallery item list with the video first, autoplay and preload rules. Tested in `tests/storefront-feed-media.test.ts`. |
| `src/components/storefront/video/*` | Client (ZP-502): `FeedVideo` (strip item), `useVideoPlayback` (`GalleryVideo` was removed in ZP-514). See `docs/storefront/videos.md`. |
| `src/components/storefront/ShellMenu.tsx` | The storefront menu dialog, moved out of `Header` so the feed opens the same menu (ZP-503 redesigns it). |
| `src/components/storefront/product/useShare.ts` | Share logic (Web Share API, else copy link), shared by `ShareButton` and the feed. |

## Data

- Public DTOs and the cached catalogue only (`listPublishedProducts`,
  `listPublishedCategories`, `getPublicSiteSettings`). No new cache entries,
  no per-visitor database query, no private fields. The slide DTO
  (`FeedItem`) carries only slug, name, category name, display price, tag,
  sold-out flag, photo `src`/`srcSet`/`alt`, product link, absolute share URL
  and the WhatsApp link.
- Pieces without a photo are left out (the feed is photo-first).
- ZP-502: the slide DTO also carries the piece's public video
  (`video: { src, poster, width, height } | null`, copied field by field
  with `pickVideo`; nothing else from the DTO).

## Order (`orderFeed`, `feedProducts`)

ZP-506: the feed is ordered by the nightly **popularity ranking**
(`docs/storefront/ranking.md`): available pieces by today's rank (pieces
published since the last run first), sold-out pieces last. With the admin
switch on "Newest first", or while there is too little data, it is newest
first (sold-out last). Featured no longer has precedence: it is itself set
automatically by the ranking. Input is the catalogue's "newest" sort;
`feedProducts(products, ranking, showLast)` with the cached `getFeedRanking()`.

**Ladies' pieces first (ZP-1019).** A category can be set to "Show after
ladies' pieces in the feed" (Website → Categories → Edit, owner only;
`Category.showLastInFeed`, default off; the owner ticks it for Men and
Girls). After the ranking / newest order above, the main feed (New in, both
"Rank automatically" and "Newest first") is a stable partition
(`partitionShowLast`):

1. available pieces whose category does **not** have the setting,
2. then available pieces whose category has it,
3. then sold-out pieces (in today's order; not split by the setting).

The order inside each group is today's, so ranks, cold start (new pieces
first) and exploration slots keep their relative order. `showLast` is
`showLastCategorySlugs(categories)` from the cached category list
(`PublicCategory.showLastInFeed`; a category save expires it through the
`storefront:categories` tag). Every feed order reads the one ordered list in
`feed-data.ts` (`feedSource`): the first load, the "load more" / tab server
action (`loadFeedAction`), `/p/<slug>` looks and the details sheet's "You may
also like" (`orderedFeedPieces`), so they agree. The menu's "N looks" counts
use the same partition (counts do not depend on the order). Collections
(`?c=<slug>`) are one category, so their order is unchanged.

Before ZP-506 (still `orderFeed`, used without a ranking):

1. available featured pieces,
2. the other available pieces (newest first),
3. sold-out pieces (featured first there too).

## Collections (`feedTabs`, `filterFeed`, `resolveFeedTab`)

- **New in** (every piece, in feed order) plus one collection per published
  category that has at least one piece, in category display order, each with
  its number of looks (`looksLabel`: "1 look", "N looks").
- There is no tab row on the photo. The top bar's right side is a small
  rounded pill with the current collection's name and a chevron ("NEW IN ▾",
  `aria-haspopup="dialog"`, named "Collection: New in. Change collection").
  It opens a cream bottom sheet (`CollectionSheet`, a native modal dialog):
  a "Collections" heading (which labels the dialog), one row per collection
  with "N looks", the current one highlighted and `aria-current="true"`.
  Opening it focuses the current row; focus stays in the sheet and returns
  to the pill when it closes. Picking a row closes the sheet and switches the
  feed. Escape closes it, and so does a tap on the backdrop (only when both
  pointerdown and click land on the backdrop, so a drag that starts inside
  the sheet never closes it). The pill is hidden when there is only New in.
- Visit us is in the menu and on the end slide (and on the rail when no
  WhatsApp number is set); the top bar no longer has the pin.
- The tab is in the URL: `?c=<category-slug>` (none for New in). An unknown
  value falls back to New in.
- Switching collection is client-side: a server action returns the first page of
  that collection and `history.replaceState` updates `?c=`. The pill and
  the current row change only when the looks arrive, so collection and
  looks never disagree; if the action fails, the page falls back to a full load of `/?c=<tab>`.
- A soft navigation to the page (new server props, or `?c=` changed by a
  link) resets the feed to that tab and its first slide.

## Paging (`feedPage`)

- The first 12 slides are rendered on the server (`FEED_PAGE_SIZE`).
- Three slides before the end, the next 12 are fetched with
  `loadFeedAction`. A "Loading more looks" slide sits at the end until the
  last page has arrived; then the end slide shows.
- `through: <slug>` extends a load by whole pages until it contains that
  slide (used when returning to a slide beyond the first page), capped at
  `FEED_MAX_THROUGH` (96 pieces, 8 pages) per load. A remembered slide
  further down is not restored; the feed opens at the start of that load.
- If "load more" fails, the loading slide shows "We could not load more
  looks" and a **Try again** button. After a deploy ("Failed to find Server
  Action"), the page reloads the current URL instead.
- The action checks its input (tab string, finite offset, valid slug) and
  clamps offset/limit (max 48).

## Slide

- Photos side by side with horizontal scroll snap; thin progress bars just
  under the top bar (68px from the top) when there is more than one photo.
  Previous / next photo buttons on every device (`photoNav`): small round
  pills beside the progress bars (82px from the top, left and right edge),
  so they never sit under the rail; "Next photo" only when there is a next
  item, "Previous photo" only after the first. Swiping stays the main gesture.
- A look goes back to its first photo once it is fully off screen: each
  slide has an IntersectionObserver, and when its intersection ratio drops
  to 0 its own strip is set to `scrollLeft = 0` (instant) and its progress
  bars reset. Nothing changes halfway through a swipe, and a swipe that
  snaps back keeps the photo. Coming back to a look always starts on photo 1.
  Switching collection remounts the slides (keyed per collection), so they
  start on photo 1 too.
- Top: a light scrim (130px, 50% ink at the top) behind the slim top bar
  (menu, wordmark, collection pill), which always shows.
- ZP-502: when the piece has a video, it is the **first item** of the strip,
  then the photos; the progress bars count it. Muted, looping, inline; only
  the visible slide's visible strip item plays. Details (preload, poster as
  LCP, reduced motion / Save-Data, fallbacks) in `docs/storefront/videos.md`.

## Navigation pop-up (ZP-518)

A native modal `<dialog>` (`FeedGuide`, `showModal`) listing how to get around
the site. It replaced ZP-509's three-step finger animation (owner, 2026-11-04).

Six rows (`guideTips`), with touch and computer wording: next look, more
photos, the photo (details sheet), the eye, WhatsApp or Call, the menu.
ZP-543 / ZP-1018: in the info view (below) the eye row becomes "Tap / Click
Show details: See the price and the buttons. Hide details shows the whole
photo again" and the contact row "WhatsApp or Call, on the right"
(`guideTips(layout, 'info')`); the other rows are the same.

- **Install the app** (`InstallAppRow`, also in the menu): the browser's prompt
  on Chrome and Android, the steps on iPhone and iPad; absent when already
  installed or the browser offers no way.
- **Got it** closes it for now. **Don't show this again** keeps it away.
  Escape counts as Got it. Tapping outside does nothing.
- **Vyra's customer websites** (`GRACE_MULTI_BUSINESS=true`): only from the
  menu (`helpInMenu`; Michael, 31 December 2026). The rest is Grace Shop.
- **When**: on every landing (page load), only on the landing feed
  (`FlipFeed`), decided after hydration (nothing in the server HTML). Once per
  page load, so a soft navigation does not bring it back. Never on a
  `#look-<slug>` hash, over the details sheet or an overlay, or with no looks.
- **Hidden**: `localStorage` `vyra:feed:help` = `hidden`, written only by
  "Don't show this again" (try/catch: storage unavailable means it shows
  again). A new key, so ZP-509's `vyra:feed:guide` does not hide it.
- **From the menu**: `/?guide=1` ("How to use VYRA"; also a soft navigation)
  scrolls to the first look and opens it even if hidden, then removes `guide`
  from the URL with the safe `replaceState` wrapper (other parameters and the
  hash kept).
- Focus moves to Got it and stays in the dialog; the feed behind is inert;
  focus returns where it was (else to the feed). It scrolls inside itself on
  short screens.
- Analytics: `guide_shown`, `guide_replayed`, `guide_completed` (Got it),
  `guide_hidden` (Don't show this again), `guide_skipped` (Escape).

### First-visit photo tour (ZP-516)

After the pop-up closes, the look on screen slides sideways through all its
photos once, then back to the first, so visitors learn the strip swipes
(`FeedSlide`; decided in `FlipFeed`; pure parts in `feed-guide.ts`).

- About 10 s in all, 0.9 to 1.5 s a photo (`tourPhotoMs`).
- Once per browser (`localStorage` `vyra:feed:tour` = `seen`, written when it
  ends or is stopped). "How to use VYRA" runs it again after the pop-up.
- Any touch, click, scroll or key stops it where it is.
- Not with reduced motion, in owner preview, over the details sheet, or
  under the menu or the collections sheet. A look with one photo waits for
  the next look.
- **Not counted in analytics**: while it runs, `photo_view`, `photo_dwell`
  and `look_dwell` are off; the photo ones stay off afterwards until the
  visitor scrolls the strip or leaves the look. `photo_view` index 2 and up is the ranking's
  "swiped to a 2nd photo" signal, so counting the tour would boost whichever
  look comes first (docs/storefront/ranking.md).

### Clean view and "Show details"

- The feed opens on the clothes: no caption, no bottom scrim, and a short
  rail (owner, after the Samsung test): the WhatsApp button (or Visit us), Call (ZP-510, when a phone is set), the heart and the eye. The eye at the bottom right reads
  **Show details**. Its accessible
  name is always "Show details" and `aria-pressed` gives the state.
  Tapping it shows the caption, Share and Details on every slide; the visible text
  then reads **Hide** (`aria-pressed="true"`).
- The choice is kept in `sessionStorage` (`vyra:feed:details`, "shown" or
  "hidden"; read and written in try/catch, `parseDetailsPreference`), so it
  holds while browsing and when coming back from a product page. A new
  session starts in clean view.
- In clean view each slide's first photo link is in the tab order and named
  "<name>, <price>[, <tag>]. View details" (`photoLinkLabel`), and an
  sr-only `<h2>` keeps the look's heading, so keyboard and screen reader
  users still get the name, price and tag and reach the product page.
- "Swipe up for the next look" (a small chevron and text, 80% cream with a
  text shadow) shows at the bottom of **every** look, always (owner), not on
  the end slide. It sits on the safe bottom (`max(env(safe-area-inset-bottom),
  12px)`); the caption and the rail sit 38–40px above it, in clean view and
  with details.

### With details

- Caption at the very bottom (16px from the left, clear of the rail): the
  name on one line in serif (21px, ellipsis), then price or "Ask for price",
  tag (Sold out, else Few left, else New) and "· Tap for details". The whole
  caption is one link to the product page.
- A light, short bottom scrim (190px, up to 72% ink; at least 62% behind the
  caption, plus a text shadow).
- The rail, top to bottom (`railItems`): **Share**, **Details** (with details
  only), the WhatsApp button, the **heart** (ZP-507: "Love", or the number from
  3 loves; see `docs/storefront/hearts.md`), the **eye**. The WhatsApp button,
  heart and eye always show; the eye stays at the bottom, so it never moves.
- The WhatsApp button, labelled **WhatsApp** on every look: an enquiry (wa.me link from `buildWhatsAppLink` with the owner's
  enquiry template, via `productEnquiryHref`), or for sold-out
  pieces a restock message (`RESTOCK_TEMPLATE`: "Hi VYRA, please let me know when the
  {product} is back in stock. ({url})", also through `buildWhatsAppLink`).
  No WhatsApp number set: **Visit us** (link to `/visit`) instead. **Share**
  (Web Share API, else copy link; hidden when there is no absolute URL).
  **Details**.
- The photos, the caption and Details are real `<a href>` links to
  `/p/<slug>` (via `sitePath`). ZP-510: a plain tap on any of them opens the
  details sheet instead (below); a middle / modifier click still opens the
  full page in a new tab, and without JavaScript the links work as before.

### Rail: WhatsApp and Call (ZP-510, owner-approved)

- The rail on **every** look, clean view too, top to bottom (`railItems`):
  [Share, Details: with details only], **WhatsApp**, **Call**, the heart, the eye.
- WhatsApp: the official WhatsApp logo (`WhatsAppLogoIcon`, Simple Icons
  "whatsapp" path, CC0) in white on a 50px #25D366 circle with a subtle
  shadow, labelled **WhatsApp** on every look (owner: "Restock" confused people; the
  sold-out message still asks about a restock). No WhatsApp number set: **Visit us** as before.
- Call: a round phone button labelled **Call** (accessible name "Call VYRA"),
  a real `<a href="tel:+…">` from the site settings phone (`telHref`:
  formatting stripped; a leading `+` or the international `00` gives
  E.164 `+<digits>`). Hidden when no phone is set. Tracks `call`
  (`screen: feed`).
- Every "Enquire on WhatsApp" / "Ask about restock" / "Chat on WhatsApp"
  text button (sheet footer, product page bar and inline button, menu) keeps
  the VYRA olive background and uses the white WhatsApp logo as its icon.
- **WhatsApp links open the app on phones**: they stay
  `https://wa.me/<digits>?text=…` (Android app links / iOS universal links
  hand them to the installed app; without it, WhatsApp's web / install page).
  They are plain anchors: no `target="_blank"` (on some Android browsers it
  forces the in-browser page instead of the app) and no `window.open`.

## Feed views: Clean, Info, A/B test (ZP-543, ZP-544)

Website settings → **Feed view** (owner only; `SiteSettings.feedView`, enum
`FeedView`, migration `20261117090000_feed_view_setting`):

- **Clean view** (`CLEAN`, the default): the feed as above, unchanged.
- **Info view** (`INFO`), photo first (ZP-1018, owner-approved prototype
  "Option C"). Each look has a mode (`InfoMode`, `nextInfoMode` in
  `feed-view.ts`, kept per look in `FeedSlide`):
  - **Photo mode**, how every look opens (and what the server renders): the
    whole photo, no panel and no bottom gradient. At the right the same green
    **WhatsApp** button as clean view (sold out: the restock message; no
    WhatsApp number: **Visit us**) and **Call** with a phone
    (`infoPhotoRail`); at the bottom centre a **Show details** pill (44px,
    74% ink fill, so its text is well above 4.5:1 on any photo; the labels
    under the buttons have a heavy text shadow). No heart, share or corners
    button in this mode; the look's `<h2>` is screen-reader only.
  - **Details mode** (after Show details): the panel slides up and fades in
    (`.sf-panel-up`, 260 ms; none with reduced motion): availability tag
    (**In stock** / **Few left** / **Sold out**, `infoAvailability`), the
    name (serif 25px, two lines at most; one line at 22px on short screens,
    the look's `<h2>`), the price (`infoPrice`; every piece is now "Ask for
    price") with the rating, then **Ask price on WhatsApp** (the enquiry link
    and `enquire` event as the rail; sold out: **Ask about restock**; no
    WhatsApp number: **Visit us**, `infoPrimary`) and **View sizes &
    details** (a link to `/p/<slug>`: a plain tap opens the details sheet).
    The buttons are side by side from 400px wide, stacked below; 48px tall
    (44px on short screens). Above the panel at the right: the corners button
    with **Hide details** under it (back to photo mode), then the heart,
    **Share** (with a share URL) and **Call** (with a phone)
    (`infoActions`). The panel sits on a dark gradient (at least 86% ink
    behind its text) down to the bottom edge; the swipe hint stays on top.
  - **Slim line**: the visitor's own sideways move to another photo of the
    same look (swipe or photo arrow; never the tour's, `isVisitorPhotoChange`)
    shrinks the panel to one line: the name (one line), "Ask for price · tap
    for more" (`infoSlimLine`; tapping it brings the full panel back) and a
    round WhatsApp button (Visit us without a number).
  - **Reset**: a look starts in photo mode again once it has left the screen
    (swipe up or down, "You may also like"); a collection switch renders new
    slides. The tour (ZP-516) runs in photo mode (a replay over an open
    panel closes it) and its sideways moves never shrink a panel.
  - **Analytics**: Show details sends `details_show` and Hide details
    `details_hide` (`infoModeTrack`), exactly like clean view's eye, so the
    ranking's `details_show` means "asked for this look's details" in both
    views. The slim line, its tap and the reset send nothing.
  - **Focus**: Show details moves focus to the panel (named by the look's
    name), Hide details back to the pill, the slim line's tap to the panel; a
    shrink while focus is in the panel moves it to the slim line.
  The photo strip, progress bars, photo arrows, top bar, collection pill,
  photo fit (ZP-515), details sheet and pop-up (ZP-518) are unchanged. The
  photo link stays out of the tab order (the pill and the panel are the way in).
- **A/B test** (`AB`): each browser gets one of the two at random, 50/50,
  kept in `localStorage` `vyra:feed:view-ab` (`clean` | `info`) so it keeps
  its view. Storage blocked or not writable: a random view per page load and
  not a test visit. Insights compares the two (ZP-544/546).

**How the view is chosen, with no flash** (`src/lib/storefront/feed-view.ts`,
`src/components/storefront/feed/FeedView.tsx`):

- The storefront layout reads the setting (`getFeedViewMode`, its own cached
  entry with the settings tags and the 60 s backstop: a save shows on the next
  page load, at once on the instance that handled it, within a minute on the
  other) and renders `FeedViewProvider` first. Its inline script (Next.js
  guide "Preventing flash before hydration"; no CSP in `src/proxy.ts` or
  `next.config.ts`) runs while the HTML is parsed and sets
  `<html data-feed-view="clean|info">` before anything is painted, plus
  `data-feed-view-test="1"` only when the view came from the A/B assignment.
  The root `<html>` has `suppressHydrationWarning` for these attributes.
- `?view=clean` or `?view=info` on any storefront URL forces that view for that
  page load (preview): never a test visit, never stored.
- The server renders only the view it knows (a fixed mode or a preview), so
  CLEAN is exactly today's HTML. For A/B it renders both, marked
  `.sf-view-clean` / `.sf-view-info`; `globals.css` shows the one on `<html>`,
  and clean when the script did not run. After hydration the slides keep
  only the view in effect (`useFeedView`).
- Without JavaScript: Clean and Info show their view; A/B shows clean.
- The analytics read `document.documentElement.dataset.feedView` /
  `.feedViewTest` (ZP-544, `docs/storefront/analytics.md`).

## Details sheet (ZP-510)

Tapping **Details** (rail), the **caption** or the **photo** opens a bottom
sheet over the current look instead of navigating; the feed does not move.

- **Content** (details only, no photos): collection label, serif name, price
  or "Ask for price", tag; star summary + review count ("4.7 · 3 reviews") and
  the heart pill ("Love it" / "Loved by N"); colour and size chips (the same
  `ProductEnquiryProvider` / `ProductOptions` the old product page used, so the
  chosen size goes into the WhatsApp message, with the public ref);
  description; "Try it on in store" (`StoreVisitRow`: today's hours, the week,
  address, directions; every missing part hidden, never "TBC"); the first 2
  approved reviews (no review photos) and the VYRA shop rating. ZP-512:
  "See all N reviews" (only when there are more) opens the rest **inside the
  sheet**, 5 at a time ("Show more reviews (k)", `reviewsMore`; the extras
  carry every approved review, at most 100). There is no full-page link any
  more: the product page is gone (owner, ZP-512; see the end of this file).
- **Pinned footer**: **Enquire on WhatsApp** (or **Ask about restock** with
  the restock message for sold-out pieces; **Visit us** without a WhatsApp
  number), **Call** (when a phone is set), **Share** (when there is a share URL).
- **Height**: at most 62% of the visible viewport (CSS `62dvh`, `62vh`
  fallback, and from JS `visualViewport.height × 0.62`, again on resize,
  `sheetMaxHeight`), so the top of the look stays visible; inner scroll;
  light backdrop (18% ink); safe-area bottom padding on the footer. On
  computers it is as wide as the phone-shaped column and sits at its bottom.
- **More**: while content continues below (`sheetHasMore`, 24px slack), a
  bottom fade and a "More: store & reviews ⌄" pill (nudging chevron; still
  with reduced motion). Its text names only the sections that exist
  ("More: store", "More: reviews", else "More"; `morePillText`) and is its
  accessible name. The pill scrolls ~70% of the visible height
  (smooth; an instant jump where a browser does not run smooth scrolling).
  Both hide at the end.
- **Close**: drag the handle row down more than 90px (pointer events, pointer
  capture, `touch-action: none` on the handle; less snaps back), a tap on
  the backdrop (pointerdown and click both on it), ✕, Escape (the dialog's
  `cancel` is taken over), and the browser / Android back button. Focus
  returns to the link that opened it (else the feed).
- **URL and history**: opening pushes `?d=<slug>` (other parameters and the
  `#look-` hash kept; history state `{ vyraSheet: slug }`). The sheet is
  open exactly while the URL has a `d` of a loaded look, so back simply pops
  that entry. Closing from the sheet's own controls calls `history.back()`
  (the feed entry is behind it), so back / forward stay clean. A page
  opened with `?d=<slug>` (shared link, reload) scrolls to (and if needed
  loads through) that look; once the look is loaded it replaces its entry
  with the feed without `d` and pushes the sheet entry (`landingAction`), so
  back closes the sheet instead of leaving the site; when it is our own entry
  (back from the full page) nothing is added. This history work runs from a
  timer, after Next.js has patched `history` (its effect runs after the
  feed's), so the entries carry Next's state and forward / back never
  reload. A `d` for a piece that is not in the feed (unknown, unpublished,
  beyond the load) is removed in place and nothing is pushed; the
  navigation pop-up is held back only while the sheet opens or may open.
  If the push fails, closing replaces the URL (never `history.back()`).
  `replaceState` calls pass only our part of the entry state
  (`customHistoryState`): a state carrying Next's `__NA` makes Next skip its
  router sync.
- **Video**: the look's playing video pauses while its sheet is open and
  resumes when it closes.
- **Short screens** (height ≤ 700px, e.g. 360×580): the rail tightens
  (44px rings, smaller gaps, no text under Call and the eye; their
  aria-labels stay), so it stays below the photo arrows.
- **Semantics**: a native `<dialog>` with `showModal` (the feed behind is
  inert), labelled by the name heading, which takes the focus on open; ✕ is
  "Close details"; Details, the caption, the photo and video links have
  `aria-haspopup="dialog"`. The handle drag reacts to the primary button /
  touch / pen only.
- **Data**: the slide's `FeedItem` fields show at once; the rest
  (description, colours / sizes, ref, availability, the WhatsApp settings,
  top 2 reviews with summary and shop rating, store visit) is the public
  `SheetExtras` DTO from the server action `loadSheetExtrasAction`, fetched
  once per slug per page load (client cache; a failure retries on the next
  open and sends `action_failed` `details_sheet`). The action checks the
  slug and only reads the cached catalogue, reviews index and site
  settings: never the item number, stock, the phone number or review photos.
- **Analytics**: `details_sheet_open` / `details_sheet_close` (`reason`),
  see `docs/storefront/analytics.md`; the rollup counts a sheet open as a
  product open for the funnel and per piece.

## End slide

"You have seen every look in *<collection>*", WEAR DIFFERENT., "Back to the
first look" (scrolls to the top) and "Visit our store". With no published
pieces: "New looks are on their way" and "Visit our store".

## Returning to the same slide

The current slide is kept in the URL hash, `#look-<slug>` (each slide has
that id), written with `history.replaceState` 250 ms after the slide stops
changing (not for every slide crossed: Safari throws after 100 history calls
in 10 seconds; the call is also wrapped in try/catch), and at once when the
visitor leaves the feed (no hash on the first slide). Browser back
to the feed lands on
`/?c=<tab>#look-<slug>`; on mount the feed switches to that tab if needed,
loads through that slug if it is beyond the first page, and jumps there
without animation. A shared `/#look-<slug>` link opens on that look. The
current slide is then read from the scroll position (the browser may have
scrolled to the anchor before hydration, which fires no scroll event).

## Phones and computers

- Phones: the feed fills the screen. The frame (`.sf-feed-frame`) is
  `100dvh` high (`100svh`, then `100vh` where unsupported). Where the result
  is still taller than what is on screen (Samsung Internet, some Android
  Chrome bottom toolbars), `StorefrontFrame` pins it from JS to the visible
  height (`frameHeightFix`: `visualViewport.height`, or `innerHeight` while
  pinch-zoomed; checked on mount and on resize only). The document never scrolls (the feed scrolls inside itself and the page locks
  `html` overflow while mounted), so on iOS the URL bar does not collapse
  and nothing jumps.
- Touch tablets (768px and up, touch as the main pointer, e.g. iPad): the
  feed fills the screen like on a phone, in portrait and landscape; no
  up/down buttons (swipe). In landscape a portrait photo is shown whole in the
  middle over a blurred copy of itself (ZP-515 photo fit), the info panel's
  content keeps to a 640px column in the middle, and the details and
  collection sheets are at most 640px wide.
- Computers (768px and up with a mouse or trackpad, `desk:` variant,
  `(min-width: 768px) and (pointer: fine)`): the same feed in a centred
  phone-shaped column (9:16, viewport height minus 32px) on cream, with
  up/down buttons beside it.
- Scroll snap: `scroll-snap-type: y mandatory` with
  `scroll-snap-stop: always` (one look per flick, wheel or trackpad).
- Keyboard: the feed is focusable (`tabindex=0`, labelled region) and is
  focused on load on computers (fine pointer, md and up) without scrolling.
  Up/Down,
  Page Up/Down, Space (on the feed itself), Home and End move between
  slides. Keys are handled on the feed element only (no global keydown).
- `prefers-reduced-motion`: every programmatic scroll is instant.
- "Swipe up for the next look" shows on every look (see Clean view).

## Header and footer

The landing page has no site header or footer. `StorefrontFrame`
(`src/app/site/layout.tsx`) drops them when `useSelectedLayoutSegment()` is
null and the pathname is a home path (`/site` or `/`). It is decided from the
router tree on the server and the client alike, so there is no flash. Every
other storefront page, including the 404, keeps the header and footer. The
menu button in the feed opens the same storefront menu (`ShellMenuDialog`).

## Accessibility

The top bar (menu, wordmark, collection pill) comes before the feed in DOM
and tab order, and is drawn on top. Each slide is an `<article>` labelled by
its name (not a landmark), with "Look n of N" for screen readers; the end and
loading slides are labelled groups. Photo links fall back to "<name>, photo
n of N" when a photo has no alt text. Over the cream end slide (also with no
pieces at all) the overlay turns ink. The wordmark is
the page's `<h1>`. The eye button uses `aria-pressed`; the current
collection row uses `aria-current`. All controls are real links/buttons with the storefront focus
ring. Small text on the photo sits on at least 60% ink (the caption on the
bottom scrim, the pill on the top scrim plus its own tint), so cream text
stays at least 4.5:1 on light photos.

## Performance and SEO

- With a video first, its poster `<img>` takes the first photo's place
  (eager, and `fetchpriority="high"` on slide 1: the LCP), and the video
  itself is `preload="none"` in the server HTML.
- The first slide's first photo is eager with `fetchpriority="high"`; the
  second slide's first photo is eager (normal priority), ready for the first
  flick; every other photo is `loading="lazy"`.
- Real `<a href>` links to each piece's `/p/<slug>` are in the server HTML
  (a plain tap opens the details sheet instead).
- The page stays `noindex` and takes its title from the layout template.

## Details card content (ZP-513)

The sheet's body, top to bottom (the owner-approved prototype); every part
with no data is left out with no gap:

- **Price row**: price or "Ask for price", tag, and the heart pill on the
  right. Under it the rating ("★★★★☆ 4.7 · 3 reviews", a button that scrolls
  to the reviews) and the **social line** (`socialLine`): "Loved by N · X
  people asked about it this week", real numbers only, each part from 3.
  *Asked* = distinct visits with `whatsapp_enquire` or `restock_request` for
  the piece in the last 7 analytics days (today + 6, Harare) that were also
  shown the piece in the window (a `look_view` or `details_sheet_open` for
  it; once per visit), one grouped query over the raw events on the
  `(day, type)` index (`src/lib/storefront/asked-query.ts`), cached 5 minutes
  for everyone (`asked.ts`). The DTO only gets the number, and only from 3
  (below that it is 0 on the server). Residual risk: a script can still send
  a view and then an enquiry from many visits (the event endpoint is
  anonymous and rate-limited, not authenticated); it is a nicety, never money.
- **Colour · Size** (`colourSizeLabel`): a colour picker only with more than
  one colour, else "Colour: Olive · Size"; the size chips (the chosen size and
  colour go into the WhatsApp message; a piece's only colour goes in too,
  without a picker, `chosenColour`); "Size guide" opens an inline table
  ("Body measurements in cm") of the piece's sizes from its own chart, else
  the default chart (`chartForSizes`); hidden without a chart. The fit note
  under the chips. `size_guide_open` is tracked when it opens.
- **How to buy** (`howToBuy`, a `<ul aria-label="How to buy">`): Reserve on
  WhatsApp – "We hold it for {holdHours} h" (no sub-line until the owner sets
  the hours; default none) (sold out: Ask about restock –
  "We message you when it's back"; only with a WhatsApp number); Pay in store
  – payment methods; Collect in store – today's hours. Cells without data are
  hidden; the strip hides when all are empty.
- **Description** on 2 lines with "More · fabric & care" (or "More" for a long
  text, `descriptionToggle`); open shows the full text and Fabric / Care.
- **Try it on** in one line: "Try it on: open today 09:00–17:30" and
  **Directions** (Google Maps; `directions` tracked).
- **You may also like** ("Available now" on a sold-out piece): up to 4
  published, in-stock pieces with a photo, never the current one; same
  collection first, then the rest; the feed's ranking order inside each group
  (`pickAlsoLike` over the feed order). Small photo (104×132, object-position
  50% 20%), name, price. A tap **closes the sheet** (close reason
  `also_like`) and takes the shopper to that piece's look in the feed, full
  screen on its first photo: a smooth scroll when it is loaded in the current
  collection, else New in (switch, or load through it, like the `#look-`
  restore). The URL becomes `#look-<slug>` (no `?d=`), focus moves to that
  slide, and `also_like_open { slug, to }` is tracked. The feed continues
  normally from there.
- **Reviews**: two, then "See all N reviews" / "Show more reviews" (5 at a
  time) in place.
- The 62% height, the "More" pill (its words name the sections present:
  store = How to buy / Try it on, reviews) and the footer (WhatsApp, Call,
  Share) are unchanged.

Data: product fields `fitNote` (≤ 160), `fabric` (≤ 80), `care` (≤ 80),
`sizeChart` (JSON rows `{ size, bust, waist, hips }`, ≤ 12 rows, validated by
`parseSizeChart`) in the product's Website panel (the chart as one row per
line: `S | 86–90 | 68–72 | 94–98`; a line with more than 4 parts or no
measurement at all is refused, naming the line); site settings `holdHours` (default none,
1–168, empty hides), `paymentMethods` (≤ 80), `defaultSizeChart` in Website
settings ("Details card: how to buy and size guide"). Migration
`20261109090000_details_card`. The public product DTO adds `fit`, `fabric`,
`care`, `sizeChart` (the key is `fit`, not `fitNote`: nothing public may look
like the private `notes`); public settings add `buying`.

## /p/<slug>: the feed on that look (ZP-512)

The separate product page is gone (owner: "it is redundant"). `/p/<slug>`
(`/site/p/<slug>` on UAT; the storefront host's clean path) is still the
piece's URL (Share, the WhatsApp message, collection / shop cards, Google),
but it renders the **flip feed on that look with its details sheet open**,
exactly like `/?d=<slug>`:

- The server loads New in through that look (`loadFeed` with `through`; a
  look further down than one load reaches is put first, `withLandingItem`)
  and renders `FlipFeed` with `landing={ slug, mode: "product" }`. The sheet
  is held open from the first render (its content is in the server HTML
  inside the closed `<dialog>`) and opens as a modal on hydration; the feed
  starts on that look.
- After hydration (from a timer, after Next.js patched `history`) the URL
  becomes the feed's: the /p entry is replaced by `<home>#look-<slug>` and
  `<home>?d=<slug>#look-<slug>` is pushed (`productLandingHistory`; campaign
  parameters kept, `preview` / an old `d` dropped). Closing (✕, drag,
  backdrop, Escape, back) leaves the visitor on that look in the feed; back
  once more leaves as from any page. The first open sends
  `details_sheet_open` with `from: "shared"`. The tab title stays the
  piece's until the next navigation.
- The full-screen frame (no header / footer): the home page from the first
  render (`isFeedFrame`), and any other page because it renders the feed: the
  feed's root carries `data-feed-page` (`FEED_PAGE_ATTR`) and
  `.sf-page:has([data-feed-page])` (globals.css) turns the page frame into the
  feed frame and hides the header and footer, in the server HTML too. A
  /p/<unknown> 404 has no feed, so it keeps them (review: the route segment
  alone never decides it). When the address becomes the feed URL, the tab
  title becomes the feed's (`FEED_DOCUMENT_TITLE`).
- **Per-piece server render** (`generateMetadata`): title, description,
  canonical `/p/<slug>`, Open Graph and Twitter title / description / image
  (the primary photo, absolute URL: WhatsApp / Instagram previews), and
  JSON-LD Product with AggregateRating only when the piece has approved
  reviews (`productReviewsJsonLd`). The name, collection, price and
  description are also in an sr-only summary in the HTML.
- Unknown / unpublished slug without a valid preview token: 404 as before;
  an old slug: 308 to the current one (`decideProductRoute`).
- **Owner preview** (`/p/<slug>?preview=<token>`, unpublished): the feed with
  just that look (`mode: "preview"`), its sheet open with details rendered by
  the server (`buildSheetExtras`, passed in as `extras`; the sheet's action
  only knows published pieces), no heart, no Share, a slim "Preview, not
  public" strip (taps go through to the top bar), and the URL untouched (no
  history writes; closing just closes). noindex / no-referrer /
  `private, no-store` and the enquiry links as before (they only work once
  the piece is published).
- Removed with the page: `ProductView`, `ProductTopBar` + `back-target`,
  `NavMemory`, `ProductTracking` (`product_open` is no longer sent),
  `ProductBottomBar`, `RelatedRow` + `related.ts`, `ShareButton`,
  `ProductReviews` / `ReviewList` / `ShopRatingBox`, `ProductEnquiryButton`,
  the header's product-top-bar rule. Kept: `ProductEnquiry` (provider,
  chips), `StoreVisitRow`, `useShare`, `LoveButton`, `Gallery` /
  `GalleryVideo` (the /site/preview component gallery), the public data
  layer's `listRelatedProducts`. (ZP-513 / ZP-514 later removed
  `StoreVisitRow`, `Gallery` / `GalleryVideo` and /site/preview.)

## One view (ZP-514)

Owner: fold the duplicate pages into the feed and keep their addresses.
Every storefront address now shows the feed (or, for three pages, a simple
page):

| Address | Feed state (`routeLanding`) | After hydration (`oneViewHistory`) |
| --- | --- | --- |
| `/`, `/?c=<slug>` | as before | as before |
| `/shop`, `/new` | New in | `/` |
| `/collections` | New in + collections sheet | `/` behind, `/?o=collections` on top |
| `/collections/<slug>` | that collection (404 when unknown, unpublished or without published looks) | `/?c=<slug>` |
| `/about` | New in + menu on About VYRA | `/` behind, `/?o=about` on top |
| `/visit` | New in + menu on Visit us | `/` behind, `/?o=visit` on top |
| `/p/<slug>` | that look + details sheet (ZP-512) | `/` + `#look-` behind, `?d=` on top |
| `/privacy`, `/review/<token>`, 404 | simple page with a top bar (wordmark + "Back to the looks") | – |

(`/site/…` on UAT.) `/site/preview` is gone (404).

- **Server**: each folded page renders `FeedRoute` (the landing page's
  cached reads + `FlipFeed` with `route={{ overlay }}`) and keeps its own
  metadata (`routeMetadata`: title, description, canonical = its address,
  Open Graph / Twitter; `/collections/<slug>` with the collection's
  picture); `/visit` keeps the LocalBusiness JSON-LD.
- **Overlays by address** (`?o=collections|about|visit`, `overlayFromSearch`),
  like the details sheet's `?d=`: the URL says which overlay is open (the
  collections sheet, or the menu with that section expanded). The landing
  writes the feed URL and pushes the overlay entry from a timer, after
  Next.js patched history (`overlayHistoryState` marker; a reloaded `/?o=…`
  gets the same treatment unless it is our own entry). Closing the menu or
  sheet pops that entry (or removes `o` in place when nothing is behind);
  browser back closes it; the feed stays. Opening the menu or the sheet from
  the feed's own buttons writes no URL, as before.
- **Review fixes**:
  - **Following a menu link** while the menu came from `?o=` (F1): the
    dialog closes, `o` is dropped with `replaceState` (Next.js's `__NA`
    kept, `customHistoryState`) and the Link's own push wins; only the close
    controls and Escape pop our entry with `history.back()`
    (`overlayClose({ cause, entryBehind })`). So /visit → Dresses lands on
    `/?c=dresses` and /about → How to use VYRA opens the guide.
  - **Section focus** (F2): `?o=about` / `?o=visit` scroll that section's
    disclosure button (`data-menu-section`) into view and focus it; every
    landing re-expands it (the menu content is keyed on the landing), even
    when it was collapsed before.
  - **Guide wins** (F3): `?guide=1` with `o` opens only the guide and drops `o`.
  - **No placeholders in metadata** (F4): the LocalBusiness `telephone` and
    the About description go through `meaningfulText` ("TBC" is left out).
  - **Empty collection** (F5): a published collection with no published
    looks is a 404, like a hidden one.
  - The shell model's fallback nav lists only what remains (New in, the
    collections as `?c=`, About, Visit us, Privacy); `footerColumns` and the
    `.sf-card*` CSS are gone.
- **"Visit us" links inside the feed** (the rail without WhatsApp, the end
  slide, the details card's footer) open the menu on Visit us (`?o=visit`)
  instead of loading /visit (from the details card: the sheet closes first);
  `visit_us` is tracked once.
- **Frame**: the feed marks itself (`data-feed-page`), so every folded page
  gets the full-screen feed frame and its 404 keeps the simple top bar. The
  site has no header navigation and no footer any more; the menu holds the
  collections, About, Visit us, the guide, WhatsApp, the shop rating and the
  socials.
- **Removed**: `src/components/storefront/home/*`, `collection/*`, `info/*`,
  `Header`, `Footer`, `ProductCard`, `CategoryTile`, `ColourBlock`,
  `FilterBar`, `Gallery`, `GalleryVideo`, `Hero`, `LookbookImage` and the
  lookbook manifest, `SectionHeader`, `TrustStrip`, `EnquiryButton`, the card
  helpers in `product.ts`, `listing-page.ts`, `listing-query.ts`, the menu's
  `aboutExcerpt`, `/site/preview` (page, art route, gate, preview data), and
  their tests. The UAT deploy no longer passes `GRACE_STOREFRONT_PREVIEW`.
- **Sitemap**: there is none yet (no `app/sitemap.ts`); when ZP-492 adds it,
  list the landing page, `/collections/<slug>`, `/p/<slug>`, `/about`,
  `/visit` and `/privacy`.
