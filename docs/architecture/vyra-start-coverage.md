# Vyra Start: coverage of the approved VS11 requirements (1 January 2027)

For Michael's functional completion programme of 1 January. Each row is one acceptance point from the Linear issue, checked
against the program and its tests on that day, not against earlier reports. Everything ran on one machine with made-up
businesses, a pretend AI and a pretend sender. Nothing here is accepted, merged or released.

Corrected on 1 January after the checkpoint 18 review: four rows under "Messages to owners" said more than was true that
morning; they are rewritten below with what was wrong. "Implemented" means the focused tests pass, not that nothing can be
found: the independent review has found faults in rows marked so before.

**Implemented** = built, with a focused test that passes. **Partial** = works, with a named part missing. **Missing** = not
built. **Blocked** = cannot go on without something outside this work. **Deferred** = put off by Michael.

Tests: `real-app` = `experiments/vs11-isolation/real-app.test.ts` (81), `server` = `vyra-server.test.ts` (15), `isolation` =
`isolation.test.ts` (19), `walk` = `journeys.ts` (40 steps, 518 checks), `scale` = `catalogue-scale.test.ts` (17), `notices` =
`notice-delivery.test.ts` (22); others are files in `tests/`.

| Count (of 69 points) | |
|---|---|
| Implemented | 48 |
| Partial | 8 |
| Missing | 1 |
| Blocked | 10 |
| Deferred | 3 |

## Catalogue and media (ZP-981, ZP-984)
| Point | State | Where it is proven, or what is missing |
|---|---|---|
| Seller's list pages, filters and counts in the database; full offers only for the page | Implemented | `scale`, `ce90239` |
| 1,000 products with three photos each: list, search, first, middle, last page | Implemented | `scale` |
| Own price, title and photos for each website; approvals; stale forms and reloads | Implemented | `real-app`, `walk`, checkpoints 12 to 16 |
| Upload: kind of file, size, wrong extension, each business's own storage | Implemented | `real-app` (photos), `tests/` upload tests |
| Photos restored with a business | Implemented | `server` (backup and restore) |
| Photo check for each request at 3,000 photos | Implemented | `scale`: 1.5 ms; no index needed at this size |
| Measured cost of delivering photos | Blocked | needs a real host and real visitors (hosting is on hold) |
| Customer website with 10,000 or more products | Partial | it keeps its whole catalogue in memory (existing design). Measured 2 Jan 2027 (`experiments/vs11-isolation/catalogue-big.ts`, `docs/evidence/vs11-checkpoint-25/catalogue-big.json`): reading it takes about 0.2 s at 1,000, 2 s at 10,000, 4 s at 20,000; choosing a page 8 to 15 ms; memory 17 to 25 MB. **The catch: the kept copy is 0.6 MB at 1,000 and 6.3 MB at 10,000, and Next does not keep entries over 2 MB (its own code, `incremental-cache/index.js`), so above roughly 3,000 products every page would read the whole catalogue again.** Not run on the real server at that size. Needs its own slice (pages read from the database, or the kept copy cut in parts) before a shop of that size |

## Keeping businesses apart (ZP-979, ZP-1550)
| Point | State | Where |
|---|---|---|
| Business from the address; a forwarded or invented address changes nothing | Implemented | `isolation`, `real-app` |
| A sign-in of one business opens nothing in another | Implemented | `real-app`, `server` |
| Same record numbers in two businesses; search, export, photos, saved pages | Implemented | `isolation`, `real-app`, `scale` |
| Work waiting in a queue reads only its own business; two copies of the nightly work at once go one after the other | Implemented | `isolation`, `server` (nightly work), `nightly-overlap` (5) |
| A restored copy holds only that business | Implemented | `server` |
| Every important change written down and not editable | Implemented | database triggers; `real-app`, `tests/vyra-bills`, `notices` |
| Independent security test by somebody else | Blocked | an outside tester (ZP-1629, ZP-1643) |

