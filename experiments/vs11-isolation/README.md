# Two-site demo (ZP-975)

A throwaway demo with made-up shops. It tests one idea from the VS11 plan: one program for every shop, with a separate
database, database login and photo folder for each business. It is not part of the app: nothing in `src/`, the Prisma
schema or the migrations changes, `experiments/` is left out of the Docker image, and CI does not run these tests.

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

## What it does not show

- The real Grace Shop screens running for several shops. They still assume one shop per deployment.
- A sign-in screen, invitations, sign-out, rate limits, real addresses or HTTPS.
- Videos, analytics, marketing, AI Studio, credits, subscriptions or payments.
- Backup and restore of one business, upgrading many databases, or behaviour under load.
- Cloud photo storage. Folders are kept apart by the program, not by separate cloud permissions.
- The Medusa 2 + Mercur and shared-versus-dedicated hosting comparisons that ZP-975 also asks for.
- One program holds every business's database login, so a break-in to the program itself would reach all of them.
