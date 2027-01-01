# Checkpoint 23 (1 January 2027): review of checkpoint 22

Answers the independent review of 14:38 UTC on ZP-1669. Verdict there: "Continue development. Withhold financial
acceptance." Nothing here asks for acceptance. Made-up data on one machine only; no pull request, merge, release,
full regression, paid service or real payment.

Branches (each on the one before, on 4afe20f):
- `vs11/zp-1676-receipts-reversals-dates` c88b44b
- `vs11/zp-1666-thrown-away-while-making` 9a7be02 (documents 232310b: the tree the two separate checks read)
- `vs11/zp-1676-after-fresh-check-23` 7168637 (payments), cc135cd (credits), then this folder

Two separate checks that had not seen the work read 232310b and this report's first draft. Both found real faults
(section "What the separate checks found"). **The corrections made after them were not checked a third time**,
except that the checks' own scenarios were run again on the corrected program.

## What was found, shown and changed

| # | Finding | Before (output kept here) | After |
| --- | --- | --- | --- |
| 1 | Two receipt descriptions alike in their first 300 characters were both cut to 300 and kept identical. | `receipts-before-4afe20f.txt`: the review command tried to write two equal texts and the database refused with "The database refused." (the cut texts met the table's own rule; nothing was written, but only by that last line of defence, and a pair differing only in capitals or signs after the cut was not tried). | `reviewDistinct` compares what is kept. A description over 300 characters is refused (never cut); the two must differ in their letters and digits, so signs, spaces, capitals, accents, digits of another script and letters that look like another letter or digit (O and 0; I, l and 1; the Cyrillic and Greek capitals in the table) do not make two receipts, while a sign between two digits counts (150 is not 1.50). A line break or an unseen sign in a receipt or a reviewer's name is refused. `payment-held` test "two receipt descriptions must differ as they are kept". |
| 2 | $15 written down as gone back, $1 going back on the statement: a "look" line and exit 0. | `statement-before-4afe20f.txt`: `wrong: []`. | WRONG and exit 1 when what goes back under that number in that account is less, more, in another currency, or nothing. Several lines that add up to all of it pass. A line that takes exactly another arrival's amount back under the same number belongs to that arrival; a line dated before the payment is not this payment's; another amount arriving is WRONG. By hand and gone back is only reachable in the pure function (no command writes it): there everything that arrived is the measure. `statement` tests 11 and 13, and `payment-held` "the statement check as a person runs it: $15 written down as gone back and $1 going back" (real command, exit code). |
| 3 | 2027-02-31 accepted as a statement day. | same file: "Missing expected exception: 2027-02-31". | A statement day must exist in the calendar, be 2000 or later, and not be after today (the program's own day, which is Zimbabwe's; no test moves the clock). One bad day makes the whole file unusable. Payment days typed on a bill were already checked against the calendar and against today; that is now tested too (`payment-held` "a payment day that the calendar does not have"). |
| 4 | Payment checking opens every business's database: privacy, residence, one-down-all-stop, growth. | Not a fault to reproduce. | No code. `docs/architecture/vyra-start-payment-boundaries.md`: what crosses today, three choices, seven questions for Michael. Receipt descriptions should carry no payer's name or phone number (operator guide); the program does not enforce that. |
| 5 | Found by me while going over AI credits (review priority "complete AI credit concurrency and partial delivery handling"): a draft thrown away in the moment a photo began to be made gave its credits back, then the photo was saved without a charge and the draft came back to life, with later photos free as well. | `credits-thrown-away-before-c88b44b.txt` (round 1 of 24: `GENERATING, HOLD CHARGE RELEASE, 1 photo(s), balance 95/0`) and `credits-late-making-before-c88b44b.txt`. | Throwing away looks again while holding the draft; a finished part is saved only while the draft is neither thrown away nor finished; a late failure does not turn such a draft into a failed one. `tests/studio-credits.test.ts`, the last three tests. |

## What the separate checks found (on 232310b), and what was done

| Found (reproduced by the check) | Done |
| --- | --- |
| **Serious.** Statement check exit 0 with two businesses on one number: moyo's $15 "gone back" with only $7.50 back, made to look whole by the line that took kuda's $7.50 back. | Corrected (7168637). `statement` test "a return is not made whole by a line that takes another arrival back" and `payment-held` "two businesses, one number" (real commands, exit 1). |
| A line taking money back in 2000 satisfied a return of 2027; $20 arriving with $15 back passed. | Corrected, same test. |
| Receipts: 150 and 1.50, or 1/12 and 11/2, judged the same receipt; O/0, l/I, an accent judged two receipts. | Corrected: `receiptKey`, `payment-rules` test "two receipt descriptions". One more letter, or the same words in another order, still pass as two: no rule on a text can know. The person who reviews is the protection. |
| A reviewer's name with a line break forged a line of `check` output. | Refused now (`payment-held` "a reviewer's name or a receipt with a line break"). |
| A bill paid again with another (even future) day said "Already written". | Now "already written down with other details", exit 1 (same test). |
| Statement messages counted lines without comments and empty lines. | File's own line numbers (`statement` test). |
| By hand and gone back: verdict depended on the order of lines; and no command can write that state. | Order no longer matters (pure test). Unreachable from the commands: said so above. A by-hand credit payment that is paid back (`studio-credits refund`) and whose money went back stays WRONG on the statement check for good: it stops rather than passes, and is not corrected. |
| **Credits.** A making given up as too slow that answers after a second try made all three photos wiped two paid photos (50 credits for nothing). | Corrected (cc135cd): such a making keeps nothing. `studio-credits` test "a making that was given up answers after the draft went on without it". |
| A paid "another look" was charged, then the late answer put the old photo back. | Same correction, same test. |
| A late failure of a given-up making took the turn of the making really running, so the draft could be thrown away under it. | Corrected, same test. |
| A photo sent back as a mistake, the correction fails, the owner finishes: 25 charged for a photo that is not there. | The charge is undone at finishing, once (`studio-credits` "a photo sent back as a mistake that could not be made again"). My reading of the approved rule "Vyra's mistake is corrected free"; for Michael to confirm. Not done for "another look" (the owner's own choice) or when the draft is thrown away: questions for Michael. |
| My sentence "a finished draft with a late photo cannot be reached" was false. | Reachable (finish after a failure while a given-up making is out). The guard holds; now tested in the first of those two tests. |
| My sentence "Grace Shop's path was left exactly as it was" was inexact (a late failure no longer marked a thrown-away draft failed there). | That path is back to exactly what it was before 9a7be02. Without credits a thrown-away draft can still be changed by a late answer, as before: not touched, because it is today's Grace Shop. |
| A thrown-away draft can still be edited (notes, price, name). No credits move. | Not changed (shared with Grace Shop). Listed. |
| Smaller: the 300 limit counts emoji double; a trailing unseen space was kept (now refused); a refused bill payment of year 0000 is stored as 1900. | First and last not changed. |

What held under the checks: about 700 random rounds of credits actions overlapping (no unpaid part, no balance below
nothing, journal always equal to the balance, no deadlock); the other order of "thrown away, then made" (53 of 60
rounds); impossible days on every money command; amounts of nothing, negative or oddly written on a statement.
The checks' scratch tests and outputs are in `fresh-check/` (as `.txt`; `credits-*-after.txt` are their own
scenarios run again on the corrected program: S1 to S4 and S7 no longer show their fault; S9 "fails" only on its own
last line, which sets a limit of -5).

## Tests run on the final program (cc135cd)

| File | Result |
| --- | --- |
| `experiments/vs11-isolation/statement.test.ts` + `payment-rules.test.ts` | 21 of 21 |
| `experiments/vs11-isolation/payment-held.test.ts` | 22 of 22 |
| `experiments/vs11-isolation/payment-across.test.ts`, `payment-once.test.ts` | 11 of 11, 9 of 9 |
| `tests/vyra-bills.test.ts` | 17 of 17 (on 7168637; the later commit changed no bill code) |
| `tests/studio-credits.test.ts` | 19 of 19 |
| `tests/studio-attempts`, `studio-checks`, `studio-products` (each alone) | 8, 13, 6 |
| `experiments/vs11-isolation/real-app.test.ts` (fresh build) | 82 of 82 |
| `experiments/vs11-isolation/vyra-server.test.ts` | 15 of 15 |
| `tsc` | clean |

Not run: the complete test set, the browser walk, nightly-overlap (its code did not change).

## AI credits: what was tried at the same moment, and what was not

Tried against a real database with made-up AI, by calling the program's functions (not through the app's pages):

