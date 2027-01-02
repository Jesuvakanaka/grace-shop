# Checkpoint 25 (2 January 2027): refunds bound to their payment, room for payment commands, nightly overlap

Answers Michael's message of 2 January 08:40 UTC and the independent review of checkpoint 24 (Linear comment of
08:38 UTC). Made-up data on one machine. No pull request, merge, release, full regression, paid service or real
payment. Nothing here asks for acceptance.

Branch `vs11/zp-1666-refunds-bound-to-funding`, on 8336d54: 52875a5 (refunds), then the payment-hold change, then the
nightly change, then this folder.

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
| New credits bought after a bill's money went back | NOT taken for the old bill (see questions) | same test |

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

Each file alone, `timeout 280 npx tsx --test --test-force-exit --test-concurrency=1 <file>`.

(filled in at the end)

## 6. The separate check

(filled in at the end)

## 7. Limits and what was not tried

(filled in at the end)
