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
| `npm audit`, runtime | No critical. 4 high, all inside the Prisma command line (`deepmerge-ts`, `effect`), which reads only our own files at release and answers no visitor; the correction is Prisma 8, a breaking change. 2 moderate: corrected afterwards on `vs11/zp-495-dependencies` (five small versions in `package-lock.json`: fast-xml-parser 5.12.2 with its three helpers, semver 7.8.6 inside sharp), kept apart because it also changes Grace Shop | `npm audit --omit=dev` |
| Found by search engines | **New.** Every website was hidden for good. Now an open website has its own robots.txt and sitemap, on a server named `production` only. Test copies stay hidden | `public-safety.txt` |
| Ease of use, good practice, search at least 95 | Passed on all six pages: 100, 96 to 100, 100 | `speed.txt` |
| Speed at least 85, first picture under 2.5 s, jumps under 0.1 | Five of the six kinds of visit pass; see below | `speed.txt` |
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

"Before" is one run each. The figures in bold are **below the gate**. On a first visit the photo is there after about 2 seconds; the help window (how to move around the feed) opens when the
program is ready, after about 4, and Lighthouse counts its words as the main thing on the page. Without that window the same page passes. It was not removed: whether new visitors get the help is the
owner's choice. Lighthouse's calculated mode was used once, before the changes (`simulate`: 80 to 94); it was not repeated.

A shared link of the fashion website was wrong, not only slow: until the program was ready it showed the *first* product of the feed. Now it shows the product itself, its price, and a working WhatsApp link, also without any script.
The window then grew once more when the details came (jump 0.215); they now come with the page (0.000).

## Tests

| What | Result |
| -- | -- |
| Public pages, real build, real browser | 8 passed |
| Real app, two businesses | 70 passed |
| Server as its own program | 15 passed |
| Whole first visit on a phone screen, now also watching for anything blocked | 22 steps, nothing wrong |
| Storefront and related tests | 568: 567 passed, 1 failed because it compared the old text of one line; test corrected, its file passes (3 of 3). `vyra-public-pages.test.ts` (3) is new |
| Grace Shop, before and after | 55 screens and 94 addresses the same; storefront smoke 19 passed, 1 skipped; its headers are unchanged |

Not run: the complete set of tests, CI on this branch, speed on Google or on a phone in Zimbabwe, a real phone, a screen reader, an independent review.

## Choices made here, easy to change

- HSTS 30 days and for this address only, because a customer may bring an address and take it away again. A year is usual once the addresses are settled.
- Vyra's server names itself `uat` in `deploy-vyra.yml`. Search engines are let in only when it is named `production`: part of the go-live decision.
- Recommendation: keep one server always on (`min-instances=1`) from the first paying customer. The cost is in `docs/architecture/vyra-hosting-costs.xlsx`; Michael decides.
