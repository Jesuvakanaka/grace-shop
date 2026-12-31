# ZP-975 and ZP-976: each condition and its proof

31 December 2026, for the independent reviewer. **Neither issue is accepted.** Written by the engineer who built it, so "shown" means the proof exists and can be
repeated, not that somebody else agreed. Tested version: `3a9f22b` (`docs/evidence/vs11-integration-3a9f22b/`). Everything ran on one machine with made-up data.

## ZP-975: program and separation

| Condition | State | Proof |
| -- | -- | -- |
| One codebase, shared servers, a separate database and private media for each business | Shown | `vyra-start-hosting-and-data.md`; `isolation.test.ts` 19 of 19, `vyra-server.test.ts` 15 of 15 |
| Shared server compared with a server for each | Written, with costs and what a break-in reaches; moving one shop to its own server was done | `vyra-start-decision.md` part 2, `recovery.ts` |
| Two websites in A, and a separate B | Shown on the real build | `real-app.test.ts` 70 of 70; the demo |
| The comparison of programs kept; Medusa 2 + Mercur tried against ours, with measured results | Shown. Medusa's screens, checkout and a website were **not** built, so nothing is claimed about them | `vyra-start-decision.md` part 1 |
| Phone product entry, WhatsApp enquiry, own addresses, separation | Shown on phone-sized screens. **Not** on a real phone or by a real shop owner | `rehearsal.ts`, 22 of 22 |
| Fitting with Google, AI, photo storage | Demo runs at Google. The lasting server, its database and private photo storage there have **never run**. No real AI call was made with credits on | `deploy/vyra/` |
| How hard it is to build and run | Written; one release loop, one start command of our own | `vyra-start-decision.md` parts 1 and 2 |
| Decision record, data boundaries, way back | Written, **proposed**. Michael has approved the separate databases and Google, not yet the choice of program | `vyra-start-decision.md` |
| No unsupported claim about live payment | Kept: Vyra takes no payment in the program, and nothing says Stripe works in Zimbabwe | same, part 1 |
| Tests, logs, going back | Shown for the program: the older version ran again on the newer database | `vs11-integration-3a9f22b` |
| Going back at Google | **Open.** Steps are ready | `docs/deployment/vyra-restore-rehearsal.md` |

## ZP-976: hosting costs

All in `vyra-hosting-costs.xlsx` unless said otherwise.

| Condition | State | Sheet |
| -- | -- | -- |
| Fixed and variable apart | Done, for Google, Amazon and Microsoft | Fixed and variable |
| Managed database with a standby copy | Done, at published prices. Microsoft's small size has none, so its standby costs far more | Fixed and variable, Prices |
| Sending, and a network of nearer copies (CDN) | Priced for Google and Amazon. Worth it from about 50 businesses on, not before. Not built | Fixed and variable |
| 250, 1,000, 5,000 and 15,000 visits | Done, Google | Traffic |
| Payment, AI, help, work, cost of winning a customer | Each has its line. **The amounts are not known.** Payment uses a public fee; the others are examples, marked yellow, and a column for Michael's own | Cases |
| Break-even, margin, what matters most | Done as a calculation. With known costs only, 2 customers pay for the hosting. In the examples 3 to 4 | Cases |
| The older $1,369, $1,537 and $1,753 explained | Done. The same traffic with a database for each shop comes to about $3,900, $4,900 and $4,600. After traffic, photos and program servers the older totals leave only $74 to $397 for databases, enough for a few shared ones, not for one a shop. Their parts were never written down, so this is a conclusion, not a copy | Old figures |
| Written quotes | **Open.** The request is ready and not sent | `vyra-hosting-quotes.md` |
| No invented price for Liquid | Kept. None was found, and none is given | Quotes |
| Speed measured at the providers; 500 and 1,000 shops with 1,000 products each | **Open.** Measured only here: 20 shops, one core. 500 and 1,000 are arithmetic. A test at a provider costs money and needs Michael's yes | Hosting |
| Limits, security and help compared between providers | **Partly.** Database connections are measured, and the rest is not compared | `vyra-start-hosting-and-data.md` |

A correction: the Google database price of $49 is printed for Iowa. One other public list gives the same for Johannesburg, Google's own page does not say. The workbook now says so, and shows 30% more.

## What still stands between this and acceptance

| What | Who |
| -- | -- |
| Independent review of `vs11/zp-975-integration` and this branch | The reviewer |
| Yes or no to keeping our own program | Michael |
| Lasting server switched on, then the restore rehearsal | Michael, then engineering |
| Request for quotes sent, or this condition moved to after the first customer | Michael |
| Hours of help, what an hour costs, what winning a customer may cost | Michael |
| Whether the 500 and 1,000-shop test must come before the first customer. Engineering's advice: no, its cost and size belong to a later stage | The reviewer and Michael |
| One complete run of all tests | Only when Michael says so. One was started on 31 December and stopped unfinished at Michael's later instruction; it gives no result |
