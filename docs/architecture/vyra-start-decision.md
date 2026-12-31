# ZP-975 decision record: the program, the separation and the hosting

30 December 2026. Status: decided by Michael, waiting for the independent review. Hosting at Google (about $72 a month) and a separate database per business were approved by
Michael on 27 and 29 December, and keeping our own program on 31 December. How it works: `vyra-start-hosting-and-data.md`.
Costs: `vyra-hosting-costs.xlsx`. Joining the main code: `vyra-start-integration.md`.

## 1. Program: keep the one we have

**Decided (Michael, 31 December 2026): keep Next.js, Prisma and PostgreSQL. Do not move to Medusa 2 with Mercur for Vyra Start.** Look again before a shared
marketplace with checkout, which is what Mercur is made for.

Both were run. Medusa 2.23.2 with `@mercurjs/core` 2.5.1 (22 December 2026) was installed from npm on an empty local Postgres and Redis,
with two made-up sellers, and removed afterwards. Its screens, a checkout and a website were not built, so nothing is said about them.

| | Medusa 2 + Mercur, measured | Ours, measured |
| --- | --- | --- |
| How it separates shops | One database; a seller is a row | A database, login and photo folder for each business |
| One seller asks as the other | Refused (403) | Refused; other databases cannot be opened by that login |
| **A seller's own product** | **After approval the second seller lists it and opens it (200).** Products are one catalogue that sellers make offers on | Never visible to another business |
| Adding a product | Waits for the marketplace's approval, by default | On the owner's websites at once |
| One website's key | Lists every seller by name | Knows only its own website |
| Sellers registering | Off by default; a switch turns it on | By Vyra |
| Own website for each seller | No storefront in the starter; own addresses, colours and WhatsApp not found in its documentation | Built: two websites for one business, three designs |
| Bring one seller back alone | Not possible from a normal backup: rows of all sellers are mixed | Built and tested |
| Tables, empty size, first set-up | 233 tables, 23 MB, 51 s | 78 models, about 11 MB |
| Memory after start, one process | about 700 to 900 MB; its guide asks for two processes of 2 GB each and Redis | 560 MB with 20 shops under load; 763 MB highest; one process, no Redis |
| Phone product entry, AI photos, WhatsApp | Would have to be built | Built |
| Checkout, seller payouts | Included, through Stripe | Not built, not part of Vyra Start |

What Mercur would give is checkout, commission and payouts. Vyra Start has none of these, and Stripe payouts in Zimbabwe are an open question
(product plan, 19 November). What it would cost is the separation that was decided, and building again what exists.
A separate Medusa for each business would separate them, but needs about 4 GB and Redis for each.

**Way back.** Every business is an ordinary Postgres database and a folder of pictures, and the owner's export is CSV and pictures, so a later
move is an import. Nothing here ties us to Google except the photo store and the release files.

## 2. One shared server, or one for each business

| | Shared server, own database (chosen) | Own server for each business |
| --- | --- | --- |
| Start of the first customer | about $72 a month, sleeping when idle ($108 always running) | about $65 to $72 a month, the same way |
| Tenth customer | about $4.50 more a month | about $65 more a month |
| A mistake in a query | Cannot reach another business: another database | The same |
| A break-in to the program | Reaches every business on the server | Reaches one |
| A release | Once; the database updates run one by one and stop at the first failure | Repeated |
| Busy neighbour | Shares the core; 2 connections each keeps it from taking all | No effect |

Moving one business to its own server is a backup, a restore and one line in the list of addresses. Rehearsed on one machine on 30 December
(`experiments/vs11-isolation/recovery.ts`, 500 small products, no photos): the shop was closed for 5 seconds, every row came along, and the
shared server went on with the others. Only the shop's address at Google was not part of it.

**How the server starts.** Next's own small package (`standalone`) cannot run a server program of ours, and the business must be known before Next
sees a request. So the lasting server runs `server/vyra.ts` with the full package set, built with `GRACE_MULTI_BUSINESS=true`; a build without it is
for one shop only. The price is a larger image and one start command that is ours to keep right at each Next update. It is run for real by
`vyra-server.test.ts` and the rehearsals, never yet at Google. Grace Shop keeps Next's own package and start.

## 3. Hosting

Numbers, sources and dates are in the workbook. Program server running all the time (not the sleeping set-up of about $72, see below), 1 / 10 / 50 businesses, two websites each with 5,000 visits:

| | 1 | 10 | 50 |
| --- | --- | --- | --- |
| Google, Johannesburg | $108 | $149 | $431 |
| Amazon, Cape Town | $133 | $164 | $474 |
| Microsoft, Johannesburg | $144 | $180 | $526 |
| Liquid, Zimbabwe | no public price; a written quote is needed | | |

- **Decided (Michael, 31 December 2026): start with the program server that sleeps when idle.** No infrastructure spending is authorised yet.
- **$72 and $108 are the same Google server prepared in two ways.** The table above is a program server that runs all the time ($52.56 a month).
  What is prepared, and what Michael approved as "about $72", is a program server that sleeps when nobody visits and is paid only while it
  answers: about $15 if it is busy 5 hours a day. Database ($51.50), photos and sending ($4.32) are the same in both. Line by line, and at other
  busy hours: sheet "Two Google set-ups" ($70.41 against $108.38; sleeping stops being cheaper above 18 busy hours a day). The busy hours are
  not measured; the first bill will tell. The price of sleeping: after a quiet time the first visitor waits while the program starts, not yet
  measured at Google. Amazon's equivalent has no sleep.
- Stay with Google: cheapest of the three that could be priced, already prepared, and the way of releasing to it has worked on the demo.
- With a standby copy of the database: Google $159, Amazon $194, Microsoft $426 for the first business. Not chosen.
- Google's $49 for the database is printed for Iowa. One other list gives the same for Johannesburg; the first bill will tell. The other prices are for South Africa or its price group.
- The older monthly figures for 1,000 shops ($1,369, $1,537, $1,753) had about the same traffic and photos, but leave only $74 to $397 for databases. A database for each shop, 23 on a server, costs about
  $2,300 to $2,900 by itself. With their traffic our way comes to about $3,900 (Google). A pooler or larger servers would lower it. Neither was tried, and no 500 or 1,000-shop benchmark was run.
- Limits, promised uptime, help and where the data lies, company by company: `vyra-hosting-providers.md`. At Google a database without a standby has no promised uptime.
- **Still missing for ZP-976:** written quotes (the request is ready: `vyra-hosting-quotes.md`), promised uptime, volume discounts, the real cost of help, set-up and winning a customer, and speed measured at a provider.
  Condition by condition: `vyra-start-acceptance.md`.

## 4. Backup and recovery

| What | Prepared | Tested |
| --- | --- | --- |
| Whole database server | Nightly, 14 kept, and to any moment of the last 7 days (`deploy/vyra/setup.sh`; 7 is Google's most for this kind of server, corrected 31 December) | The method, yes: on this machine a server was made again from its nightly copy and its log as it was one second before the damage (`recovery.ts`). At Google, no |
| One damaged shop, from the whole server's copy | Those two steps, then `server/backup.ts` | Yes, on this machine: every row back, and the other shops kept what they did after the damage. 3.5 s of computer time with 500 products |
| One business, photos too | `server/backup.ts` | Yes, on the real server program: damaged, brought back, the others byte for byte the same |
| Largest loss of data | minutes, if Google's any-moment restore works as sold | No |
| Time to bring one small business back | 1.2 s for the database with 30 shops present; a person's time comes on top | Locally only |
| Standby copy | Not chosen (about $53 more a month) | No |

First job on the lasting server, before a customer: bring one made-up business back from Google's own backup and write down the time. The steps: `docs/deployment/vyra-restore-rehearsal.md`.

## 5. Room for growth

Measured: 11 businesses at the database's normal limit and 23 at the prepared one; about 10 visits a second on one core.
Next steps in order, each needing its own test: a second core; a second database server (counted apart already); a pooler.

## 6. Forecast

Target: end of March 2027. It holds **if the lasting server is switched on by the middle of January**. What decides it is mostly not programming.

| Step | Earliest | Waits for |
| --- | --- | --- |
| Finding fixes and this record reviewed | first week of January | ChatGPT's review |
| Joined to the main code in 7 parts | mid January | Michael's yes to each merge; one full test run |
| Lasting server on, restore rehearsed, monitored for a week | mid to late January | Michael runs the set-up line; support number |
| About 30 real products through the AI, with real photos | one day | Michael's yes to about $3 |
| First customer sets up two private websites | early February | the customer; support hours |
| 14-day trial, then the first payment | late February to March | the customer |
| Spare time | about 3 weeks | |

Biggest risks: no customer named yet; support hours and people not decided; the AI's quality and cost on real goods unknown.
