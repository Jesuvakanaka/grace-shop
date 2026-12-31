# Checkpoint 12: four faults from the review of 31 December 12:08, corrected

Made-up data on one machine. Nothing released, merged or accepted.

| Fault | Issue | Commit | Before (failing) | After (passing) |
|---|---|---|---|---|
| 1. A price changed while the approval list loads was approved unseen | ZP-1331 | `bf8d3a4` | `1-approval-before.txt` ("the owner looked at $40 and the website now shows $65") | `1-approval-after.txt` |
| 2. An old open form wrote its counts over newer ones | ZP-981 | `603ded7` | `2-stock-before.txt` (200 where 409 is due) | `2-stock-after.txt` |
| 3. The starting price came from the basic price, not from what can be chosen | ZP-981, ZP-982 | `4ee4387` | `3-4-prices-and-list-before.txt` (12 of 13 fail: "From $20" where it is "From $25") | `3-4-prices-and-list-after-rules.txt`, `3-4-prices-and-list-after-real-app.txt` |
| 4. The list dropped a size that was gone and quoted the basic price | ZP-982 | `4ee4387` | same file | same files |
| 5. Help only from the menu on Vyra's fashion websites | ZP-982 | `930a571` | - | `result.txt` (journey G, first visit) |

| 6. Small phone, 320 wide: 14 pages fit; category arrows 36 wide made 44 | ZP-981, ZP-982 | `8fd7fc4` | walk: "Move Bags up 36x44" | `result.txt` (journey G, small phone) |

Whole proof from a clean copy of `8fd7fc4` (it contains all of the above): `run-record.txt`, `result.txt`.
Tests: `experiments/vs11-isolation/real-app.test.ts` (the last four tests), `tests/variant-prices.test.ts`, `experiments/vs11-isolation/journeys.ts` (journey G).

Limits that remain:
- The till still takes from the product's one number; it does not know sizes (POS work, not in this release).
- Counts nobody touched are left as they are, so after a till sale the sizes can add up to more than the stock until the owner counts again. The stock itself is never set back.
- A product on a customer's list whose size is gone can be sent "without choosing": the message then names no size and no price.
- Approval snapshot: Postgres repeatable read. A change after the list is shown is refused at the yes, as before.
- Small phone: on the customer's fashion feed three controls are 36 high or wide (collection, next photo, "More"). That is the size of the design Grace Shop also uses; not changed here. No real phone and no real owner have tried it.
