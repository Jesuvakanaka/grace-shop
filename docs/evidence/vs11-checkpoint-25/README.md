# Checkpoint 25 (2 January 2027): refunds bound to their payment, room for payment commands, nightly overlap

Answers Michael's message of 2 January 08:40 UTC and the independent review of checkpoint 24 (Linear comment of
08:38 UTC). Made-up data on one machine. No pull request, merge, release, full regression, paid service or real
payment. Nothing here asks for acceptance.

Branch `vs11/zp-1666-refunds-bound-to-funding`, on 8336d54: 52875a5 (refunds bound to their payment), 693fdf5 (the
payment number held at the own business), c8492e5 (the nightly wait), a71f45d (corrections after the separate check),
then this folder and one test correction.

## 1. Every way credits can leave or come back, and what is tested

| Way | Rule now | Test |
| --- | --- | --- |
| Money paid back for by-hand credits (`studio-credits.ts <business> refund <credits> <payment> <who> [refund number]`) | The payment must have bought credits by hand at this business. All its refunds together are never more than it bought, and never more than the credits that are left. A part refund carries the number of the money sent back; the same again changes nothing; one refund number pays back one payment | `payment-held`: "the reviewer's case", "part refunds", "refunds at the same moment", "credits in use cannot be paid back" |
| The same through the library (`postIn(..., 'REFUND', ...)`), which is what the review ran | Refused: "must name the payment" | `studio-credits` "a payment counts once..." |
| A refund against a payment that paid a BILL | Refused, with the bill command to use | "the reviewer's case" |
| A bill's money goes back (`bills.ts returned`) | As before: once per bill, at most the bill's credits, only what is left; the rest is "owed" | `vyra-bills` (existing) |
| A charge undone by hand (`reversal`) | Never more than was charged and not given back yet | "the reviewer's case", `studio-credits` |
| Credits set aside are freed (draft thrown away, look failed) after their bill's money went back | Taken for that bill first (a REFUND line named after the bill), the rest to the owner | `vyra-bills` "...while its credits are set aside" |
| A charge is undone (uncorrected AI mistake, Michael 1 Jan) after the bill's money went back | The same | `vyra-bills` "...after its credits were used" |
| New credits bought after a bill's money went back, then set aside, freed, charged or undone | NOT taken for the old bill: only credits set aside or charged BEFORE the money went back are (corrected after the separate check) | same test |

Before, on 8336d54: `refunds-before-8336d54.txt` (refund A 50 accepted, exit 0; a second part taken as new; six at once;
a part refund stops the statement check) and `owed-credits-before-8336d54.txt` (80 and 25 credits given to the owner
that nobody had paid for). The fourth refund test ("credits in use") failed before only on the wording of the message:
it is new coverage, not a correction.

## 2. Statement check with part refunds

By-hand credits have no amount in the books, so a part refund is checked as a share: `back` of `of` credits paid back
means the same share of the money that arrived must have gone back, under the payment's number or under the refund's
own number. Test: `payment-held` "the statement check with part refunds" (same share passes; less, more, nothing, or
money going back with no arrival stop the check; all parts paid back passes only with all the money gone back).

## 3. Room on the database server (ZP-976)

