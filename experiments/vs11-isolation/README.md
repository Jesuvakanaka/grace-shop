# Two-site demo (ZP-975)

A throwaway demo with made-up shops. It tests one idea from the VS11 plan: one program for every shop, with a separate
database, database login and photo folder for each business. `experiments/` is left out of the Grace Shop image and CI does
not run these tests. There are two parts: a small demo site (`app.ts`), and the real Grace Shop build serving two
businesses (`real-*.ts`, described below). The schema and migrations do not change.

- **Business A** has two sites, `a1.localhost` (fashion) and `a2.localhost` (electronics), with one catalogue and one stock count.
- **Business B** has one site, `b1.localhost`. Its record ids, item numbers and one photo match A's on purpose.

## Run it

Needs `npm install`, Postgres 16 on this machine, and a login that can create databases and roles. The default is the CI
login; set `VS11_ADMIN_URL` for another. It refuses any host other than this machine.

```sh
node --import tsx --test experiments/vs11-isolation/isolation.test.ts   # sets up, checks, cleans up (about 8 s)

npx tsx experiments/vs11-isolation/run.ts setup    # to look at it in a browser
npx tsx experiments/vs11-isolation/run.ts serve    # prints the addresses and the sign-in cookies
npx tsx experiments/vs11-isolation/run.ts clean    # removes everything it made
```

The tests and the browser demo use the same databases (`vs11_spike_*`), so do not run both at once. Setup and clean drop
only those databases and logins, and `.data/vs11-isolation`.

## How it keeps shops apart

1. The address a request arrives on is looked up in a small control database. Unknown address: 404, never a default shop.
2. The address decides the business. A person's role in that business is read again on every request and when a queued job runs.
3. Each business has its own database and login. Postgres refuses B's login on A's database.
4. Photos come from the business's own folder, and only if a live listing on that site uses them.
5. Site name, WhatsApp number, title, price, photo and live or withdrawn belong to the site. Stock belongs to the business.

It reuses the app's own migrations, photo processing, address clean-up and WhatsApp link builder.

## The real Grace Shop for two businesses

`real-server.ts` runs the real build for two made-up businesses, chosen by address. Business A has two websites
(`a.localhost` for fashion, `a2.localhost` for electronics) and one back office; business B has one website. It sets `GRACE_MULTI_BUSINESS=true`
and puts the business in `src/lib/business-context.ts` for each request. The database, photo and video folders, sign-in
and link keys, saved pages, shop calendar and addresses then follow that business. Work with no business set stops with
an error. With the setting unset, which is the default, the app runs as one shop as before.

Each business and website has a name, tagline and logo (`src/lib/brand.ts`), shown instead of VYRA's. A website lists only
the products it offers, with its own titles, prices, photos and contact numbers (`src/lib/storefront/site-offers.ts`). Stock
stays one count.

The owner sets all this from a phone at **Website > Your websites** (`src/app/(admin)/website/sites`, `src/lib/websites`):
each website's name, short line, logo, WhatsApp number and what it sells (which picks the shop's words), and for each
product whether it shows, its name, price and photos. **Add product** (`website/add`, `src/lib/websites/add-product.ts`)
saves a new product, its photos and its opening stock, and puts it on the chosen websites, all or nothing. The same
product sent twice on a bad connection is saved once. **Change product** (`website/products/[id]`, `edit-product.ts`) is the
same form: a website follows the product until it is given a name, price or photos of its own. Neither asks for RMB or wholesale.

**Electronics (ZP-1673)**: the owner may record brand, model, memory, storage, condition, warranty and what is in the box
(`Product.specs`, `src/lib/storefront-model/specs.ts`; never guessed). A website that does not sell fashion has `/search`
(`src/lib/storefront/search.ts`): words, those filters, price and order, all in the address. Each version of a phone is its own
product with its own stock; its name gains the memory and storage when it does not say them. Side-by-side comparison is deferred.

