# Checkpoint 22 (1 Jan 2027)

Answer to the review of checkpoint 21 (11:50 and 11:58) and Michael's two payment decisions. Local only: throwaway
PostgreSQL databases, the operators' real commands as their own processes, the real app on this machine, made-up data.

Before this was reported, a separate check that had not seen the work was given the code and the first draft of this
page, and told to break the work and to test every sentence against the tests (Michael, 1 Jan 12:42). It found six more
faults and marked about a dozen sentences as wider than their tests. Its findings are section 5; its own test files are
in `fresh-check/` (as text; they pass when a fault is reproduced, and `fresh-*-on-1f38053.txt` shows them all passing on
the program as it was before the corrections; `fresh-stuck` was a control and has no saved run).

The corrections were then given to a second separate check in the same way. The main lock held up; it found further
gaps (section 5, second table; its files are in `fresh-check-2/`, without saved runs: its report gave the outputs). Those
are corrected too. **The corrections made after the second check have not been checked a third time.**

Every "after" file here was run on the working tree that became the tip of `vs11/zp-1676-after-second-check`.

## Why the three faults of checkpoint 21 were missed

| Fault | What my checkpoint 21 tests covered | Why that could not find it |
|---|---|---|
| Two names for one bank destination | Accounts `ecocash` and `bank`, which really are two places | The program compared the account's name. No test had two names for one place |
| Nightly work ran without its turn | Four copies at once; a database that cannot be reached | "If the turn cannot be taken, run anyway" was added minutes before the report to bring back a lost message. Only "cannot be reached" was tried, never "reached, and the turn refused" |
| "Six people" approving | Six requests carrying ONE owner's sign-in; helper changes made inside the program, their errors thrown away | It was not six people, and what happened to the helpers was not looked at |

## 1. Payments (ZP-1676, ZP-992, ZP-1556)

Branches `vs11/zp-1676-held-until-two-receipts` (ee83e1e), `vs11/zp-1676-after-fresh-check` (975e1c4) and `vs11/zp-1676-after-second-check` (tip).

Before, on eff2291 (`payment-held-before-eff2291.txt`, the first ten tests of `payment-held.test.ts` as they were then;
test 10 was later shortened from 135 to 30 seconds): 8 of 10 fail.

- Test 1, one account under two names: **the second business was switched on in the database** (`kuda ... paid ... Bank (new name), MP12`).
- Test 2: the set-up accepted one destination under two names.
- Tests 3, 4, 8 (different accounts; same moment; four businesses): two or three businesses switched on. Intended under
  the rule of checkpoint 21; wrong under Michael's decision.
- Test 5 (by hand): first run failed for a wrong reason (a table the test clears did not exist). Run again
  (`...-by-hand-rerun.txt`): it fails at the word HELD. The earlier program refused these pairs already, with other
  words; the review step that follows in the test did not exist.
