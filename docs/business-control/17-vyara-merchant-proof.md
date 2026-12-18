# Vyara · Terminal and bank evidence

Apply 20261218130000_merchant_proof and regenerate Prisma before enabling register sales. Pending card and bank confirmations made under the old workflow need fresh verification. Completed sales and stock are untouched.

1. Select Split payment even for a single card or transfer. Use the terminal transaction reference or bank transaction ID and amount in USD. Never enter a card number, PIN or access code.
2. Check the merchant terminal for approval or verify the actual credit in the merchant bank account. Match currency, amount and reference. A decline, uncertainty or customer screenshot must remain unresolved. Do not release goods or request a second payment.
3. Enter the transaction time in Harare local time. Cover sensitive information before photographing the merchant slip or selecting a cropped bank record. Use JPEG, PNG or WebP up to 5 MiB. The image processor strips metadata. It cannot redact visible content or authenticate the image.
4. Confirm the checks and save. On upload failure, retry the same file and time. If the response is lost, reopen Payment lookup first. No provider call or charge occurs here. An expired pending copy needs a fresh upload.
5. Complete once all amounts are confirmed. The sale transaction links the private copy to the payment. Approved card amounts stay in clearing until settlement. Confirmed transfers enter bank. Owners can open the completed copy under Payment evidence by sale number.

Keep the existing evidence retention and purge schedule. The demo default is 30 days. Before rollback stop sales and reconcile pending attempts. Keep the new schema and copies. Reverting to the old register removes the proof requirement, so leave sales disabled until reviewed.

## Synthetic checks

Run tests/pos-splits-db.test.ts and tests/pos-tender-db.test.ts individually with node --import tsx --test against separate clean migrated databases. Check refused generic verification, unsupported evidence, cross-attendant denial, concurrent retries, merchant approval, customer-only transfer rejection, bank amount mismatch and clearing versus bank postings.
