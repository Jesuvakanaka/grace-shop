# Vera journal pilot (ZP-1182)

Internal only. Do not connect live posting until the owner and accountant approve
[the proposed rules](06-vera-postings.md). No checkout, Daily Log or import writes
are redirected. The migration creates empty tables with no historical backfill.

Use the authenticated shop session and a verified shop-local business day (YYYY-MM-DD).
An owner opens a calendar month with openPeriod, which also installs the proposed chart.
lockPeriod closes the month permanently. Closing the till is separate.

Call postBatch with trusted proposals and stable source identifiers such as sale:123.
The pilot accepts USD only. Each entry uses positive integer cents. A retry must
preserve day, flow and ordered lines. An identical retry returns the original ID
even after close. Transaction failure discards the entire batch. Derive cash
movements from the saved lines, never from caller-supplied totals.

For a correction, an owner posts a new source event with reversalOf set to the
original entry ID in an open month. The service mirrors the original lines.
Post the replacement with another source ID in the same batch if appropriate.
Never modify history. Restrict database ownership and DDL to the migration role.

Apply migration 20261217010000_journals and regenerate the Prisma client.
Verify on a disposable, migrated PostgreSQL database with
`node --import tsx --test tests/journal-db.test.ts`.
For rollback revert the caller and service, retaining the tables and triggers.
Back up and reconcile any posted records before any future schema removal.