- Test 7: the check said "adds up" for one number counted at two businesses.
- Test 9: the earlier program had no limit on waiting. Not a fault by itself. (Its 120 seconds are the test's own blocker ending.)
- Tests 6 and 10 passed before as well. For test 10 I had suspected that stuck work could let a second business in; under
  the database's usual settings it did not. Section 5 shows where it did.

After (`payment-held-after.txt` 17 of 17, `statement-and-rules.txt` 14 of 14 of which 4 are the rules for numbers and accounts, `payment-across-after.txt` 11 of 11, `payment-once-after.txt` 9 of 9,
`bills-plans-credits-after.txt` 41 of 41). What is tried, and no more than this:

| Case | What the tests show |
|---|---|
| One account, two names, spaces and capitals differ (old bill then new bill) | second business refused, written on its bill, a review written, retried twice: still refused, journal unchanged. The other order (new, then old): refused and not switched on (only that is checked) |
| One account written differently, through the real commands: holder with "(Pvt) Ltd"; bank's name before the number; "Acc. no 000-111"; a branch code before or after the number; a street number and extra zeros; EcoCash with country code | refused as the same account; a review does not lift it; for the six bank wordings the set-up refuses to hold both (not checked for EcoCash) |
| The account rule by itself (`payment-rules.test.ts`, no database) | 17 pairs of one account taken as the same (other scripts' digits, a merchant code of five digits, a till of two); 6 pairs of two accounts not the same; 3 pairs of two accounts that wrongly look the same |
| Two accounts with other digits | held, not refused |
| Two destinations, bills | held, journal unchanged; not a review: the same receipt twice, receipts of one letter, a business that never counted the number; after a review the payment counts, a repeat changes nothing; a third business is held again, and reviewing only one of the two earlier uses is not enough; the first business cannot use the number for a second bill |
| Two destinations, same moment, nobody reviewed | three rounds: one wins, the other held |
| Four businesses, same moment, accounts `ecocash, bank-new, bank, ecocash` | two rounds: exactly one switched on (the test does not check why each of the others lost) |
| By hand: first use at moyo as website, credits or bill; second at kuda as website, credits or bill (8 pairs, all but bill/bill) | held, journal unchanged, freed by a review, repeat harmless. Always moyo first |
| By hand at two businesses, same moment (3 pairs) | one wins (only the number of winners is checked) |
| A number typed `MP-7712`, `MP 7712`, `mp7712.`, `MP/77.12`, `MP.7712`, with Arabic digits, with Cyrillic letters that look Latin; by hand `EC-900.1` / `ec 9001` | one number, across businesses, inside one business, by hand and on a bill |
| A number stored on a BILL from before, with its dash | counts across businesses and inside the business (inside: only that it is refused is checked). Not tried for a stored by-hand line |
| A two-character number by hand | held, reviewed, counted |
| Waiting | with 6 and 24 seconds allowed (not the real 120): stops with nothing switched on; a later try works |
| Work stuck 30 seconds, another business claims | never two; after both try again, exactly one |
| Database ends idle transactions after 3 s while the work is stuck | the holds are still there after 9 seconds (this is what was lost before); never two |
| The hold connections are ended by hand while the work is stuck | the other business gets in and is counted; the first one's work, when it goes on, is undone with "the hold ... was lost in the middle" and exits 1; never two; the check adds up |
| Quiet connections ended after 3 s, work takes 9 s, nobody else claims | with a word every second: counted. With a word every 60 s: undone, journal unchanged |
| Something has the reviews table for itself | the claim ends inside its time with nothing switched on; a later try works |
| The check | STOP for one number at two businesses without a review; "look" with the reviewer's name after one |

**Not tried:** two database servers; more than four businesses; a bill and a by-hand line at the same moment; a database
address that goes through a pooler (two programs could then share one connection and both believe they hold the number:
such an address must not be used, and nothing refuses it yet); a review written
at the very moment of a claim; a payment that went back and is claimed elsewhere; a business that is not in the directory
(it is never asked); work that finishes late rather than being ended by its own limit; a connection lost in the few
thousandths of a second between the last look at the holds and the step being kept.

**Limits that are not faults of a test but of the idea:**
- The program cannot see a receipt. A review is what a person writes: two descriptions of at least eight characters that
  differ. One person can write the review and the payment.
- "The same account" is judged from all the digits in how the account was written on each bill: the same when the
  digits of one are found inside the digits of the other (whole, or without zeros in front; fewer than five digits must
  be the whole of the other; no digits: the letters). An account written with other digits is not seen as the same. Two
  accounts of which one number sits inside the other are refused wrongly.
- The person types which account the money went to. If that is typed wrong at the second business, the claim is held
  instead of refused, and a review would free it.
- `MP0012` and `MP12` are two numbers; so are `Ref MP12` and `MP12`.
- So: the refusal for "the same account" is a help, not a proof. What stands between one payment and two businesses,
  when the number matches, is the hold and the person who reviews.

**Choices of mine for Michael:** inside ONE business a number counts once and no review lifts it; the same account
across businesses is refused and no review lifts it; no second person is enforced for a review.

## 2. Nightly work (ZP-979)

Branches `vs11/zp-979-no-turn-no-run` (820487e) and the tip.

`nightly-before-eff2291.txt`: 5 of 6; with the turn held by another copy and the database cutting the wait short, **the
work ran anyway** and reported `Done: 1 of 1`. `nightly-after.txt`: 9 of 9; `vyra-server-after.txt`: 15 of 15 (it holds
the case of a business that cannot be reached).

Now: no turn, no run. Tried with one cause (another copy has the turn and the database cuts the wait short); a database
that cannot be reached is in the server tests. All three steps are reported `failed, not run, the turn could not be
taken` (asserted for each), nothing is written, a second try is the same, and a run after the turn is free does the work. The turn is held by one
connection for as long as it lives, and looked at again before every step.

- Database ends idle work after 3 seconds while the counting waits: the turn stays; a second copy waits; both end well
  with the counts of one run.
- Quiet connections are ended after 3 seconds while the counting waits 9: the turn says a word every second and stays;
  the first copy ends well with the counts of one run; the second never runs beside it (it ends well or reports "not run").
- The turn's connection is ended by hand in the middle: the step that is running finishes (asserted), the two steps after it are
  not run and say so, the run reports failure, a later run works.

**Not tried:** a turn that arrives after the business was given up on (there is a line for it, no test); two servers;
Google's database. A pooler in the database's address (as for payments).
**Not covered at all:** a step that is already running when the turn is lost is not stopped; after "took longer and was
left" that business's steps may go on unseen until the program ends; the older one-shop job
`scripts/analytics-rollup.ts` takes no turn.

## 3. Approvals (ZP-1331)

Branch `vs11/zp-1331-separate-sign-ins` (5489ecd) and the tip.

What the test is: TWO approver accounts (the owner and one manager), each signed in three times more than a second
apart, which gives six different passes (checked), as from six phones; and two helper accounts signed in once each. It is
not six people.

- `approvals-before-eff2291-program.txt`: the new test on the program as it was (the test file was newer, the built app
  was the earlier program; the file does not itself name the build). A manager's save was answered "Something went
  wrong" (500); the log shows the database ending it as a deadlock (40P01). The log does not show which two requests
  met. From the code: taking a product off wrote the offer and then needed the product, a yes holds the product and then
  the offer. Now every save holds the product, then the offer. After the correction, earlier forms of the test passed in 9 of 10
  runs; the one failure was the test's own demand that a yes wins at least once (it had not, in 16 rounds), which is why
  the yeses now start first in every second round. The test in its final form ran once, inside the whole file:
  `real-app-after.txt` (82 of 82).
- Six passes, one product: all answered; at least one told yes; the yes is written once, under the owner's or the
  manager's name, and the website names the same person. Several people can be told yes for the one written yes.
- Sixteen rounds, started within about a tenth of a second of each other (in every second round the yeses start first):
  through the app: three yeses for $40, a manager's save at $65, the owner taking it off, two helpers trying to change
  it. Not through the app: two changes at $70 and $75 made inside the program by somebody who may not approve, taking
  the same locks as the app (no screen leads there today).
  Checked every round: helpers are answered "forbidden", nothing of theirs is written, the product is unchanged (they
  are stopped at the door and never reach the code that changed); each inside change is written as waiting under its own
  name and price (any error fails the test); the manager's save is either written as that manager's yes for $65 or
  answered 409 with nothing written; the taking-off is done or answered 409; at most one yes for $40 is written, only as
  the first thing written in the round; somebody is told yes exactly when one yes is written; the website shows what the
  last written line says; the public page agrees; the other website and the stock are unchanged.
  The saved run: a yes won in 11 of 16 rounds, the manager's save in 8. The test fails if no yes or every yes wins.

**Not tried:** more than eight passes; photos or names changing (price only); two managers; a helper's change through
the app (the app has no such way today, so the part of `saveOffer` for somebody who may not approve is not driven by the
app in any test). **Changed behaviour, not measured:** taking a product off now waits behind anything that holds the
product (a sale, an edit).

## 4. Against an account statement (ZP-1676)

Branch `vs11/zp-1676-statement-match` (1f38053) and the tip. `statement-and-rules.txt`: 10 statement tests (no
database); one run through the real command with two businesses, including an account that is not named, is test 11 of
`payment-held.test.ts`.

`bills.ts statement <file> <accounts>`: for the accounts the person names, every counted payment must stand on a settled
line of its own. Stops for: no line; not arrived; gone back (as the only line; as a second line after the arrival; or any line that
takes money back under a number that is counted, whatever its amount or account); another amount or currency; one line for two counted payments (also when the export holds the line twice); a line for
an account that was not named. A payment counted into an account that was not named is **not judged**; the command says
how many and no longer says "every payment stands".

**Not tried:** any bank's or EcoCash's real export; more than a few lines. **Limits:** a by-hand line is matched by its
number only (the amount is shown for a person to compare; a line of 0.00 is refused); a reversal that carries another
number ("REV MP 12") is only shown as a line to look at; a payment written as returned is not counted as matched,
wrong or not judged: what the statement shows for it goes under "look".

## 5. What the separate check found, and what was done

| Found (reproduced by it with real runs on 1f38053) | Done |
|---|---|
| One bank account with the holder or number written a little differently was only held; a review then switched on two businesses | judged by the account number's digits; refused; tested with four wordings |
| `MP-7712`, `MP 7712`, `MP7712.` counted as three payments | numbers compared by letters and digits only, old stored numbers too |
| With a database that ends idle work, the holds ended while work was stuck: two businesses on, and the first was told "refused" although counted | holds are connection-bound, not open transactions; looked at again as the last thing before a step is kept |
| Nightly: same cause; a second copy ran beside the first | same change; looked at before every step |
| Statement: arrival and reversal as two lines not noticed; a returned payment's line reused; a doubled line reused; unnamed accounts passed in silence | all four corrected, tests added |
| A short by-hand number was held and could not be reviewed | can be reviewed |

Second check (on 975e1c4):

| Found | Done |
|---|---|
| An account with a branch code beside its number, extra zeros, a street number, or fewer than six digits was only held; a review then switched on two businesses | rule changed to "the digits of one inside the digits of the other"; 17 pairs tested |
| A number typed with Arabic digits or Cyrillic look-alike letters was another payment | read as what it looks like |
| Statement: a reversal of another amount or in another account not mentioned; a by-hand payment standing on a line of 0.00 | a reversal under a counted number is WRONG; 0.00 refused; unused lines are shown |
| Something that ends quiet connections ended the nightly turn, and a payment's holds (the payment was undone, never half done) | the turn and the holds say a word every 20 seconds |
| The first read of a claim had no time limit | it has |
| A review stored before numbers were compared by letters and digits no longer matched | compared the new way |
| It also named: a pooler address, the operator typing the wrong account, `check` being looser than the claim for by-hand reviews, by-hand lines stored as `V-...` being left out of the checks | not changed; listed above as limits or here |

Suspicions the first check could not reproduce are listed under "Not tried" and "Limits" above. Sentences it marked as too wide were
rewritten here; evidence files it found missing (`vyra-server`, the whole `real-app` run) are now in this folder.
