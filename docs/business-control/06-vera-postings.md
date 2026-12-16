# Vera pilot accounting decisions (ZP-1177)

**Proposed for owner and accountant review.** One shop, USD cents. The pure functions
in src/lib/accounting/postings.ts propose lines for confirmed events. They have no
database or checkout side effects. Existing Daily Log receipts remain authoritative.

## Decisions to confirm before posting live

| Decision | Proposed rule | Approval pending |
| --- | --- | --- |
| Cutover | Count stock and reconcile till, bank, wallet, outstanding card batches, customers and suppliers at one cutoff. Import opening balances once. | Owner and accountant |
| Cost | Track perpetual moving weighted average landed cost per variant. Carry the remaining cents in inventory, assign the residual on the last unit and snapshot the actual cost relieved per sale. Block missing cost pending review. | Accountant |
| Available funds | Include unrestricted merchant wallet, bank and till. Keep unsettled card batches separate until payout. Confirm wallet restrictions and any settlement delays. | Owner and accountant |
| Tax | Examples exclude tax. Confirm registration, applicable tax and receipt rules before live use. Block transactions needing unsupported tax treatment. | Accountant |
| Corrections | Require owner approval and a linked reversal in an open period. Keep original entries unchanged. | Owner |

At opening, debit verified asset balances and credit outstanding liabilities and
documented equity (debit a documented accumulated deficit where applicable).
For example, debit bank $1,000 and credit capital $1,000 for an owner-funded shop.
Opening carry-forwards are outside current cash flow. A new owner contribution
during the period is financing. Stop on any unexplained difference. Never import
both historical activity and opening balances for the same interval (ZP-1181).

## Worked entries in USD

Amounts below are independent illustrations except for the split sale and its collections.
Use the account keys in the exported chart. Returns and drawings have normal debit balances.

| Event | Debit | Credit | Cash flow |
| --- | --- | --- | --- |
| Cash sale | Till 25, cost of sales 12 | Sales 25, inventory 12 | Operating +25 |
| Split sale | Till 40, wallet 30, card clearing 20, receivables 10, cost of sales 45 | Sales 100, inventory 45 | Operating +70 |
| Collect customer debt | Bank 10 | Receivables 10 | Operating +10 |
| Card payout | Bank 19.60, fees 0.40 | Card clearing 20 | Operating +19.60 |
| Resalable return | Returns 15, inventory 6 | Wallet 15, cost of sales 6 | Operating −15 |
| Buy on credit | Inventory 15 | Payables 15 | Zero |
| Pay supplier | Payables 7 | Bank 7 | Operating −7 |
| Cash purchase | Inventory 10 | Till 10 | Operating −10 |
| Deposit | Bank 3 | Till 3 | Internal, zero |
| Equipment | Equipment 6 | Bank 6 | Investing −6 |
| Owner withdrawal | Drawings 2 | Wallet 2 | Financing −2 |
| Rent | Operating expense 20 | Till 20 | Operating −20 |

Use the net sale price after authorised discounts. A credit-only sale debits
receivables for the full price and changes no funds. A return reduces the
original tender or outstanding credit. Only resalable returns restore cost.
Post-settlement card refunds need separate provider reconciliation before use.
A cancellation before posting, an enquiry, a held basket, an evidence upload
and a pending payment create no lines. Reprinting never posts again.

## Persistence boundary

ZP-1182 and ZP-1200 must use the stored shop calendar in shop-day.ts, including
historical UTC windows. Under the ledger lock, require both an open shop day and
an open accounting period. Enforce a unique shop, currency and source event,
check original receipt limits, then commit payment, stock and journal together.
Persist links to the actor, customer or supplier, evidence and source as applicable.
Reversals must reference the original once. Never edit a locked period.

Run node --import tsx --test tests/accounting-postings.test.ts with synthetic data.
No migration is required. Removing this isolated module, its tests and this document
reverts this change.
