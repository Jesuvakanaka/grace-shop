# Checkpoint 24 (1 January 2027): Michael's decisions on credits, and the review of checkpoint 23

Answers Michael's message of 16:01 UTC and the independent review of 15:51 UTC on ZP-1669. Made-up data on one
machine. No pull request, merge, release, full regression, paid service or real payment. Nothing here asks for
acceptance.

Branch `vs11/zp-1666-refunds-as-decided`, on 64d0542: a22dce5 (credits), 94e7599 (holds, nightly, by hand), then
this folder.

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
| A fail-closed pooler guard, or prove a session-capable connection | `src/lib/session-hold.ts`. An address that says it is a pooler (`pgbouncer=true`, port 6543, "pooler" in the host name) is refused. Every other address is proved before the real hold: a hold that means nothing is taken and asked about from a second connection; if the second connection can take it too, the address shares connections and is refused. Used by payment holds, the nightly turn and `scripts/analytics-rollup.ts`. | With a real pgbouncer: `nightly-overlap` "a database address that shares connections" (transaction mode refused, session mode works, the proof itself on three kinds of address) and `payment-held` "a database address that shares connections" (no hold left behind) |
| Stop or mark every nightly step on lock loss | Once the turn is lost, or the business was left as too slow, every further question the steps ask the database is refused: the step in the middle stops there, the steps after it are "not run". The turn is asked about every 20 seconds (1 in the test). | `nightly-overlap` "the turn is lost while a step is in the middle" |
| Analytics rollup under the same lock | `scripts/analytics-rollup.ts` takes the same turn (979, 1), waits up to ten minutes, and runs nothing without it. **This script is also today's Grace Shop nightly job: see limits.** | `nightly-overlap` "the older nightly script" |
| A concurrent reject/overtake test proving no orphan asset | A photo written by a making whose draft did not keep it is removed (unless a draft or product shows the same file). | `studio-credits` "a photo that the draft does not keep is not left in storage" |
| Credit month boundary | Tested, no change needed: last month's use does not count, what is set aside does. | `studio-credits` "the monthly limit at the turn of a month" |
| Credit session concurrency | Through the app's own pages: the owner signed in twice and a manager. | `real-app` test 83 |
| By-hand returns | Credits paid by hand and paid back in full under the same number (`studio-credits.ts refund`) count as returned on the statement check. | `payment-held`, the last two tests |
| Thrown-away drafts editable | Refused where credits pay. | `studio-credits` "decision 1", last line |
| Label statement, real-AI and provider cases as blocked | `docs/architecture/vyra-start-coverage.md`: rows say BLOCKED with what unblocks them. | n/a |
| A fresh third pass at the exact tip, with commands | Section 4. | |

## 3. Tests on the final program (94e7599)

Each file alone, with `npx tsx --test --test-force-exit --test-concurrency=1 <file>` after
`source /tmp/env.sh; export GRACE_ENV=test`; real-app after `GRACE_MULTI_BUSINESS=true npx next build`.

| File | Result |
| --- | --- |
| `tests/studio-credits.test.ts` | 24 of 24 |
| `tests/studio-attempts`, `studio-checks`, `studio-products`, `ranking-nightly` | 8, 13, 6, 4 |
| `experiments/vs11-isolation/payment-held.test.ts` | 25 of 25 |
| `experiments/vs11-isolation/payment-across.test.ts`, `payment-once.test.ts` | 11, 9 |
| `experiments/vs11-isolation/nightly-overlap.test.ts` | 12 of 12 |
| `tests/vyra-bills.test.ts` | 17 of 17 |
| `experiments/vs11-isolation/real-app.test.ts` | 83 of 83 |
| `experiments/vs11-isolation/vyra-server.test.ts` | 15 of 15 |
| `tsc` | clean |

GitHub workflow runs for these commits: none (no pull request is open, on purpose). These are local runs, not CI.
Not run: the complete test set, the browser walk, statement and payment-rules files (their code did not change).

## 4. The separate checks

(filled in after they ran)

## 5. Limits and what was not tried

- **`scripts/analytics-rollup.ts` is Grace Shop's own nightly job.** With this change it runs nothing if its
  database address shares connections or the turn cannot be taken in ten minutes. Grace Shop's real address was not
  looked at (no access, on purpose). This must be looked at before this branch is ever joined with Grace Shop.
- The proof of a connection is a trial at the start. A pooler that gives one connection each at the trial and shares
  later would pass; the last check before money is counted (the hold is still this connection's) is unchanged.
- The pooler tests need pgbouncer on the machine and skip themselves without it (it was installed here by hand).
- A nightly step that is inside one long database statement when the turn is lost finishes that statement; it is
  stopped at its next question. A step that writes to photo storage between two questions is not stopped there.
- Two phones in `real-app`: in the kept run all 5 "thrown away while making" rounds were refused ("being made right
  now"); the other order is covered only by the function-level tests.
- By-hand website days that went back: there is no command to write that, so the statement check still says WRONG
  for them (it stops; it does not pass).
- The refund for an uncorrected mistake can be asked for on purpose: send a photo back as a mistake, then throw the
  draft away, and 25 come back although the photo may have been right. At most 25 for each photo, and the photo is
  not kept. Michael decided the refund includes throwing away; this is the other side of it.
- The message "The new look could not be made..." is shown while the draft is in its failed state; the next time the
  page asks for the draft's next step it is cleared. Not looked at on a screen.
- A first photo kept during a look is only named in the draft's notes; the owner's screen shows an empty place while
  the new look is being made (as before).
- Real AI, a real bank statement, a real payment provider: BLOCKED, not tried.
