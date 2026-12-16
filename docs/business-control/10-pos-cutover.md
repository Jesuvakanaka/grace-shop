# ZP-1181 · Decide the POS opening balances

Run this on a frozen, access-controlled copy after the last legacy trading day is
signed off. Use a read-only database login and point DATABASE_URL at the copy.
The command takes a single **inclusive last legacy shop day**. Example only:

    npm run --silent pos:check -- 2025-04-28

The stored business calendar determines the first instant of the next day.
For a Harare trading day ending 28 April the boundary is 22:00 UTC that evening.
Historical UTC days retain their original boundaries. Do not pick a historical
cutoff on a live, changing database. Transaction dates alone cannot reconstruct
previous product costs or balances. Confirm the backup time and freeze all writers,
including imports, separately. If later activity exists, use the right snapshot.
All figures describe the supplied copy. They are not filtered historical balances.

## One source per period

| Interval | Proposed treatment | Approval |
| --- | --- | --- |
| Through the last signed day | Retain history for lookup and audit only. Do not replay old sales, payments, imports or stock into the live journal. | Owner pending |
| Opening instant | Bring over verified inventory at cost, counted till, individual customer and supplier balances once. Agree bank, wallet, card clearing, other assets, liabilities and equity from separate evidence. | Accountant and owner pending |
| From the first POS day | Record new events once using source IDs. Later debt collections reduce the opening receivable. They do not create another sale. | Owner pending |

If a period needs historic reconstruction, keep it in a separate rehearsal.
Never add its closing balances and its underlying transactions to the same opening.

## Interpreting the JSON

- Exit 0, REVIEW_WITH_OWNER means the automated comparisons passed. No go-live approval is implied.
- Exit 1, HOLD means investigate all findings. Counts are complete. Examples are capped at 20 per finding and contain internal IDs, receipt ID pairs or shop days only.
- Exit 2 means invalid arguments or an incomplete check. Do not rely on partial results.
- Amounts are USD cents. Known inventory cost excludes units without a usable USD cost. The stock comparison sums signed movements in posting order, including opening rows exactly once.
- Open balances are checked against recorded principal minus payments. Check supplier principal against invoices separately. A legacy account can exist without itemised purchases.
- Similar receipt numbers ignore case and extra whitespace. Confirm against source receipts before treating them as duplicates. A spreadsheet row ID alone does not prove a transaction was unique across files.
- The till comparison includes cash-only expenses, customer collections, supplier payments, refunds and their reversals. Signed day expenses also include non-cash expenses. Manually substantiate opening float and other cash received.

## Decision log for each rehearsal

Record the snapshot identifier, calendar, last signed day, report location, reviewer,
decision and evidence in the restricted migration record. Keep personal data out of Linear.

| Exception | Required action | Decision |
| --- | --- | --- |
| Missing cost or movement gap | Count by variant, check landed cost and reconstruct the discrepancy with stock records. | Hold |
| Possible duplicate, missing key, orphan or missing item lines | Trace original receipts, returns, imports and account IDs. Never invent lines or merge by customer name. | Hold |
| Unlinked debt or incomplete payment history | Obtain customer and supplier statements. Document verified opening-only amounts and exclusions. | Hold |
| Unfinished import or skipped rows | Compare source totals, accepted rows and rejected rows with the owner. | Hold |
| Open day, count variance or changed closed totals | Reconcile signed records, cash counts and corrections before migration. Preserve signed history. | Hold |

Rerun after corrections on a new copy. Document irrecoverable gaps and require
explicit owner and accountant decisions before the ZP-1211 rehearsal. The check
does not waive findings or write balances. No schema migration or rollback is needed.
