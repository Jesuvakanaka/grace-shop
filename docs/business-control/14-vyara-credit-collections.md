# Vyara · Credit sales and collections

Apply 20261218100000_pos_collections and regenerate Prisma before enabling GRACE_POS_ENABLED and GRACE_POS_SALES_ENABLED. Open the shop accounting month. The migration adds nullable payment links and leaves older entries and stock unchanged. This pilot uses one shop per deployment. Reconcile any pre-pilot receivables before relying on journal totals.

1. Review the basket and select Sell on credit. Match the existing customer by account number and phone. Confirm the full amount on credit. Use Daily Log to create a new credit customer if needed.
2. Choose Collect a customer repayment. Select the account and enter the amount received. Choose Cash till, EcoCash or Bank. Daily Log's quick repayment form is cash only.
3. For electronic payments check the merchant account independently and enter its reference. The register does not contact the provider. If confirmation is uncertain, verify before recording.
4. After a connection failure retry the same form unchanged. Check the balance and transaction history before starting a new cash payment. A new form creates a new request key.
5. Verify the oldest debt is paid first. The selected money account increases and receivables decrease. Only physical cash changes the till.

## Focused checks

On isolated PostgreSQL run node --import tsx --test tests/pos-collections-db.test.ts. Two USD 20 sales to the second same-name customer, one USD 10 wallet payment submitted twice, USD 15 bank and USD 15 cash should settle USD 40. Only USD 15 enters the till. Verify duplicate references and overpayment fail.

For rollback stop collections, reconcile pending submissions and restore the previous application with pilot sales off. Retain journal links and references. Earlier versions assume cash for all repayments, so reconcile electronic entries separately before using legacy reports.
