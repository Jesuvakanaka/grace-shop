# Checkpoint 22 (1 Jan 2027)

Answer to the review of checkpoint 21 (11:50 and 11:58) and Michael's two payment decisions. Local only: throwaway
PostgreSQL databases, the operators' real commands as their own processes, the real app on this machine, made-up data.

## Why the three faults were missed

| Fault | What my checkpoint 21 tests covered | Why that could not find it |
|---|---|---|
| Two names for one bank destination | Accounts `ecocash` and `bank`, which really are two places | The program compared the account's name. No test had two names for one place, so the comparison was never wrong in a test |
| Nightly work ran without its turn | Four copies at once; a business whose database cannot be reached | The rule "if the turn cannot be taken, run anyway" was added minutes before the report to bring back a lost message. Only "cannot be reached" was tried, never "reached, and the turn refused" |
| "Six people" approving | Six requests carrying ONE owner's sign-in; helper changes made inside the program, their errors thrown away | It was not six people. And the app answers a helper with "forbidden", which the test never saw because it did not go through the app for them |

## 1. Payments (ZP-1676, ZP-992, ZP-1556) — branch `vs11/zp-1676-held-until-two-receipts`

| File | What it is |
|---|---|
| `payment-held-before-eff2291.txt` | the new `payment-held.test.ts` on the earlier program: 8 of 10 fail |
| `payment-held-before-eff2291-by-hand-rerun.txt` | test 5 again (its first "before" run failed for a wrong reason: a table the test cleared did not exist yet) |
| `payment-held-after.txt`, `payment-across-after.txt` | after: 11 of 11 and 11 of 11 |

What each "before" failure means, read from its output:

- Test 1 (one account, two names): **the second business was switched on in the database.** This is the reviewer's
  finding, now shown on PostgreSQL with the real commands.
- Test 2: the set-up accepted one destination under two names.
- Tests 3, 4, 8 (different accounts; same moment; four businesses): two or three businesses switched on. Under the rule
  of checkpoint 21 this was intended; under Michael's decision it is wrong.
- Test 5 (by hand): the earlier program already refused these. It fails only because there was no way to review.
- Test 7: the check said "adds up" for one number counted at two businesses.
- Test 9: the earlier program had no limit on waiting; it waited and then counted the payment. Not a fault by itself.
- Test 10 passed before as well: I suspected that work stuck for over two minutes could let a second business in. It did
  not happen on the earlier program either (the stuck work is ended by its own time limit). Kept as a guard.

What was tried after the change (each with `MP 12` / `mp12` / ` Mp 12 ` spellings where it says "typed differently"):

| Case | One after the other | Same moment |
|---|---|---|
| bill, bill, same destination under two names (old bill/new bill, both orders) | refused, written on the bill, retry refused, review does not lift it | four businesses at once, two rounds: one wins |
| bill, bill, two destinations | held; journal unchanged; freed by a review; repeat harmless; third business held again; review of one of two not enough | three rounds: one wins, one held |
| by hand (website, credits) and bill, all 8 mixed pairs | held, journal unchanged, freed by a review, repeat harmless | not tried for the mixed pairs |
| by hand, by hand (website/website, website/credits, credits/credits) | as above | one wins |
| what is not a review | same receipt twice, empty receipts, a business that never counted the number: all refused | |
| waiting | a claim that waits longer than its time stops with nothing switched on; a later try works | |
| stuck work | never two; afterwards exactly one | |

**Not tried:** two database servers; more than four businesses; the mixed by-hand pairs at the same moment; a review
written at the very moment of a claim; a payment that went back and is then claimed elsewhere; real receipts (a review is
a person's written word, the program cannot see a receipt); the real two-minute wait (tried with 6 to 24 seconds).

**Choices of mine in this, for Michael:** (a) inside ONE business a number still counts once and no review lifts it;
(b) the same destination across businesses is refused and no review lifts it; (c) one person can write the review and
the payment (no second person is enforced).

## 2. Nightly work (ZP-979) — branch `vs11/zp-979-no-turn-no-run`

`nightly-before-eff2291.txt`: the new test fails, 5 of 6 pass: with the turn held by another copy and the database cutting
the wait short, **the work ran anyway** and reported `Done: 1 of 1`. `nightly-after.txt`: 6 of 6. Now nothing runs and
nothing is written, each step is reported as `failed, not run, the turn could not be taken`, a second try is the same, and
once the turn is free a run does the work. A business that cannot be reached is reported the same way (server tests 15
of 15). Also: the turn is now kept for as long as the program lives, and a turn that arrives after the business was
given up on is not begun.

**Not tried:** that last point (a turn arriving late) has no test. Two servers. Google's database.

## 3. Approvals (ZP-1331) — branch `vs11/zp-1331-separate-sign-ins`

The test now signs in the owner three times and a manager three times (six different passes, checked), and two helpers.
Everything goes through the app.

- `approvals-before-eff2291-program.txt`: on the earlier program the new test fails with a **real fault**: a manager's
  save was answered "Something went wrong" (500) because the database ended it (deadlock) when it met a taking-off. Nothing
  wrong was stored; the person had to try again. Cause: taking a product off wrote the offer before holding the product.
  Now every save holds the product, then the offer.
- `approvals-after.txt`: passes (run 5 times in a row after the correction; the whole file 82 of 82).
- Six sign-ins, one product: the yes is written once, under the name of the person whose yes it was.
- Sixteen rounds within a few hundredths of a second: three yeses for $40, a manager saving $65 from another sign-in,
  the owner taking it off, two signed-in helpers trying to change it, and two changes made inside the program by somebody
  who may not approve. Checked every round: each helper is answered "forbidden" and nothing of theirs is written; each
  inside change is kept as waiting under its own name and price; the manager's save is either written as that manager's
  yes for $65 or refused with nothing written; at most one yes for $40 is written and only as the very first thing;
  people are told yes exactly when a yes is written; the website shows exactly what the last written line says; the
  shop's public page agrees; the other website and the stock are unchanged.
- What really happened in the saved run is printed in the file (for example: a yes won in 7 of 16 rounds, the manager's
  save in 5). The test fails if no yes ever wins or every yes wins.

**Not tried:** more than eight sign-ins; photos or names changing (price only); a helper role that may change a product
on a website (the app has none today); two managers.

## 4. Against an account statement (ZP-1676) — branch `vs11/zp-1676-statement-match`

`bills.ts statement <file> <accounts>`: every counted payment of every business against a made-up statement.
`statement.test.ts` 5 of 5 (no database), and one run through the real command with two businesses in
`payment-held.test.ts`. Stops for: no line, not arrived, gone back, another amount or currency, one line for two counted
payments. **Not tried:** any bank's or EcoCash's real export; more than a few lines; by-hand lines can only be matched by
number.