| Case | Rounds | Result |
| --- | --- | --- |
| Two requests for 80 with 100 credits | 1 | one set aside |
| A photo being made and the draft thrown away, 0 to 5 ms apart | 24 | every round of the kept run: throwing away refused. The other order was seen by the separate check (53 of 60) |
| A making given up after an hour; draft thrown away; the late photo arrives, or fails | 1 each | not kept, not charged, stays thrown away |
| Given-up making answers after a second try finished; after a paid new look; after the draft was finished; fails while a second making runs | 1 each | nothing wiped, nothing changed, turn kept |
| "Another look" twice at once; finish and throw away at once; throw away twice at once; two requests under a monthly limit; money going back while credits are set aside | 6 each | once each; never below nothing |
| A mistake sent back, correction fails, finish | 1 | 25 back once |
| Random overlapping rounds (the separate check's own, run again after the corrections, with given-up makings) | 150 + 60 + load | no fault |

Not tried:
- two signed-in people through the app's pages;
- a server that stops between the AI's answer and the saving (read in the code: Vyra pays for the answer, the
  credits stay set aside until the owner tries again or throws the draft away);
- two changes to one draft inside the same thousandth of a second (the program tells changes apart by their time);
- the monthly limit across the end of a month;
- real AI, real money.

## Statement check: what is still limited

