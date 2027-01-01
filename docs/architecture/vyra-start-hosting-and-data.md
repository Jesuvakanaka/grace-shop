# Vyra Start: hosting and where data is kept (ZP-975)

Status: hosting approved by the owner on 29 December 2026 (about $72 a month). The lasting server is written and tested on one
machine; it is not running yet. Merging, and applying the migrations to Grace Shop's databases, still wait for approval.

- `server/vyra.ts` is the server, `server/directory.ts` checks its list of businesses, and `new-database.ts`, `migrate.ts` and
  `new-shop.ts` prepare the databases. Test: `experiments/vs11-isolation/vyra-server.test.ts`.
- `deploy/vyra/setup.sh` is run once by the project's owner. `.github/workflows/deploy-vyra.yml` then releases when
  `deploy/vyra/RELEASE` changes.
- The server's login can read its businesses' database logins but not the one that makes databases, and nothing of Grace Shop.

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

- `real-app.test.ts`: two businesses and three websites on the real build, 48 checks on isolation, branding, the owner's
  screens and adding a product.
- `scale-check.ts`: with 30 businesses, one was damaged and restored from its own backup in 1.2 s; all 71 tables and 7 photos
  matched, and the other business did not change. An empty business database is about 11 MB.
- `server/backup.ts` saves one business and brings it back, tested on the real server program: docs/deployment/vyra-backup.md.
- Connections, 30 December: 20 busy shops on two copies of the server, 3 connections each, went past Postgres's 100, and about one
  request in six failed. With 2 each nothing failed and it was no slower (100 visitors at once, about 20 visits a second).
  So each shop has 2 on each server. A database login that carries another number stops the server and the release (an independent
  review found on ad969ef that a login with 3 was kept while the check counted 2). `server/migrate.ts` stops a release, before it
  changes anything, unless the database server allows: shops x 2 connections x 2 servers x 2 (old and new servers during a release)
  + 10. That is 11 shops with a limit of 100 and 23 with the 200 that `setup.sh` asks for. After that: a higher limit with more
  memory, a second database server (they are counted apart), or a pooler. Tried with four copies of the server on a limit of 100:
  20 shops failed about 1 request in 4, 11 shops failed none and used 88. The guard was tried on a real small Postgres: 3 shops are
  refused at a limit of 33 with no table made, and go through at 34.
- Connections that Vyra's own commands take, 1 January 2027 (checkpoint 24, measured with four made-up businesses):
  a payment command looks in every business's database and, while it works, keeps one connection open at each other
  business and two at its own: N + 1 for N businesses (5 for four; it was 9 before 1 January, two at each). The nightly
  work goes through the businesses one after the other: one for its turn and up to two for the work, at one business
  at a time. **The count above leaves 10 spare for everything else. One payment command alone needs 12 with 11
  businesses and 24 with 23, so the spare 10 is too small for it when the websites are busy.** Not changed here (it
  changes how many businesses fit, which is a capacity decision): either the spare grows with the number of
  businesses, or payment commands read the other businesses a few at a time. Tried with a login that allows one
  connection at one other business: the payment is not counted and says that business could not be read; with two it
  is counted (`payment-held`, "no room left"). A whole server that is full was not tried.
- Load, 30 December (`experiments/vs11-isolation/load/`): 20 shops, 40 websites, 250 products each, one core, small drawn photos. A
  visit is 3 pages and 6 photos. Before: 3 visits a second and 999 MB, of the 1 GB the server has on Google. After three changes:
  about 10 to 12 visits a second and 560 MB. The changes: one small read decides if a photo may be shown, a page unpacks the kept
  catalogue once, and memory is limited (`MALLOC_ARENA_MAX`, `--max-old-space-size`). 100 people browsing with pauses: half the pages
  came within 0.2 s; when all 100 arrived in the same moment, the slowest twentieth took up to 2.4 s, and photos up to 6 s.
  Not measured: Google itself, real photos (the first time each size is made costs far more), and orders or AI work at the same time.
- Migrations run per database, about 1.4 s each when there is nothing to do. Releases need a loop that stops and reports
  on the first failure.

## Other options

| Option | Why not now |
| --- | --- |
| One database with a business id on every row | One missed filter shows a shop another shop's data; one business cannot be restored alone. Tried 11 December and undone the next day. |
| A server per business | About $65 a month each before the first sale, and every release is repeated per customer. Kept for a customer who needs it. |
| Website details in the central directory | Couples every shop page to one shared database, and a restored shop would not match its websites. |

## Not settled

- Compared on 30 December, with the numbers and what is still missing: `vyra-start-decision.md` (Medusa 2 + Mercur, hosts, recovery, forecast),
  `vyra-hosting-costs.xlsx` and `vyra-start-integration.md`.
- The release has not run on Google yet, so bringing one business back from Google's own backups is written down but not tried.
- Scheduled jobs, scripts and AI or Meta keys still work for one business per server (ZP-1666).
- One program holds every database login, so a break-in to the program itself would reach every business.
- Behaviour under real load.