## People (ZP-1552)
| Point | State | Where |
|---|---|---|
| Owner, manager, adds products, only looks, sells | Implemented | `tests/team-access`, `real-app` |
| Invitation for one phone number, once, three days | Implemented | `real-app` |
| Removed person is out at once, also for waiting work; other businesses untouched | Implemented | `real-app`, `isolation` |
| Second step at sign-in; owners must use it | Implemented | `real-app`, `server` |
| Accountant and auditor as their own kinds of person | Missing | needs Michael: what may each see and do? ("only looks" is the nearest today) |
| Changing who the owner is | Partial | by Vyra with a new link only; no screen |

## Messages to owners (ZP-1668, ZP-1557)
| Point | State | Where |
|---|---|---|
| Each message once, in the app | Implemented | `tests/owner-messages`, `real-app` |
| Sending by itself: once, also with eight runs at once | Partial | The round is built and proven (`notices`, pretend sender). **Nothing starts it on a timer**: a person runs `server/messages.ts deliver`, or the lasting server's scheduler would (hosting on hold). Was "Implemented" on 1 Jan morning: too much |
| Failure, trying again later, hand-over to a person after three; no second try inside the wait, also with runs at once | Implemented | `notices` (checkpoint 19 closed a second try inside the wait) |
| Never sent twice: a try is written down before the sender is asked; sent-but-not-written, a stopped program, a lost or late answer are asked about, not re-sent | Implemented | `notices`. Checkpoint 18 sent twice after a failed write (review finding 2); corrected in checkpoint 19 |
| Wrong business refused; address read from the business's own data; a doubt is asked about for this business only | Implemented | `notices` |
| Only what the owner must know (opt-out of the rest), as they say it now, for the program **and** the by-hand list | Implemented | `notices`, `real-app`. Checkpoint 18 left the by-hand list out (finding 1); corrected |
| No address or number in what is kept or shown about a failure | Implemented | `notices`; the database refuses free words. Checkpoint 18 kept the sender's error text (finding 3); corrected |
| The owner is told when Vyra comes in, once, also when the message could not be written at that moment | Implemented | `notices`, `server`. Checkpoint 18 could lose it silently (finding 4); corrected |
| A real sender (email) | Blocked | an account, its cost and Michael's yes |
| Checking that an email address is the owner's | Blocked | needs the real sender (a code by email) |
| SMS and automatic WhatsApp | Deferred | separate decisions, as the issue says |

## Plans, bills and money (ZP-991, ZP-992, ZP-1555, ZP-1556, ZP-1666)
| Point | State | Where |
|---|---|---|
| Essential $15, Plus $30, Premium $50; all 24 prices; two Plus $54 and $558 | Implemented | `tests/plan-tiers`, `tests/vyra-bills` |
| Limits checked on the server; a full plan refuses one more and hides nothing | Implemented | `real-app` |
| Late 1 to 7 online, 8 to 30 offline, 31 to 90 stored, then a review; nothing erased by itself | Implemented | `tests/service-plans`, `real-app`, `server` |
| Wrong shop, bill, amount, currency, account or day switches on nothing | Implemented | `tests/vyra-bills` |
| One payment counts once: inside a business, and across businesses (same account refused; another account or by hand held until a written review of two receipts: Michael, 1 Jan) | Partial | `payment-once` (9), `payment-across` (11), `payment-held` (32), `payment-rules` (5). Since checkpoint 25 the number is held at the command's own business and the others are looked at for a moment (two connections for any number of businesses). Reported as "Implemented" twice on 1 Jan while faults were still found (checkpoints 20, 21, and and more by the two separate checks of checkpoint 22). What is tried and what is not: `docs/evidence/vs11-checkpoint-22/README.md`. Partial because the program cannot see a receipt and judges "the same account" by its digits |
| Late money found later without a second charge | Implemented | `tests/vyra-bills` (check and reconcile) |
| Counted payments against an account statement (made-up statements) | Partial | `statement`, `payment-held`; part returns, impossible days and by-hand credits paid back (checkpoints 23, 24); part refunds of by-hand credits as a share (checkpoint 25) |
| Credits paid back in money: against the payment that bought them, never more than it bought; part refunds; credits that come back after a bill's money went back | Implemented | `payment-held` (the reviewer's case, part refunds, six at once), `vyra-bills` (two tests), checkpoint 25. Open for Michael: should new purchases pay old unpaid credits |
| The same against a real bank or EcoCash export | Blocked | BLOCKED until Michael provides one real export (with names removed): no real format has been read |
| Payments through a payment company | Blocked | BLOCKED until a provider is chosen and gives a test account |
| Payment checking across countries | Deferred | works for one country; choices and questions for Michael in `vyra-start-payment-boundaries.md` |
| One free trial for each business, 20 products, private and kept 60 days after | Implemented | `real-app`, `tests/service-plans` |
| Bigger plan by the day, only when paid; smaller plan waits for its period | Implemented | `tests/vyra-bills` |
| The words and the owner's yes on each bill | Implemented | `tests/vyra-bills` (this checkpoint) |
| More products than a smaller plan allows are kept, not removed | Implemented | `real-app`, `tests/plan-tiers` |
| Credits: set aside, used, given back; two requests at once; duplicates; independent businesses | Implemented | `tests/studio-credits`, `real-app` |
| Paying inside the app through a payment company's test system | Blocked | no payment company chosen; needs Michael |
| When credits run out of time | Partial | not built: the issue asks Michael to confirm the rule first |
| Tax invoices, second currency | Deferred | not in the first customer's scope |