- Two true lines exactly alike (two returns of 7.50 on one day) read as one line and its copy; the check then says
  WRONG. It stops rather than passes, and a person has to look.
- Money going back without the arriving line on the statement passes for a bill written down as gone back when the
  amount agrees and the day is not before the payment's.
- A return whose part equals another arrival's amount under the same number is said to be WRONG even when true.
- A payment into an account that was not named is NOT JUDGED, also when it was written down as gone back.
- A bank that gives a return another number ("REV MP 12") is not understood. Made-up statements only.
- The 300-character rule and the one-line rule are in the program, not in the database.

## Still open from checkpoint 22 (unchanged)

A database address that pools connections defeats the holds and is not refused; an operator typing the wrong
account; `check` looser than the claim for by-hand reviews; by-hand lines stored as `V-...`; steps continuing after
"took longer and was left"; `scripts/analytics-rollup.ts` without a turn.

## Decided by Michael today (14:40 UTC)

The same payment number into the same account is refused for good, with no exception. One person may write both
the review and the payment.

## Not started in this checkpoint

Accountant and auditor permissions (the roles themselves wait for Michael); international tax and privacy in the
program (questions written down, nothing built); the remaining feature coverage beyond credits.

## Questions for Michael from this checkpoint

1. A photo sent back as a mistake that could not be corrected is not charged when the owner finishes without it.
   Right? And the same when the owner throws the whole draft away?
2. "Another look" that fails: the new 25 come back; the first photo, which the owner chose to replace, stays charged
   although it is gone. Keep, or give that back too?
3. The country questions in `docs/architecture/vyra-start-payment-boundaries.md`.
