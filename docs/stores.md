# Stores (multi-store hosting)

One deployment, one database, many stores. LIVE stores' pieces appear together on the main VYRA page.

The main store (`GRACE_SHOP_KEY`, default `vyra`) keeps the whole back office. Every other store is
**catalogue-only**: its own pieces and photos, stock, website and marketing hub. It has no sales, refunds, cash,
expenses, debtors, creditors, day closing, imports or reports. The admin menus hide those pages, and their APIs refuse a
catalogue-only sign-in (403). The lists are in `src/lib/store-features.ts`.

## Addresses

| Address (storefront host) | What it shows |
| --- | --- |
| `/` | The main VYRA page: pieces from every LIVE store, with a chip per store. |
| `/<store>` | That store's home page. `/<store>/shop`, `/<store>/p/<slug>`, `/<store>/visit` and so on, as before. |
| `/shop`, `/p/<slug>`, ... (old single-shop links) | 308 redirect to the same page in the default store (`GRACE_SHOP_KEY`, default `vyra`). |

On the admin host the same pages are under `/site/<store>/...`, and DRAFT stores can be previewed there.
`src/lib/host-routing.ts` makes these decisions and `src/proxy.ts` applies them.

Store names (keys) are lower-case letters, digits and dashes. Names that clash with site sections or admin pages are
reserved (`RESERVED_STORE_KEYS` in `src/lib/host-routing.ts`).

## Statuses

- **DRAFT**: new stores start here. Hidden from the public, previewable on the admin host.
- **LIVE**: public at `/<store>` and on the main page. Scheduled jobs (marketing, analytics rollup, ranking) run for it.
- **PAUSED**: hidden from the public. Data is kept.

## How a request knows its store

1. The proxy reads the store from the address and sets the `x-grace-store` request header. A copy sent by the browser is
   always removed first. Public APIs (`/api/public/**`, public images and videos) take `?store=`, then the Referer
   on the same host, then the default store.
2. Signed-in admin requests use the store in the sign-in token (`authorize()` in `src/lib/api-auth.ts`).
3. `resolveShopKey()` (`src/lib/shop-key.ts`) returns the store. Inside Next it fails closed when no store is known.
   Scripts use `runAsShop(store, fn)`; without it they fall back to `GRACE_SHOP_KEY`.
4. The Prisma client in `src/lib/db.ts` adds `shopKey` to every read and write of a store-owned table, including nested
   creates and upserts. `Store`, `StoreMember` and `User` are shared across stores.

Cached storefront data is cached per store (`cachePerStore` in `src/lib/storefront/store-cache.ts`).

## People and roles

- A person signs in to one store at a time and can switch store from the sidebar. Their role (OWNER or STAFF) is per
  store (`StoreMember`).
- A **platform admin** (`User.platformAdmin`) sees the **Stores** screen: create stores, change status, and add or
  remove people. Existing owners became platform admins in the migration.
- The last owner of a store cannot be removed.

## Data migration

`prisma/migrations/20261211010000_multi_store` adds `shopKey` (default `vyra`) to every store-owned table, makes
item numbers, slugs, cash dates and closing dates unique per store, turns the single-row settings tables into one row
per store, creates the `vyra` store (LIVE) and gives every existing person a membership with their old role.
Nothing is lost: all existing data becomes the `vyra` store.

## Known limits

- Removing someone from a store takes effect when their current sign-in expires (up to 24 hours).
- Public analytics and loves find their store from the Referer or `?store=`. A browser that sends no Referer counts
  toward the default store.
- Marketing (Meta, feeds, emails) runs per store. There is no marketing for the main page as a whole yet.
- Stores are addressed by path. Subdomains (`<store>.example.com`) are not wired up.