## AI Studio (ZP-1099, ZP-1622, ZP-1623, ZP-1674), pretend AI only
| Point | State | Where |
|---|---|---|
| Same picture twice refused and not charged | Implemented | `tests/studio-checks`, `tests/studio-products` |
| Stop in the middle, go on without a second product or charge | Implemented | `server`, `tests/studio-attempts` |
| Each try written down with its cost; unknown outcome settled before a new try; a stop for everything | Implemented | `tests/studio-attempts` |
| A second AI looks at each part; uncertain goes to the owner; record cannot be edited | Implemented | `tests/studio-checks` |
| Children's clothes never show a person; no invented facts or promises | Implemented | `tests/studio-checks`, `tests/studio-products` |
| Works with no website; same products when a website comes later | Implemented | `server` |
| Download of approved photos | Implemented | `server`, `real-app` |
| Quality and cost with a real AI; how a real AI provider fails, is slow or answers twice | Blocked | BLOCKED until a paid trial has Michael's yes and a key: every AI test here uses a made-up AI |

## Set-up, help and recovery (ZP-980, ZP-1551, ZP-1557, ZP-1558, ZP-1559, ZP-1675)
| Point | State | Where |
|---|---|---|
| New website private until the owner opens it; checks before opening; no trial day used | Implemented | `real-app` |
| Going on after a break on a small phone | Implemented | `rehearsal.ts`, `walk` |
| Message after 30 private days | Implemented | `tests/owner-messages`, `notices` |
| Running set-up twice makes one business and one trial | Implemented | `server` |
| Vyra comes in only with the owner's yes, for a time, looking only by default, all written down | Implemented | `server` |
| The owner's download, one website stopped without the other, hold, day 91 review | Implemented | `real-app`, `tests/service-plans`, `server/plans.ts` |
| A damaged business brought back with its photos; the other unchanged | Implemented | `server`, `recovery.test.ts` |
| Owner signs up alone, with phone and email checked | Partial | set-up is done by Vyra; the phone is checked by the invitation; email is not checked (needs the sender) |
| A list of help cases | Partial | visits and changes are listed; no case numbers (by hand is enough for the rehearsal, ZP-1675) |
| Safe connection checked on the real address | Blocked | needs the lasting server (hosting on hold) |
| Time of a first set-up against 15 minutes, with a real owner | Blocked | needs a real person; the pretend run is recorded |

## Put off by Michael
Side-by-side phone comparison (ZP-1673), installable apps (ZP-1692 to ZP-1694).

## What needs Michael
1. Walk the two demonstrations.
2. A real sender for messages: which company, and the cost.
3. A real AI trial (a few dollars) and its key.
4. A payment company for paying inside the app, or stay with checking by hand for the first customer.
5. Accountant and auditor: are they needed for the first customer, and what may each do?
6. When do credits run out of time, if ever?
7. Hosting, prices and the agreement words (open since earlier checkpoints).