These details are kept in the business's own database, in the app's tables `Website` and `WebsiteOffer` (migration
`20261229120000_business_websites`, `src/lib/websites/store.ts`). The address of each website is not there: the server
supplies it, here from `real-fixture.ts`. The tables are empty and unused on a single-shop server, whose menu does not show
these screens and whose addresses for them answer 404. The decision is in `docs/architecture/vyra-start-hosting-and-data.md`.

It needs a finished build made with the same setting, or the back office keeps VYRA's name, and the settings that build uses
(see `.github/workflows/checks.yml`):

```sh
GRACE_MULTI_BUSINESS=true npx next build
node --import tsx --test experiments/vs11-isolation/real-app.test.ts   # 48 checks, about 100 s; one waits 62 s
```

## Repeating the evidence

- `evidence.sh <folder>`: checks out the reviewed commits, each clean and on a new empty database, builds them and keeps all output.
- `recovery.ts`: brings one damaged shop back from a copy of the whole database server, and moves one shop to its own server.

## The whole first visit (`rehearsal.ts`, ZP-1675)

A program does what an owner, two helpers, a customer and Vyra do, on 360 px screens, with the real server and Vyra's own scripts:
22 steps from an empty database to two open websites, bills with made-up payments, daily work, AI photos (samples), help, a late payment and stopping. It saves a
picture of each screen to look at. Its browser reaches this machine only, so no message can leave.

```sh
GRACE_MULTI_BUSINESS=true npx next build
npx tsx experiments/vs11-isolation/rehearsal.ts /tmp/rehearsal   # about 90 s; PLAYWRIGHT_CHROMIUM_PATH when Chromium is elsewhere
```

Its minutes are a computer's. They do not show that an owner can do it in 15 minutes; only a person on their own phone can.

## What it does not show

- A preview of a website before saving, a description, address or opening hours per website, or adding a website or its address.
- Protection when two people edit the same thing at once: the last save wins.
- Each shop's own colours, or side-by-side comparison of electronics.
- The Marketing and AI Studio texts, which still name VYRA.
- Visitor reports, reviews and videos per website. They are per business.
- Scheduled jobs and scripts, which still use the one database in `DATABASE_URL`.
- Separate AI and Meta accounts for each business. Those keys are still per server.
- A production way to start the server: Next's `standalone` output does not support a custom server.
- A sign-in screen, invitations, sign-out, rate limits, real addresses or HTTPS.
- Videos, analytics, marketing, AI Studio, credits, subscriptions or payments.
- Behaviour under real load. `scale-check.ts` measures many databases and the restore of one business, on one machine.
- Cloud photo storage. Folders are kept apart by the program, not by separate cloud permissions.
- The Medusa 2 + Mercur and shared-versus-dedicated hosting comparisons that ZP-975 also asks for.
- One program holds every business's database login, so a break-in to the program itself would reach all of them.

## A copy on Google Cloud that can be opened from a phone (`cloud/`)

`.github/workflows/deploy-vyra-demo.yml` builds one image with the app, its own small database and made-up products, and runs it
as the Cloud Run service `grace-shop-vyra-demo`. It starts only when `cloud/RELEASE` changes on this branch.

- It never touches `grace-shop-uat`, the shared Cloud SQL server, the UAT photos or any secret. No AI, posting or payment key is set.
- Nothing is kept: the container stops when nobody visits, and starts again with the data it was built with. One container at most.
- Names in front of the service's address choose the website: `style---`, `tech---` and `office---` (Cloud Run traffic tags).
- The owner's password is not in the repository; `cloud/owner.hash` only checks it. To change it, replace the hash and release again.
- WhatsApp numbers are ones kept for films and examples. The owner can put a real one in under Website.
- It runs with the UAT service's identity, the only one the deploy login may use. A real Vyra service needs its own identity.
- `cloud/check.cjs` opens it as a customer and, given `VYRA_DEMO_PASSWORD`, as the owner.