A payment command kept one connection at every business (N + 1). It now holds the number at its OWN business for the
whole of its work and looks at each other business for a moment under that business's lock for the same number: two
connections while it works, however many businesses (`payment-held` "keeps two connections open at its own business
and none at the others"). Why one payment number still counts at one business only is written at the top of the loop
in `server/payment-claims.ts`. Two commands for one number that meet: the one whose business is later in the list
lets its hold go and begins again.

Tests that try this: `payment-held` (32: two and four businesses at the same moment, holds lost while stuck, through a
pooler), `payment-across` (11: three businesses at once from different ends), `payment-once` (9).

## 4. Nightly work after a lost turn (ZP-979)

Found by the third separate check of checkpoint 24. Now: connections that do nightly work carry a name at the
database; whoever takes the turn waits one second and then until no such connection is in the middle of anything,
before asking for anything of its own; and the turn is asked about before every statement, not only every two seconds.
Test: `nightly-overlap` "a copy loses its turn while its statement is still at the database" (before:
`nightly-overlap-before-8336d54.txt`, two statements at the table; now one). An older test was changed because the
behaviour is stricter now: a step no longer runs to its end after the turn is lost.

## 5. Tests on the final program

Each file alone, `timeout 280 npx tsx --test --test-force-exit --test-concurrency=1 <file>`; outputs in `after-*.txt`.

| File | Result |
| --- | --- |
| `experiments/vs11-isolation/payment-held.test.ts` | 32 of 32 |
| `payment-across`, `payment-once`, `payment-rules`, `statement` | 11, 9, 5, 16 |
| `tests/vyra-bills.test.ts` | 19 of 19 |
| `tests/studio-credits.test.ts` | 26 of 26 |
| `nightly-overlap.test.ts`, `tests/ranking-nightly.test.ts` | 14 of 14, 4 of 4 |
| `vyra-server.test.ts` | 15 of 15 |
| `real-app.test.ts` (after `GRACE_MULTI_BUSINESS=true npx next build`) | 83 of 83, **see the note** |
| `npx tsc --noEmit` | clean |

**Note on `real-app` test 79 (six sign-ins approve at once).** It failed in three runs in a row while the machine was
busy with the separate check's leftovers, and passed in the two runs after. What failed was its last line, which
wants the "yes" to have come first in at least 1 of 16 rounds (it came first in 0; in the passing runs in 3 and 4;
yesterday in 7). Every line about what is written held in all runs: no yes was written on a changed product. The
approval code is not touched by this checkpoint. The test depends on timing and can fail again on a slow machine.

`payment-held` test 16 failed once with "Server has closed the connection": the test's own connection had kept a
3-second limit from the test before it. The test now closes those connections. Not a fault of the program.

Tests changed because the design changed (not to make them pass): the payment number is held at the own business only
(three tests in `payment-held`), a step is stopped at its next question after the turn is lost (`nightly-overlap`),
by-hand reversals and refunds need something to stand on (`studio-credits`).

## 6. The separate check (an agent that had not seen the work, on the program before the last corrections)

Its case: `fresh-check/`. It ran real commands on its own databases. Held in everything it tried: the reviewer's
case; spellings (spaces, dashes, a Cyrillic O, a full-width digit); eight refunds at once of 10 against 50 (five
taken); bad amounts; by-hand reversals at once; one number at four businesses at once with by-hand, bill and credit
commands mixed, six rounds, staggered starts, the first command stuck, the own hold ended; the work name arriving at
the database, also through pgbouncer. Found and corrected:

| Found | Corrected |
| --- | --- |
| A refund line from before this change whose number held a `~` was read as a part of another payment: 80 credits could be paid back against a payment of 50 | Parts have a beginning of their own (`part-refund-`); old lines are read whole. Test: end of "part refunds" |
| Credits bought after a bill's money went back, set aside and freed unused, were taken for the old bill | Only credits set aside or charged before the money went back are taken. Test: `vyra-bills` |
| A nightly run that found an earlier copy's connection in the middle of a transaction waited its whole time and did not say why | It waits half its time and says so. Test: `nightly-overlap`, last test |
| A very small `VYRA_CLAIM_SHORT_SECONDS` gave "could not be read" | At least one second |

The corrections after it were not checked by a further separate check.

## 7. Limits and what was not tried

Refunds and credits
1. **For Michael:** credits set aside or charged BEFORE a bill's money went back and coming back later pay that bill.
   Credits bought afterwards never do, so an owner can buy and use new credits while old ones stay unpaid. The
   command says "talk to the owner"; nothing more is built.
2. Two old by-hand lines for one payment number (possible only in data from before 1 January): the first is the
   measure for refunds. Not tried.
3. The owner's list of credit lines shows "paid back 25" right after "given back 25" with no word of explanation.
4. Refunds across two businesses that share a number after a written review: not tried. A refund against a bill-paid
   number: tried through the command only.
5. The statement check for part refunds assumes one price for all credits of a payment (the share). A real statement
   format has still not been seen (blocked).
6. Still as reported in checkpoint 24 and not built: three corrections still wrong then thrown away (question to
   Michael, open); a paid look then an uncorrected mistake gives 25 of 50 back (question to Michael, open).

Payment number across businesses
7. The number is held on ONE connection now (the own business). If that hold is lost after the last look at it and
   before the writing is finished (the moment of the commit), another business can count the same number. Before,
   every business's hold had to be lost. Not reproduced; the last look is the last thing in the writing transaction.
8. Two commands that meet: the later one begins again until its time ends, then says "somebody else is busy".

Nightly
9. The wait for an earlier copy's work is by the name on its connections and one second of settling first. A
   statement that an old copy sends more than a second after it lost the turn AND after it asked about the turn is
   not seen. Each statement asks about the turn first, so this needs the program to stall between the two.
10. Every statement of the nightly work now costs one more question to the database. A healthy run of the test data
    takes about 2.2 s (measured by the separate check); a large shop was not measured.
11. Not tried: `kill -9` of a real copy in the middle; the older script against the nightly program after a lost turn.
12. `scripts/analytics-rollup.ts` is Grace Shop's own nightly job and changes again here: review before any merge.

Blocked until real evidence exists (unchanged): a real statement format, real AI, a real payment provider, a real
sender. International requirements: deferred by Michael.

## 8. After the report: a customer website with 10,000 products (ZP-981 / ZP-982 coverage)

`experiments/vs11-isolation/catalogue-big.ts` (made-up products, three photos each, one business's website without
per-website offers; `catalogue-big.json`):

| Products | Reading the whole catalogue | Choosing a page (worst of 20) | Memory | Size of the kept copy |
| --- | --- | --- | --- | --- |
| 1,000 | 0.18 to 0.21 s | 1.5 ms | 2 MB | 0.6 MB |
| 10,000 | 1.9 to 2.0 s | 8 ms | 17 MB | 6.3 MB |
| 20,000 | 3.7 to 4.3 s | 15 ms | 25 MB | 12.6 MB |

The website keeps the catalogue with Next's `unstable_cache`. Next's own code
(`node_modules/next/dist/server/lib/incremental-cache/index.js`, "items over 2MB can not be cached") does not keep an
entry over 2 MB. So from roughly 3,000 products of this kind on, the copy would not be kept and every page would
read the whole catalogue again (2 s at 10,000). **This is read from Next's code and the measured size; it was not run
on the real server at that size.** Not corrected: it needs its own slice. The first customer's shops are far below
this.
