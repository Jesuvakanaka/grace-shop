# Vyara walk-in register

Apply migration 20261217050000_held_sales, regenerate Prisma Client and follow
the [pilot setup](09-vyara-sale-pilot.md). The register now supports multiple
cash items. No customer account is required.

1. Open /pos as an attendant. Scan a QR or Code 128 label, or focus Label code
   or SKU and use a keyboard scanner with Enter. Manual input stays available
   if the camera is blocked. Wait for the added message between scans.
2. Scan the same size twice, then use minus to correct it. Check the colour,
   size, unit price and total. A one-unit line can use an approved discount.
3. Select Hold sale. The basket belongs to that operator in that shop. Holding
   does not reserve stock, post a journal or create a receipt. Only held sales
   survive a page reload. Resume from Held sales when the register is empty.
   Hold again to save edits. Back to held sales leaves the last saved version.
4. Select Review payment. If the price has changed, review the new amount.
   Reduce a short line or remove it. Confirm cash only after counting it.
   A failed submission keeps the saved draft. On an uncertain response retry
   confirmation on the same screen without collecting cash again.
5. Check that a successful transaction removes the held sale and produces one
   receipt. Another device with a stale revision must refresh its held list.

Run the focused check on a disposable migrated database with
`node --import tsx --test tests/pos-baskets-db.test.ts`. To roll back, pause
checkout and revert the application. Keep PosBasket until outstanding drafts
are resolved. The migration does not change existing stock.
