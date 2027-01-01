# Checkpoint 24 (1 January 2027): Michael's decisions on credits, and the review of checkpoint 23

Answers Michael's message of 16:01 UTC and the independent review of 15:51 UTC on ZP-1669. Made-up data on one
machine. No pull request, merge, release, full regression, paid service or real payment. Nothing here asks for
acceptance.

Branch `vs11/zp-1666-refunds-as-decided`, on 64d0542: a22dce5 (credits), 94e7599 (holds, first version), 31ad95f,
77fdc57 (holds rebuilt after the first separate checks), 537b1e1 (credit corrections after them), then this folder.

## 1. Michael's decisions (ZP-1666)

| Decision | Built | Test (`tests/studio-credits.test.ts`) |
| --- | --- | --- |
| Refund the 25 credits for an uncorrected AI mistake, including when the draft is discarded | A paid photo that was sent back as a mistake and is not there when the draft is finished or thrown away: 25 back (`undoUncorrected`, a REVERSAL line) | "decision 1": correction fails then thrown away; sent back and thrown away before any try; a draft thrown away with nothing wrong gets nothing back |
| If "another look" fails, preserve the original usable photo without an additional charge | The first photo is kept while the look is made (`was` in the draft's notes). If the look fails for good, the first photo is put back, the 25 set aside for the look go back at once, and the owner is told | "decision 2: another look that fails leaves the first photo" (also: asked again and made, charged once; the first photo's file was never removed) |
| If no usable photo remains, restore the credits | A look asked under the old rule (first photo already dropped) that fails: the 25 paid for that photo come back at finishing | "decision 2: another look asked and not made", last part |
| Prevent duplicate refunds | One REVERSAL for one photo of one draft, ever (a fixed name in the journal, which the database keeps unique); thrown away twice, or twice at the same moment, gives back once | "decision 1" (two at once, then a third), and the earlier "finishing without it gives its 25 back, once" |
| Zimbabwe first; international deferred | Nothing built. `docs/architecture/vyra-start-payment-boundaries.md` stays as a note; its questions are parked | n/a |

Before (on cc135cd, `credits-decisions-before-cc135cd.txt`): decision 1 gave 0 back on throwing away; the failed look
said only "The image service is busy" with the first photo gone; a late photo was left in storage (13 files, not 12).
The month-turn test passed before as well: it is new coverage, not a correction.

## 2. The review of checkpoint 23

| Asked | Done | Test |
| --- | --- | --- |
| A fail-closed pooler guard, or prove a session-capable connection | **Changed after the separate check, which passed my first guard (a trial before the hold) 35 times of 40 on a busy pooler.** The trial is gone. A hold (`src/lib/session-hold.ts`) is now a lock inside ONE open transaction (`pg_advisory_xact_lock`), which a transaction-mode pooler keeps on one server connection by its own rule, and which ends with the transaction. It is asked about every 2 seconds. Payments, the nightly turn and the older script all use it. | `nightly-overlap` and `payment-held`, the tests "through a real pooler": pgbouncer 1.22 in transaction mode, other clients busy on it, address with `pgbouncer=true`, pool of 20 |
| Stop or mark every nightly step on lock loss | Once the turn is lost, or the business was left as too slow, every further question the steps ask the database is refused: the steps after are "not run". **A statement already at the database when the turn is lost still finishes (see limits).** | `nightly-overlap` "the turn is lost while a step is in the middle" |
| Analytics rollup under the same lock | `scripts/analytics-rollup.ts` takes the same turn (979, 1), waits up to ten minutes (the ten minutes themselves are not tested; a 3 second limit is), and runs nothing without it. **This script is also today's Grace Shop nightly job: see limits.** | `nightly-overlap` "the older nightly script" |
| A concurrent reject/overtake test proving no orphan asset | A photo written by a making whose draft did not keep it is removed (unless a draft or product shows the same file). | `studio-credits` "a photo that the draft does not keep is not left in storage" |
| Credit month boundary | Tested, no change needed: last month's use does not count, what is set aside does. | `studio-credits` "the monthly limit at the turn of a month" |
| Credit session concurrency | Through the app's own pages: the owner signed in twice and a manager. | `real-app` test 83 |
| By-hand returns | Credits paid by hand and paid back in full under the same number (`studio-credits.ts refund`) count as returned on the statement check. | `payment-held`, the last two tests |
| Thrown-away drafts editable | Refused where credits pay. | `studio-credits` "decision 1", last line |
| Label statement, real-AI and provider cases as blocked | `docs/architecture/vyra-start-coverage.md`: rows say BLOCKED with what unblocks them. | n/a |
| A fresh third pass at the exact tip, with commands | Section 4. | |

## 3. Tests on the final program

Program 537b1e1; the two test changes after the third check (this commit) touch only `pooler.ts` and one test. Each
file alone, `timeout 280 npx tsx --test --test-force-exit --test-concurrency=1 <file>`; outputs in `after-*.txt`.

| File | Result |
| --- | --- |
| `tests/studio-credits.test.ts` | 26 of 26 |
| `tests/studio-attempts`, `studio-checks`, `studio-products`, `ranking-nightly` | 8, 13, 6, 4 |
| `tests/vyra-bills.test.ts` | 17 of 17 |
| `experiments/vs11-isolation/payment-held.test.ts` | 25 of 25 |
| `payment-across`, `payment-once`, `payment-rules`, `statement` | 11, 9, 5, 16 |
| `nightly-overlap.test.ts` | 12 of 12 |
| `vyra-server.test.ts` | 15 of 15 |
| `real-app.test.ts` (after `GRACE_MULTI_BUSINESS=true npx next build`) | 83 of 83 |
| `npx tsc --noEmit` | clean |

