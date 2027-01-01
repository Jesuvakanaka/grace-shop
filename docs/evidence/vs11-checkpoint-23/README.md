# Checkpoint 23 (1 January 2027): review of checkpoint 22

Answers the independent review of 14:38 UTC on ZP-1669. Verdict there: "Continue development. Withhold financial
acceptance." Nothing here asks for acceptance. Made-up data on one machine only; no pull request, merge, release,
full regression, paid service or real payment.

Branches (each on the one before, on 4afe20f):
- `vs11/zp-1676-receipts-reversals-dates` c88b44b
- `vs11/zp-1666-thrown-away-while-making` 9a7be02, then this folder and the documents

## What was found, shown and changed

| # | Finding | Before (output kept here) | After |
| --- | --- | --- | --- |
| 1 | Two receipt descriptions alike in their first 300 characters were both cut to 300 and kept identical. | `receipts-before-4afe20f.txt`: the review command tried to write two equal texts and the database refused with "The database refused." (the cut texts met the table's own rule; nothing was written, but only by that last line of defence, and a pair differing only in capitals or signs after the cut was not tried). | `reviewDistinct` compares what is kept. A description over 300 characters is refused (never cut); the two must differ in their letters and digits, so signs, spaces, capitals, digits of another script and look-alike letters do not make two receipts. `payment-held` test "two receipt descriptions must differ as they are kept". |
| 2 | $15 written down as gone back, $1 going back on the statement: a "look" line and exit 0. | `statement-before-4afe20f.txt`: `wrong: []`. | WRONG and exit 1 when what goes back under that number in that account is less, more, in another currency, or nothing. Several lines that add up to all of it pass. By hand (no amount written down): compared with the line that arrived. `statement` tests 11 and 13, and `payment-held` "the statement check as a person runs it: $15 written down as gone back and $1 going back" (real command, exit code). |
| 3 | 2027-02-31 accepted as a statement day. | same file: "Missing expected exception: 2027-02-31". | A statement day must exist in the calendar, be 2000 or later, and not be after today (the day the command runs, Zimbabwe time). One bad day makes the whole file unusable. Payment days typed on a bill were already checked against the calendar and against today; that is now tested too (`payment-held` "a payment day that the calendar does not have"). |
| 4 | Payment checking opens every business's database: privacy, residence, one-down-all-stop, growth. | Not a fault to reproduce. | No code. `docs/architecture/vyra-start-payment-boundaries.md`: what crosses today, three choices, seven questions for Michael. Receipt descriptions should carry no payer's name or phone number (operator guide); the program does not enforce that. |
| 5 | Found by me while going over AI credits (review priority "complete AI credit concurrency and partial delivery handling"): a draft thrown away in the moment a photo began to be made gave its credits back, then the photo was saved without a charge and the draft came back to life, with later photos free as well. | `credits-thrown-away-before-c88b44b.txt` (round 1 of 24: `GENERATING, HOLD CHARGE RELEASE, 1 photo(s), balance 95/0`) and `credits-late-making-before-c88b44b.txt`. | Throwing away looks again while holding the draft; a finished part is saved only while the draft is neither thrown away nor finished; a late failure does not turn such a draft into a failed one. `tests/studio-credits.test.ts`, the last three tests. |

## Tests run on the final program (9a7be02)

| File | Result |
| --- | --- |
| `experiments/vs11-isolation/statement.test.ts` + `payment-rules.test.ts` | 17 of 17 (`statement-and-rules-after.txt`) |
| `experiments/vs11-isolation/payment-held.test.ts` | 20 of 20 |
| `experiments/vs11-isolation/payment-across.test.ts`, `payment-once.test.ts` | 11 of 11, 9 of 9 |
| `tests/vyra-bills.test.ts` | 17 of 17 |
| `tests/studio-credits.test.ts` | 17 of 17 (`credits-after.txt`) |
| `tests/studio-attempts`, `studio-checks`, `studio-products` (each alone) | 8, 13, 6 |
| `experiments/vs11-isolation/real-app.test.ts` (fresh build) | 82 of 82 |
| `experiments/vs11-isolation/vyra-server.test.ts` | 15 of 15 |
| `tsc` | clean |

Not run: the complete test set, the browser walk, nightly-overlap (its code did not change).

## AI credits: what was tried at the same moment, and what was not

Tried, each several rounds, against a real database with made-up AI:

| Pair | Result |
| --- | --- |
| Two requests for 80 with 100 credits (was there before) | one set aside |
| A photo being made and the draft thrown away, 24 rounds with 0 to 5 ms between them | in all 24 rounds of the kept run the throwing away was refused ("being made right now"); the other order (thrown away first) did not come up in that run, so it rests on the ordinary refusal of work on a thrown-away draft |
| A making given up after an hour, draft thrown away, then the late photo arrives, or fails | not kept, not charged, draft stays thrown away |
| "Another look" tapped twice at once | 25 set aside once |
| Finish and throw away at once (two photos made, third failed) | one happens; 25 come back once |
| Throw away twice at once | given back once |
| Two requests under a monthly limit of 100 | one set aside |
| Money for 100 credits going back while 80 are set aside | never below nothing; 20 or 100 taken back, by order |

Not tried:
- the same through the app's own pages with two signed-in people (these tests call the program's functions directly);
- a server that stops between the AI's answer and the saving (the answer is paid by Vyra and lost; the credits stay
  set aside until the owner tries again or throws the draft away: read in the code, not tested here);
- a finished (approved) draft with a late photo: the program cannot reach that state, because a draft in the
  middle of its photos cannot be finished; the guard for it is there but no test reaches it;
- today's Grace Shop (no credits): that path was left exactly as it was;
- real AI, real money.

## Statement check: what is still limited

- Two true lines exactly alike (for example two returns of 7.50 on one day) are read as one line and its copy; the
  check then says WRONG (too little went back). It stops rather than passes, but a person has to look.
- Money going back without the arriving line on the statement passes for a bill written down as gone back when the
  amounts agree (a statement may begin after the arrival).
- A day after "today" is judged by Zimbabwe's day; a bank in a later time zone could be refused for a few hours.
- By hand and gone back, with no arriving line on the statement: only "look", because no amount is known.
- Made-up statements only. No bank's real export was read.
- The 300-character rule is in the program, not in the database (the database only refuses two equal texts).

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
