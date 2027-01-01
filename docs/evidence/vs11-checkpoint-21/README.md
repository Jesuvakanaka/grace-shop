# Checkpoint 21: one payment cannot switch on two businesses (ZP-1676, ZP-992, ZP-1556)

Answer to the review follow-up of 1 January 2027, 10:59 UTC. The commands a person at Vyra uses were run as real processes,
two and three at the same moment, against three throwaway PostgreSQL databases (three businesses, two websites each).
Made-up data, no provider, no real money, nothing released.

| File | What it is |
|---|---|
| `before-b6ffe63.txt` | `experiments/vs11-isolation/payment-across.test.ts` (first ten checks) on the program as reviewed: 8 fail |
| `payment-across.txt` | the same file after the correction, with two more checks: 12 of 12 |
| `once-bills-plans-credits.txt` | `payment-once` (inside one business), `vyra-bills`, `service-plans`, `studio-credits`: 46 of 46 |

**Confirmed before:** two people claiming one payment for two businesses at the same moment switched on both, also without
any help from the test (round 0 of the plain race). The command looked at the other business first and wrote afterwards,
with nothing holding the payment in between. It also looked only at bills, so a payment written down by hand at one business
(website or credits) could pay a bill, or be written down by hand again, at another.

**Every way a payment can come in, and each pair across two businesses, that was tried**

| First business | Second business | One after the other | At the same moment |
|---|---|---|---|
| bill | bill, same account | refused, written on the bill | one wins (held, plain race x3, three businesses x2, program stopped halfway) |
| bill | bill, other account | both count, `check` says "look" | not tried |
| bill | website by hand | refused | not tried |
| bill | credits by hand | refused | not tried |
| website by hand | bill | refused | not tried |
| credits by hand | bill | refused | not tried |
| website by hand | website by hand | refused | one wins |
| website by hand | credits by hand | refused (both orders) | one wins |
| credits by hand | credits by hand | refused | one wins |

Typed differently ("MP 12", "mp12", " Mp 12 ") in every row. Also tried: the winner repeats (nothing changes), the loser
repeats (refused again), the loser then pays with its own payment, separate payments at the same moment with a bill for
two websites (both go through), a business that cannot be read (nothing is switched on, no address shown), and the records
of the losing business compared before and after every refusal.

**Not tried:** the pairs marked so above at the same moment (they go through the same lock as the ones tried); more than
three businesses; two database servers; a claim that waits longer than two minutes; money that went back and is claimed
again elsewhere (by the rule it stays refused).

**Choices made here that Michael may want to change:** across businesses, the same number into two different accounts is
taken as two payments (inside one business it is not); a line written by hand blocks that number at every other business.

## Nightly work that overlaps (ZP-979)

| File | What it is |
|---|---|
| `nightly-before-9000ba9.txt` | `experiments/vs11-isolation/nightly-overlap.test.ts` before the change: 2 of 5 fail |
| `nightly-overlap.txt` | after: 5 of 5 |

Four copies of `server/nightly.ts` for one business at the same moment (as when a release swaps servers): the counts of
visits were right every time, but the copies that lost reported `FAILED` (a deadlock or a key that exists already, in the
counting shared with Grace Shop). Now one copy works on a business at a time and the others wait; a copy that is stopped
keeps nobody out; a release that changes a table while the counting runs makes it wait, not fail. The shared counting
itself was not changed. My first version of this lost the line "analytics-rollup failed" for a business that cannot be
reached; the existing server test caught it and it was put back before this was reported.

Not tried: two copies on two servers against Google's database; a release that takes longer than the ten minutes a
business is given.

## Approvals by six sessions at once (ZP-1331)

New check in `experiments/vs11-isolation/real-app.test.ts` (82 of 82): six yeses for one product at the same moment are
written down once and the product is on show at the price looked at; three yeses on each of two websites at once give one
approval each; and eight rounds of three yeses, two helpers changing the price (to $65 and $70) and the owner taking it off,
all at once. After each round: at most one yes is written, a yes is only ever for the $40 that was looked at, what is on
show is exactly what the last written yes was for, the other website is as it was, and stock is unchanged. No fault found;
no program change.

Not tried: more than six sessions; a change of photos or name in the crowd (price only); two owners signed in as different
people (all yeses come from one owner's session).