One older test was changed because the design changed, not to make it pass: "quiet connections are ended after 3
seconds" now also sets the database's limit on quiet transactions, since that is what can end a hold now.

Before and after for the corrections of section 4: `late-answer-and-month-before.txt` (both new tests fail on the
program before 537b1e1: the photo sent back is shown again; 55 used instead of 80).

## 4. The separate checks (three, none had seen the work)

**First two, in parallel, on 31ad95f.** Their cases: `fresh-check/`. Found and corrected:

| Found | Corrected |
| --- | --- |
| The trial for shared connections passed on a busy pooler; nightly steps ran through it, the older script ran everything, locks were left behind; honest addresses were sometimes refused | Holds rebuilt (77fdc57), section 2 |
| A making given up by time alone (nobody took a new turn) saved the draft as it was at its start: a photo sent back was shown again with no refund, an agreed look was never made with 25 left set aside, another photo's notes were wiped | The late answer writes only its own photo onto the draft as it is now (537b1e1). Test "a making given up by time alone", four cases |
| The monthly limit could be passed: a refund this month for a photo of last month made room | A refund counts in the month of its charge. Test "the monthly limit is not made wider" |
| An edit could land on a draft thrown away in the same moment | The write itself excludes thrown-away drafts. Read, not tested (the moment is too narrow to hit on purpose) |
| Two by-hand credit commands at once could print a false "balance does not match its journal" | Both are read at one moment. Read, not tested |

Their cases run again after the corrections: `fresh-check/credits-*-after-corrections.txt`.

**Third, on 537b1e1** (`fresh-check-3/`). Credits: nothing broke (late answer after throwing away, price edited
meanwhile, refunds across months). Holds: no wrong payment, no lock left behind, a killed holder's lock is gone
within half a second, a transaction open for hours does not hold back the database's cleaning. It found the limits
listed below (1 to 4) and two test weaknesses, both corrected here: the pooler a test started was left running; the
month test's last line did not show room being made (it now does: 80 to 55).

## 5. Limits and what was not tried

Holds and nightly work
1. **A lost turn does not stop the statement already at the database.** Shown: after the holder's connection was
   ended, a second copy took the turn within 0.1 s while the first copy's statement ran on for 5 s; the first copy
   learns of the loss up to 2 seconds later. It then runs nothing further. "Never two at once" is true only while the
   turn is not lost. Not shown either way: a long single write finishing twice.
2. Through a transaction-mode pooler with a pool of ONE, the nightly work waits on itself (stopped after 100 s). A
   hold takes one pooler connection per database for the whole run: a pool needs at least two.
3. Through a transaction-mode pooler WITHOUT `pgbouncer=true` in the address, taking a hold often fails ("prepared
   statement already exists"). It fails safe (nothing runs), but only addresses with that flag are tested.
4. When the longest time for a hold passes, the database frees it and the holder learns up to one ping later.
5. Suspected, not tried: a frozen network path (the ping has no time limit of its own); a nightly copy waiting for a
   turn that is never freed; a stopped (not killed) process keeps its turn.
6. Statement-mode poolers are refused outright. Other poolers (PgCat, Supavisor, Google's) were not tried.
7. `scripts/analytics-rollup.ts` is Grace Shop's own nightly job. It now takes a turn and exits 1 without one. This
   must be looked at before any merge: it changes a job that runs today.

Credits
8. **For Michael:** three free corrections that are all still wrong, then thrown away: nothing comes back today (the
   draft says "a person needs to look"). Decision 1 speaks of an "uncorrected" mistake; is this one?
9. **For Michael:** a paid look (25 + 25), then that photo is sent back as a mistake and never corrected: 25 come
   back, 50 were paid, no photo. 25 or 50?
10. A refund can put credits back after all the money for them was paid back by hand. Not corrected.
11. Replaced photos (after a look or a correction) stay in storage. Only a late photo that nothing shows is removed;
    the removal looks and then deletes without a lock.
12. The late photo of another place may have been made from a first photo that was then sent back. It is kept.
13. In the late-answer code, the branch "place already taken or asked again" could not be reached by the third check
    without a new turn, which already closes the old making. It is a second guard without a test of its own.

By-hand payments and the statement check (found by the second check, not corrected)
14. A by-hand credit payment paid back in part shows as wrong on the statement check; the rest cannot be paid back
    under the same number; a refund larger than the funding is accepted.
15. The same number at two businesses after a review shows as wrong on the statement check.

Blocked until real evidence exists (unchanged): a real bank or EcoCash statement format, real AI, a real payment
provider, a real sender. International requirements: deferred by Michael.

## 6. After the report: room on the database server (ZP-976)

Found while going on to the foundation slice: a payment command kept TWO connections open at every other business
while it worked (9 for four businesses). It now keeps one (5 for four). Test: `payment-held` "a payment command keeps
one connection open at each other business and two at its own" (before: `payment-room-before.txt`, 3/2/2/2 against
2/1/1/1). After: payment-held 26, payment-across 11, payment-once 9, nightly-overlap 12, vyra-server 15.

Still open, written in `docs/architecture/vyra-start-hosting-and-data.md`: the room count keeps 10 connections spare,
and one payment command needs N + 1 (12 at 11 businesses, 24 at 23). Not changed: it is a capacity decision. Not
tried: a whole server with no room left. Tried: one other business whose login allows one connection only: the
payment is not counted and says so; with two it is counted (`payment-held`, "no room left", 27 tests in the file now).
No separate check was run on these small changes.
