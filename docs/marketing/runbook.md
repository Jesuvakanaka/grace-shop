# Marketing hub runbook (ZP-1120 MM-15)

What to do when something goes wrong, in the order you are likely to need it. Every step says who can do it: the
**owner** (in the app), or someone with **GCP access** (Cloud Run, Cloud SQL, Secret Manager).

## 1. Something is posting, sending or spending that should not be

**Owner, in the app: Marketing → Settings → Stop all marketing.**

One press, after a confirmation, does all of this and writes one row to the activity log ("stopped all marketing"):

- turns live posting off, so nothing new is published, sent or started (the same as switching "Live posting" off);
- pauses every running ad on Meta (each pause is its own activity row, with Meta's answer);
- lists what the app cannot stop by itself, each with what to do and a link:
  - a message that is **sending**: the texts already handed to the provider cannot be called back; the rest stop;
  - a post that is **publishing** or **may have been published**: open it, check the platform, and mark what happened;
  - an ad that is **being created** or could not be paused: pause it in Meta Ads Manager.

If the app itself is down, or you need everything off at once:

- **GCP access:** set `GRACE_MARKETING_HUB=false` on the Cloud Run service and deploy a new revision. The hub disappears
  and every `/api/marketing/**` route answers 404, the scheduled jobs do nothing, and unsubscribe links keep working.
  Ads already running on Meta keep running: pause them in Meta Ads Manager.

To start again: switch "Live posting" back on in Settings (owner). Nothing that was stopped restarts by itself: paused ads
are resumed one by one, and posts and messages are approved again.

## 2. Backups and restoring

The database is Cloud SQL Postgres. Cloud SQL keeps automated daily backups and point-in-time recovery
(**GCP access**: Cloud SQL → the instance → Backups).

**Restore drill.** `npm run marketing:restore-drill` proves that a backup brings the marketing data back exactly. Run it on a
developer machine with a local Postgres (it refuses any database that is not on localhost, and refuses in production or
Cloud Run). It:

1. creates two throwaway databases, `grace_drill_src_<time>` and `grace_drill_restore_<time>`;
2. builds the first with `prisma migrate deploy`, the same migrations production runs;
3. adds a made-up approved post, its activity rows, a sale and the sale's attribution;
4. backs it up with `pg_dump -Fc` and restores that into the second database with `pg_restore`;
5. compares every table (row count and a checksum of the rows), the migration history, and the six revision triggers;
6. drops both databases and prints how long each step took.

It passes only when everything matches. The same drill runs in CI (`tests/marketing-restore-drill.test.ts`). Last local run:
67 tables, all identical, about 2.3 seconds in total.

**Restoring production (GCP access, after the owner agrees):**

1. Press **Stop all marketing** first (section 1), so nothing posts while data is moving.
2. Restore the backup or point in time to a **new** Cloud SQL instance or database, never over the live one.
3. Check it: `DATABASE_URL=<new> npx prisma migrate status` must say the database is up to date, and
   `SELECT count(*) FROM pg_trigger WHERE tgname = 'marketing_revision'` must be 6. A database built with `prisma db push`
   instead of migrations misses the triggers; do not use one.
4. Point the Cloud Run service at the new database and deploy.
5. In the app, look at Marketing → Activity and the posts that were publishing around the backup time: anything published
   after the backup was taken is on the platform but not in the restored data. Mark those by hand.

## 3. Rolling a migration back

Migrations only add. Each marketing migration ends with its rollback steps as comments; the newest are safe to leave in
place because the app before them ignores what they added. Always take a backup first, and run rollback SQL only with GCP
access, after the owner agrees.

| Migration | Rollback |
| --- | --- |
| `20261130010000_harare_shop_days` | drop the `BusinessCalendar` table and the `business_calendar_is_fixed` function: every day goes back to UTC days. Only before any day on or after S was counted; otherwise run `npm run harare:check` first and keep the table |
| `20261129040000_marketing_follow_ups` | optional: drop the follow-up table (loses the owner's follow-ups) and the two settings columns |
| `20261129050000_marketing_message_suggestions` | optional: drop the two nullable columns `suggestion` and `productId` on `MarketingBroadcast` (drafts from suggestions become ordinary drafts and lose the product check) |
| `20261129030000_marketing_message_limits` | optional: drop the five message limit columns (the older app sends with no per-person limit or quiet hours) |
| `20261129010000_marketing_audit_detail` | optional: drop the three activity columns |
| `20261129000000_marketing_revisions` | optional: drop the six triggers, the function, then the columns |
| `20261128220000_selling_profile_1b` | drops the selling profile versions |
| `20261128210000_product_capture_conversation` | drops the product capture tables (loses captured answers) |
| `20261128190000_marketing_enquiries_consent_purpose` | drops enquiries; approved messages must be approved again |
| `20261128170000_sales_refunds_attribution` | drops refunds and attribution (their stock and cash effects stay) |
| `20261128150000_marketing_shop_truth` | drops the shop facts columns |

The exact SQL is in each file under `prisma/migrations/<name>/migration.sql`. After running it, delete that migration's
row from `_prisma_migrations` so `prisma migrate deploy` can apply it again later.

## 4. Keys and secrets

| Secret | What breaks if it changes | How to change it |
| --- | --- | --- |
| `MARKETING_TOKEN_KEY` | saved channel tokens and unsubscribe links already sent | see below |
| `JWT_SECRET` | everyone is signed out | change it and redeploy; tokens saved before `MARKETING_TOKEN_KEY` existed are lost: reconnect those channels |
| provider keys (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, Meta, Twilio, email) | that one provider | replace in Secret Manager and redeploy |

**Setting `MARKETING_TOKEN_KEY` the first time (UAT and production, GCP access):** create the secret
(`grace-shop-uat-marketing-token-key` for UAT) with at least 32 random characters
(`openssl rand -base64 48`), give the Cloud Run service account access, add it to the service, and remove
`MARKETING_TOKEN_KEY_FALLBACK=jwt` from `deploy-uat.yml`. Tokens and links made before keep working: they are read with the
old `JWT_SECRET`-based key.

**Rotating `MARKETING_TOKEN_KEY` later** is not supported yet. Changing it makes saved channel tokens unreadable (the owner
reconnects each channel in Settings) and, more seriously, makes the unsubscribe links in messages already sent stop working.
Do not rotate it unless it leaked; if it did, rotate it, reconnect the channels, and tell the owner that old unsubscribe
links will show "this link is not valid" (the recipient can still reply STOP). A previous-key setting that keeps old links
working is a follow-up.

## 5. A person asks you to delete their details

1. Marketing → Contacts, search for them, press **Consent and privacy**, then **Erase this person** and confirm.
2. Their name, phone, email, notes and the personal words in their enquiries go for good. The proof of when they agreed or
   asked to stop, which messages went to them, and your sales stay (see `hub.md`, "Export, erase and retention").
3. If they also want a copy of what you held, press **Download contacts (CSV)** first and send them only their own row.
4. Older details can be cleared on a schedule: Settings → How long to keep personal details (off until you turn it on).

## 6. Is this the live shop?

- Only a server with `GRACE_ENV=production` can reach real accounts. Any other value, or none, is a test copy: Settings
  shows "…not the live shop, so nothing goes out to real accounts."
- If the live shop shows that sentence, its deploy is missing `GRACE_ENV=production`. Add it to the live service's
  environment variables and redeploy. Never set it on UAT or a demo copy.
- After a release on the live shop, run `npm run marketing:demo-check`. It only reads. If it lists anything, look at
  those records by number before trusting Results; it never deletes them for you.

## 7. Shop days (Harare time)

- The shop's day runs midnight to midnight in Harare. It moved from UTC days on one switch day, S, chosen once by the
  migration `20261130010000_harare_shop_days` (S = the day after the database was migrated) and never changed: the
  database refuses any change to it. Days before S keep their UTC windows, so closed days do not change. Day S is
  22 hours long, and Day Closing says so on that day.
- Check: `npm run harare:check`. It only reads, prints S (`S = YYYY-MM-DD`) and each closed day's totals, and fails if a
  closed day before S would change. If it says "No switch day is stored", the migration found days already counted on
  or after S and left the shop on UTC days; nothing else changed.
- Every screen's "today" is the server's shop day. Between 00:00 and 02:00 in Harare a sale goes on the new day.

## 8. Where to look

- **Marketing → Activity**: every change, who made it, before and after, and what the platform answered.
- **Cloud Run logs**: the scheduled jobs print counts and plain reasons, never tokens or contact details.
- **Wrong store**: a sign-in from another store is refused ("This sign-in belongs to another store."), and records of
  another store are never read or changed. Each store's hub is separate; see `docs/stores.md`.
