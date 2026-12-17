# Vyara sale pilot (ZP-1191)

Use synthetic stock in a disposable test database. Apply migration
20261217040000_pos_receipts and regenerate the Prisma client. The migration
adds receipt and cost records plus USD cash and credit accounts. It does not
change stock or post earlier sales.

Enable GRACE_POS_ENABLED and GRACE_POS_SALES_ENABLED together for testing.
Both default to false. Keep the sales pilot off for live use pending ZP-1177
sign-off and the remaining payment, cost and reversal work. Existing Daily Log
behaviour remains available when the sales pilot is disabled.

## Try a sale

1. Choose a test product with a positive USD unit cost, retail price and stock.
   Sign in as owner and open the current accounting month on /pos if prompted.
2. As staff, scan the label or enter the SKU. Confirm the exact size and price.
   For a discount, request it on that variant. The same staff member can enter
   the approved request number and price once, for one unit.
3. Confirm cash received only after counting it. Check the receipt number.
   Daily Log can also record a sale against the same variant, including credit.
4. For an interrupted request, retry without changing the form or reloading.
   The in-memory request key belongs to that submission. After a reload check
   the sales list before entering anything again.

POST /api/sales receives a requestKey. Matching retries return the existing
sale ID. A different payload or operator using that key is rejected. The server
uses its clock and checks the shop calendar against the Harare date. The
journal source is sale:<id>. Confirmed credit allocations represent receivables,
never till receipts. Do not add the payment records to legacy totals a second
time. Unit costs use the current product USD cost rounded to cents pending
variant landed-cost work. Missing or zero cost blocks posting.

This step covers sale creation. The register records a single cash unit.
Cart and hold controls, electronic payment verification, and journal reversals
for returns are separate work. Avoid voiding or refunding pilot receipts until
those flows are integrated. Run only the focused checkout checks with
`node --import tsx --test tests/pos-checkout-db.test.ts` on a fresh test database.

## Rollback

Pause submissions, reconcile receipts against stock, payment rows and journal
sources, then disable GRACE_POS_SALES_ENABLED and revert application code.
Retain the new tables, account rows and history. Do not replay sales into
Daily Log or delete stock.
