# Checkpoint 20: one payment number counts once for a whole business (ZP-1556, ZP-992)

Answer to the reviews of 1 January 2027, 08:49 and 10:27 UTC, and Michael's instruction of 10:34. Two throwaway PostgreSQL
databases (two businesses, two websites each), made-up data. No payment provider, no real money, nothing released.

| File | What it is |
|---|---|
| `before-f3253bf.txt` | the first eight checks of `experiments/vs11-isolation/payment-once.test.ts` on the program as reviewed: 5 fail |
| `payment-once.txt` | the same file after the correction, with a ninth check for credits bought by hand: 9 of 9 |
| `plans-bills-credits.txt` | `tests/service-plans`, `vyra-bills`, `studio-credits`, `plan-tiers`: 41 of 41 |

What failed before, on PostgreSQL:
- "MP 12" by hand for one website, then "mp12" for the same website with a later day: the website was paid for longer.
- The same number for the business's other website: accepted. Four at the same moment: all four counted.
- "MP 12" by hand, then a bill paid with "mp12": accepted.
- A line stored long ago as " mp 12 ": not seen as used.
- The same payment typed another way for the same website, day and amount was refused by the date rule instead of being
  treated as the harmless repeat it is.

The rule now (`src/lib/plans/payment-once.ts`): a number is tidied once (no spaces, capital letters), one lock is held for
it, and one function (`byHand`) says where it was used before: plan lines of any website, credits bought by hand, and (with
`billPaidBy`) bills. `pay`, `fundByHand` and the bill check all ask it. Stored lines are never rewritten; they are tidied
when compared, by the same function as the typed number. New lines are stored tidied.

Kept working, with checks: one bill for two websites paid with one payment switches on both; the same payment again for the
same bill, however typed, also three at once, changes nothing; another business may use the same number.

Limits: "MP-12" and "MP.12" are still different numbers from "MP12" (only spaces and capital letters are ignored, as asked).
Two businesses paying with one real payment cannot be seen, because each business has its own database: that needs the
bank statement check of ZP-1676. No real provider; a person still types the number.
