# Vyra Start: hosting and where data is kept (ZP-975)

Status: proposed, 29 December 2026. The split of data was already decided (VS10; confirmed 27 December). Spending money on
hosting, and applying the migration to any shared database, wait for the owner's approval.

## Decision

1. One codebase and one build, `GRACE_MULTI_BUSINESS=true`, serve every business. Off by default: Grace Shop is unchanged.
2. Each business has its own Postgres database and its own private photo store. No table carries a business id.
3. A business's websites are rows in its own database: `Website` and `WebsiteOffer` (migration
   `20261229120000_business_websites`, additive only). Stock stays one count on `Product`.
4. Addresses, and which business each belongs to, are in a small central directory (ZP-979), never in the shop's database.
   A request on an unknown address gets 404.
5. Start with one app service and one dedicated-core database server in Johannesburg, holding one database per business.
   Move a business to its own server only when its size or its contract needs it: it is a dump, a restore and a new address
   for its database in the directory.

## Evidence (one machine, made-up data)

- `real-app.test.ts`: two businesses and three websites on the real build, 44 checks on isolation, branding, the owner's
  screens and adding a product.
- `scale-check.ts`: with 30 businesses, one was damaged and restored from its own backup in 1.2 s; all 71 tables and 7 photos
  matched, and the other business did not change. An empty business database is about 11 MB.
- 30 databases read at once: 3 connections each used 90 of Postgres's 100; 1 each used 30 and was no slower. So: one
  connection per business per app copy, and a connection pooler before about 50 active businesses.
- Migrations run per database, about 1.4 s each when there is nothing to do. Releases need a loop that stops and reports
  on the first failure.

## Other options

| Option | Why not now |
| --- | --- |
| One database with a business id on every row | One missed filter shows a shop another shop's data; one business cannot be restored alone. Tried 11 December and undone the next day. |
| A server per business | About $65 a month each before the first sale, and every release is repeated per customer. Kept for a customer who needs it. |
| Website details in the central directory | Couples every shop page to one shared database, and a restored shop would not match its websites. |

## Not settled

- Medusa 2 + Mercur has not been compared by a working test. Nothing here depends on it.
- Google against other hosts (ZP-976) and the pilot cost sheet (ZP-1671). Cost estimate: see the plan linked from ZP-975.
- A production start command: Next's `standalone` output does not run a custom server.
- Scheduled jobs, scripts and AI or Meta keys still work for one business per server (ZP-1666).
- One program holds every database login, so a break-in to the program itself would reach every business.
- Behaviour under real load.
