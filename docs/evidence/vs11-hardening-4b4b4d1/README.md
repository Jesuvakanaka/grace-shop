# ZP-495 for each website of a customer: checklist with evidence

Tested commit `4b4b4d11765268d73093116f2a57efae02d8ab8d`, branch `vs11/zp-495-hardening`, on top of `c5074eb`. Local machine, made-up data, a production build
with `GRACE_MULTI_BUSINESS=true`. Nothing was merged or deployed, no live server was touched. The independent review is still to come, so this gate is **not passed**.

| Item of ZP-495 | State | Evidence |
| -- | -- | -- |
| Quick sign-in off | Not in the code any more; `POST /api/auth/quick-login` is an unknown address | `src/app/api/auth` |
| No default credentials | The set-up refuses passwords under 12 characters and has no default. Owners need a second step. The real first login is still to be checked on the day | `vyra-server.test.ts` |
| Sign-in limit | On, for each business and name | `real-app.test.ts`, "wrong passwords are slowed down" |
| Old sessions end after a password change | Yes, at once | `real-app.test.ts`, "a removed person is out at once" |
| Lost updates (ZP-478) | Done and signed off before; tests in the focused set of the joined version | `vs11-integration-3a9f22b` |
| Public routes limited | Products, reviews, visits and hearts; other visitors are not slowed down. The counts are kept in the server's memory, so with two servers a visitor gets twice as much | `public-safety.txt` |
| Safety headers | **New.** Strict content policy with a new number on each page, HSTS, nosniff, referrer, permissions, no framing. 250 pages opened in a real browser: nothing blocked | `public-safety.txt` |
| Strange requests, private words | 1,182 requests: no private value, no trace. **Two faults found and corrected**: an address that cannot be read (`/p/%`) and an unknown method gave a breakdown (500), now 400 and 405. By the engineer's own test; the *independent* review is open | `public-safety.txt` |
| `npm audit`, runtime | No critical. 4 high, all in the Prisma command line: each one, by command, is below, with a proposed correction that brings them to 0. 2 moderate: corrected on `vs11/zp-495-dependencies` | "The four findings that stay" |
| Found by search engines | **New.** Every website was hidden for good. Now an open website has its own robots.txt and sitemap, on a server named `production` only. Test copies stay hidden | `public-safety.txt` |
| Ease of use, good practice, search at least 95 | Passed on all six pages: 100, 96 to 100, 100 | `speed.txt` |
| Speed at least 85, first picture under 2.5 s, jumps under 0.1 | Every kind of visit measured passes, after Michael's decision of 31 December about the help window; see below. On this machine, not at Google | `speed.txt`, `speed-help-in-menu.txt` |
| Cold start | The program is ready in 2.0 to 2.9 s on one core here, and its first page takes 0.3 to 0.4 s more. Google adds its own time for a new machine: **not measured** | below |

## Speed

Lighthouse 12, mobile, really slowed line and processor (`--throttling-method=devtools`), the middle one of three runs, 60 products a website, `experiments/vs11-isolation/speed.ts`.

| Website | Page | Before | After | First picture or words, before | After |
| -- | -- | -- | -- | -- | -- |
| Fashion | Home, first visit | 70 | **79** | 5.2 s | **4.2 s** |
| Fashion | Home, been here before | not measured | 96 | not measured | 1.8 s |
| Fashion | List, first visit | 74 | **77** | 4.5 s | **4.3 s** |
| Fashion | Shared product link | 58 | 88 | 4.9 s | 1.9 s |
| Electronics | Home | 96 | 95 | 1.9 s | 2.0 s |
| Electronics | List | 94 | 95 | 1.7 s | 1.8 s |
| Electronics | Product | 97 | 95 | 1.9 s | 1.9 s |

"Before" is one run each. The figures in bold were **below the gate** on `4b4b4d1`: the help window opened over the product after about 4 seconds, and Lighthouse counts its words as the
main thing on the page.

**Decided by Michael, 31 December 2026: on Vyra's fashion websites the help opens only from the menu.** Grace Shop still opens it on a first visit. Branch `vs11/zp-495-help-in-menu`. Only what this
touches was measured again, in the same way (middle of three):

| Website | Page | With the window | Without | First picture, with | Without |
| -- | -- | -- | -- | -- | -- |
| Fashion | Home, first visit | 79 | 93 | 4.2 s | 1.9 s |
| Fashion | List, first visit | 77 | 93 | 4.3 s | 1.9 s |

Run again for it: help window tests 16 of 16; three public page tests in a real browser (every page opens with nothing blocked, a shared link, and a new one: nothing opens by itself and the menu opens
the help); Grace Shop's storefront smoke, which checks that its own window still opens: 19 passed, 1 skipped. On a slow line the first photos are there after about 3 seconds; from about 7 seconds
the page slides once through that product's photos, as it did before.

A shared link of the fashion website was wrong, not only slow: until the program was ready it showed the *first* product of the feed. Now it shows the product itself, its price, and a working WhatsApp link, also without any script.
The window then grew once more when the details came (jump 0.215); they now come with the page (0.000).

## The four findings that stay

`npm audit --omit=dev` on `6cb4356`, 31 December 2026: 4 high, 0 of any other kind. They are two faults and the two packages that bring them in. All come with `prisma` 6.19.3 (`prisma` > `@prisma/config` > `effect` 3.21.0 and
`deepmerge-ts` 7.1.5). npm offers one correction, `prisma` 8.0.1, a breaking change.

