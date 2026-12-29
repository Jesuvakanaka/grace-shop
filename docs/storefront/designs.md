# Website designs (ZP-1673)

A website of a Vyra Start business has one of three designs (`Website.design`, `brand.design`). Grace Shop (VYRA) has no
such setting and stays on the feed. The design is separate from what the website sells (`sells`), which only chooses words.

| Design | What a customer sees |
|---|---|
| `IMMERSIVE` (default) | The full-screen feed on every address (`docs/storefront/feed.md`). |
| `TECHNOLOGY` | Ordinary pages: a header with search and the customer's list, a front page, grids with filters, and a page for each product. |
| `CLASSIC` | The same ordinary pages for things chosen by eye: the newest product large at the top, tall photos, serif titles, the shop's name in the middle. |

The migration `20261230060000_website_design` puts websites that sell other products on `TECHNOLOGY`; so does
`server/new-shop.ts` for new ones. The owner changes it under the website's details (`DesignPicker.tsx`). Nothing else changes with it.

## The designs with ordinary pages

- Pages: `src/app/site/**/page.tsx` asks `hasPages(currentBrand())` (Technology and Classic) and renders `src/components/storefront/catalogue/**`.
  `/shop`, `/new`, `/collections/<slug>` and `/search` are the same grid (`ProductsPage`) over different products.
- What they show is worked out in `src/lib/storefront/technology.ts` (pure): category tiles, brand links, newest, the
  versions of a model (same brand and model, other memory, storage or condition) and similar products (same category, nearest price).
- All of it comes from the cached catalogue of the website being served, as the feed does.
- Links from the other design still work: `/?d=<slug>` goes to the product and `/?c=<slug>` to the category.
- `[data-design="technology"]` in `globals.css` gives shared parts (menu, list, privacy) plain letters and soft corners.
- Classic changes only `CatalogueHome` (`Cover`, order of the parts), `CatalogueHeader`, the shape of the photos and `--font-head`, the letters of titles.
  The migration `20261230140000_classic_design` adds its name. No website starts on it; an owner chooses it.
- Values used by server components must not live in a `"use client"` file: keep them in `catalogue/look.ts`.
- Counted: `product_open` (`shared` or `shop`), `look_view`, `photo_view`, `gallery_zoom`, `whatsapp_enquire`, `share`, `call`. No hearts and no viewing time.

## Trying a design before saving it

"See it with your products" in the website's details opens the real website in the chosen design and colours. Nothing is saved.

- `POST /api/website/sites/<id>/look` (owner only) signs the look for that website for 30 minutes (`src/lib/websites/look.ts`).
- The server in front of the app (`lookFor` in `server/vyra.ts` and the test copy) turns `/?look=<token>` into a cookie of that
  website the page cannot read, and goes to `/`. With a valid cookie it hands the app the brand in that look (`brand.trying`).
  `/?look=off` ends it. Data addresses (`/api/...`) never get a look, as their answers may be kept for other visitors.
- The brand is never read from a kept answer (`getPublicSiteSettings`), so a customer cannot be given the owner's look.
- While trying, visits are not counted and the advertising pixel is off. `LookNote` says "Only you see this".
- A changed name, logo or number is not part of it.

## Not built

Saved versions to go back to, and which plan includes which design.
