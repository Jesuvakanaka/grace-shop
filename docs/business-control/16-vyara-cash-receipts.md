# Vyara · Cash and receipt pilot

Apply 20261218120000_cash_tender and regenerate the Prisma client. Enable POS and register sales and open the accounting month.

1. At Review payment, enter the notes and coins handed over or choose Exact cash. Check the change before confirming. For a split, allocate the net cash portion and enter the physical cash separately.
2. Complete the sale once. Use View or print receipt. The browser handles printing and PDF export. Printer availability and paper width depend on the device.
3. If printing fails, select Find or reprint a receipt from the register. Search by number or choose one of the latest 15 receipts. Attendants see their own receipts and owners see the shop's receipts. Lookup and printing are read-only.
4. If the sale response is lost, retry the original confirmation unchanged or check recent receipts before starting another sale.

New receipts preserve item names and cash tender. The register stores USD cents. Older receipts use the saved SKU and identify missing tender data. Existing callers that omit tender are treated as exact cash. Internal shop key vyra displays as Vyara. Times use Harare local time.

## Checks and rollback

Run node --import tsx --test tests/pos-tender-db.test.ts on a disposable migrated database. Tender USD 30 on USD 25. Verify USD 5 change, USD 25 till increase and one receipt. Test a short tender, repeat confirmation, split cash, printer failure and reprinting.

For rollback pause sales, resolve pending split payments and restore the previous app. Retain nullable columns and all receipts. The older app cannot display the saved tender.