| Finding | What sets it off | Does our use set it off? | What we do |
| -- | -- | -- | -- |
| `effect` up to 3.22.0, [GHSA-7589-6fvf-x4pw](https://github.com/advisories/GHSA-7589-6fvf-x4pw) | A long text checked against a `Schema.TemplateLiteral` with two or more free parts | No. Neither `@prisma/config` nor the Prisma program makes one (searched in both) | Proposed: correct it (below). Until the owner has looked: not accepted |
| `deepmerge-ts` before 8.0.0, [GHSA-ggr8-5vv4-36mx](https://github.com/advisories/GHSA-ggr8-5vv4-36mx) | Two objects that contain themselves are merged. Plain JSON cannot | No. It only merges a `prisma.config` file, and we have none | Proposed: correct it (below). Until then **do not add a `prisma.config` file** |
| `@prisma/config` | Only because it holds the two above | As above | Goes away with them |
| `prisma` | Only because it holds `@prisma/config` | As above | Goes away with them |

By command. Loading was watched (a loader hook, Node 22): every Prisma command loads both packages, so the table says what each one is given.

| Command | Where it runs | What it reads | Can a visitor or a shop reach it? | Disposition |
| -- | -- | -- | -- | -- |
| `prisma generate` (`postinstall`, both Dockerfiles) | A developer's machine, GitHub, the image build | Our `schema.prisma` and `package.json` | No | Proposed: may go on while the correction is reviewed |
| `prisma migrate deploy` (`npm run migrate`, `server/migrate.ts`, the release job) | GitHub, the release job, once for each business | Our schema and migrations, the address of the database | No | Proposed: may go on while the correction is reviewed. A stuck run stops the release, and the shops go on with the old version |
| `prisma migrate status` (`npm run migrate:status`) | By hand | The same | No | Proposed: may go on while the correction is reviewed |
| `prisma db push`, `prisma migrate reset`, `prisma studio` (`db:push`, `db:reset`, `db:studio`, `scripts/init-system.js`) | A developer's machine only; the first two are refused on a live database by `scripts/lib/db-safety.js` | The same | No | Proposed: development only, never on a server |
| The running shop (`server/vyra.ts`, Next's `server.js`, `@prisma/client`) | The server | Visitors' requests | Yes | **Loads neither package** (watched with a real query) |

The packages do lie in the image, because the release job uses the same image. They are files there, not a running part.

Every line above is a **proposal for the owner and the reviewer**, not an acceptance (review of checkpoint 05).

**Proposed correction, on `vs11/zp-495-prisma-findings`, unmerged.** Two lines of npm `overrides` in `package.json` bring `effect` 3.22.6 and `deepmerge-ts` 8.0.2 (the version Prisma itself
moved to in 7.10.1). Prisma stays 6.19.3, so nothing of Prisma 8 is taken on. Only those two entries of `package-lock.json` change; both packages were checked against the registry's checksums.

| Check, 31 December 2026 | Result |
| -- | -- |
| `npm audit --omit=dev` | 0 findings (before: 4 high) |
| `prisma validate`, `prisma generate` | Work; the generated client is byte for byte the same as before |
| `prisma migrate deploy` on a new empty database, then `migrate status`, then again | 58 migrations applied, 87 tables, "up to date", nothing to do |
| `prisma validate` with a `prisma.config.ts` made for the check and removed | Works: the only path that uses `deepmerge-ts` |
| The server as its own program, whose release step updates three businesses with this Prisma | 15 of 15 |

Not done: a release with it (none is allowed), the complete set of tests, Grace Shop's own build and smoke (its program code and generated client do not change). The risk that stays is in the
program that updates every shop's database, so it should go through one release rehearsal before it is merged. Raw output: `prisma-check.txt`.

## Known limit: some presses on WhatsApp are not counted

On a shared link the WhatsApp button works before the page's own program has come. A visitor on slow internet who presses it in those first seconds **reaches the shop, but the press is not counted**. So the count of ZP-1678
(`vs11/zp-1678-first-results`, `docs/deployment/vyra-results.md`) is a lowest number, never the number of messages. It is kept as it is on purpose: counting it would mean sending the visitor through an address of ours first, which is
slower and one more thing that can fail between a customer and the shop. For the first customer's review, ask the owner how many messages came.

## Tests

| What | Result |
| -- | -- |
| Public pages, real build, real browser | 8 passed |
| Real app, two businesses | 70 passed |
| Server as its own program | 15 passed |
| Whole first visit on a phone screen, now also watching for anything blocked | 22 steps, nothing wrong |
| Storefront and related tests | 568: 567 passed, 1 failed because it compared the old text of one line; test corrected, its file passes (3 of 3). `vyra-public-pages.test.ts` (3) is new |
| Grace Shop, before and after | 55 screens and 94 addresses the same; storefront smoke 19 passed, 1 skipped; its headers are unchanged |

Not run: the complete set of tests (one was started on the joined version on 31 December, run 52901883197, and stopped unfinished at Michael's later instruction: it gives no result), CI on this branch, speed on Google or on a phone in Zimbabwe, a real phone, a screen reader, an independent review.

## Choices made here, easy to change

- HSTS 30 days and for this address only, because a customer may bring an address and take it away again. A year is usual once the addresses are settled.
- Vyra's server names itself `uat` in `deploy-vyra.yml`. Search engines are let in only when it is named `production`: part of the go-live decision.
- Recommendation: keep one server always on (`min-instances=1`) from the first paying customer. The cost is in `docs/architecture/vyra-hosting-costs.xlsx`; Michael decides.
