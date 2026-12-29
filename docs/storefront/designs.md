# Website designs (ZP-1673)

A website of a Vyra Start business has one of two designs (`Website.design`, `brand.design`). Grace Shop (VYRA) has no
such setting and stays on the feed. The design is separate from what the website sells (`sells`), which only chooses words.

| Design | What a customer sees |
|---|---|
| `IMMERSIVE` (default) | The full-screen feed on every address (`docs/storefront/feed.md`). |
| `TECHNOLOGY` | Ordinary pages: a header with search and the customer's list, a front page, grids with filters, and a page for each product. |

The migration `20261230060000_website_design` puts websites that sell other products on `TECHNOLOGY`; so does
`server/new-shop.ts` for new ones. The owner changes it under the website's details (`DesignPicker.tsx`). Nothing else changes with it.

## Technology

- Pages: `src/app/site/**/page.tsx` asks `isTechnology(currentBrand())` and renders `src/components/storefront/catalogue/**`.
  `/shop`, `/new`, `/collections/<slug>` and `/search` are the same grid (`ProductsPage`) over different products.
- What they show is worked out in `src/lib/storefront/technology.ts` (pure): category tiles, brand links, newest, the
  versions of a model (same brand and model, other memory, storage or condition) and similar products (same category, nearest price).
- All of it comes from the cached catalogue of the website being served, as the feed does.
- Links from the other design still work: `/?d=<slug>` goes to the product and `/?c=<slug>` to the category.
- `[data-design="technology"]` in `globals.css` gives shared parts (menu, list, privacy) plain letters and soft corners.
- Values used by server components must not live in a `"use client"` file: keep them in `catalogue/look.ts`.
- Counted: `product_open` (`shared` or `shop`), `look_view`, `photo_view`, `gallery_zoom`, `whatsapp_enquire`, `share`, `call`. No hearts and no viewing time.

## Not built

The Classic design, a preview of a design before it is saved, saved versions to go back to, and which plan includes which design.
