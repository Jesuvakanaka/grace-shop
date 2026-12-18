# Vyara · Split payments

Apply 20261218110000_pos_split and regenerate Prisma after the account and collection migrations. Enable POS and POS sales and open the shop accounting month. One deployment serves one shop with one USD facility per method.

## At the counter

1. Review the basket, then choose Split payment. Enter each amount once. The remaining amount must reach zero. Enter a merchant reference for each electronic payment and select the exact customer account for credit.
2. Check the details before saving. Saving locks the amounts and references. It does not collect money, reserve stock or post a sale.
3. Count cash and confirm agreed credit. Check each electronic receipt against the merchant account or terminal, including amount, reference and currency. Never enter a PIN or card number. Leave any uncertain payment pending.
4. Confirm each amount independently. Complete sale becomes available after all confirmations. Completion rechecks prices, stock, discounts and the accounting day and posts one receipt. Card funds remain in clearing. Attach redacted merchant copies through Payment evidence using the receipt number.

## Interrupted payments

Before repeating any action, use Check saved payment or open Payment lookup from an empty register and load pending and recent payments. Use the same attendant account. A completed receipt means the sale already posted. Never charge the customer again to recover a lost response.

If a payment failed, a reference is wrong or the basket can no longer be sold, stop and reconcile with the owner. This pilot has no automated provider verification, saved payment editing, void or provider refund workflow. Do not release goods or reuse a reference while unresolved. Reconcile all pending attempts before closing the day. Cash refunds on split sales cannot exceed the original till amount less earlier cash refunds.

## Verification and rollback

Run node --import tsx --test tests/pos-splits-db.test.ts against an isolated migrated database. The USD 100 scenario posts 40 to cash, 30 to wallet, 20 to card clearing and 10 to receivables. Confirm one stock deduction under repeated completion and a separate bank payment with no till change.

For rollback pause the register, reconcile pending attempts and disable POS sales. Restore the previous application while preserving both split tables, references, receipts, stock movements and journal entries. Older reporting may omit electronic amounts. Reconcile with the journal before using legacy totals.
