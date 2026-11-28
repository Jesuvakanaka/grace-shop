# ZP-1120 MM-15-AC3: stale edits are refused

Synthetic demo content, local database. The content page was opened, the title typed, then the same content was
saved from "another device" (a direct database write). Pressing Save on the first screen is refused with a plain
message, and the other device's title is kept. The automated version is `tests/marketing-revisions-db.test.ts`.

| Screen | File |
| --- | --- |
| Desktop | `desktop-stale-edit-refused.png` |
| Phone | `phone-stale-edit-refused.png` |

Rollback steps for the migration are at the top of `prisma/migrations/20261129000000_marketing_revisions/migration.sql`.
