# ZP-1179 · Payment allocations

The single-shop pilot uses USD cents. Configure one PaymentAccount per till,
bank account, merchant wallet, card clearing facility or credit control account.
Use a stable internal code for each facility. A second alias for one facility
would defeat duplicate reference protection. Keep credentials out of these records.

## Read paths

The existing Daily Log continues to use CASH, CREDIT and MIXED. Call legacyAllocations
for those sales only. It projects original cash and credit amounts without writing
anything. Cancelled sales yield no allocation. Continue reporting refunds and later
collections separately on their original dates. Never sum the projection with ledger events.

## Future POS integration

Use reservePayment only inside a trusted server workflow for a PENDING sale with
paymentType POS. The current application does not create these drafts. Before
enabling them, ZP-1191 must exclude drafts from existing reports and day closing,
validate staff and day access, and create the sale itself idempotently.

Generate one opaque request key per allocation and persist it across retries.
The ledger lock serialises competing allocations. A matching retry returns the
same row in its current state. Changing a field requires a new request. Each external
reference is trimmed and case-sensitive, and unique within the account even after
failure. Confirm provider-specific case rules before integration. Cash and credit
have no provider reference. Use only transaction identifiers, never PINs or card data.

PENDING and CONFIRMED reserve the balance. FAILED releases capacity. The helper
only creates PENDING rows. Merchant verification, transitions, reversal rules,
settlement, stock movement and posting belong to separate tasks. A reference
alone never proves payment. Example for a USD 100 sale with 40 cash, 30 EcoCash,
20 card and 10 credit, only the confirmed 40 cash belongs in the till.

## Rollout and recovery

Run npm run migrate and regenerate Prisma. The migration adds empty tables with no
legacy backfill. Before any pilot writes, the old app can run with them left in
place. Once allocations exist, pause POS writes, preserve the records and reconcile
pending attempts with the merchant before recovery. Do not drop payment history.
