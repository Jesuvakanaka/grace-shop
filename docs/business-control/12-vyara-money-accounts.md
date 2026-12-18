# POS money accounts

Apply migration 20261218090000_pos_funds to add the USD bank, wallet and card facilities. Check that existing POS codes match their channels. Enable both POS and POS sales flags. As owner, open the month in the register and choose Money accounts.

- Use Initial deposit once per available account for opening funds supplied by the owner. This posts capital on the current shop day. Do not repeat funds already posted or use this for borrowed money.
- Record actual transfers between till, bank and EcoCash. This records a journal entry only. It cannot initiate a bank or wallet transaction.
- Select a business date for the prior closing balance, daily net movement and closing balance. Each channel combines its USD facilities. Card clearing stays separate until settlement is posted.
- Only journal entries count. Legacy Daily Log totals, pending payment requests and uploaded receipts do not create balances. The register still accepts its existing sale types. Electronic checkout and provider reconciliation are separate work.

For rollback disable the sales flag and restore the previous app. Retain the facilities and journal history. Correct posted mistakes through authorised journal reversals.

## Synthetic verification

Run node --import tsx --test tests/pos-funds-db.test.ts on an isolated migrated test database. A USD 50 till plus USD 65 confirmed wallet sale leaves USD 115 available. A USD 30 bank deposit leaves USD 20 till, USD 30 bank and USD 65 wallet. Sales stay USD 65. A subsequent USD 42 card sale stays in clearing with available funds still USD 115.
