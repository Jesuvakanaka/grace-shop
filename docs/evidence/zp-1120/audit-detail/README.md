# ZP-1120 MM-15-AC5: what an audit row keeps

Each audit row already kept the actor and the time. It now also keeps:

- `revisionBefore` and `revisionAfter`, which are new nullable columns. `revisionAfter` defaults to before + 1, which is what the database trigger from PR 85 does.
- `reason`, a new nullable column, up to 500 characters. It holds the owner's optional words (`reason` in a request body, up to 300 characters) or the system's reason.
- `detail.changes`, the old and new value of each field that changed.
  - Text longer than 1,000 characters is cut and says how long it was.
  - Personal fields (phone, email, contact or person names, address, WhatsApp number, recipient) are stored only as "(personal, not kept)".
- `detail.provider`, what the platform said: the provider, its ID, its link and the status. Credentials are never included.

The migration is `prisma/migrations/20261129010000_marketing_audit_detail/migration.sql`. It only adds three nullable columns, and its rollback steps are comments. Older rows keep NULL.

## Screenshots (synthetic demo rows, removed after)

- `desktop-activity.png` and `phone-activity.png` show:
  - a content edit with "Why: The launch moved to Friday." and the title before and after
  - two post edits with the words before and after
  - a publish with the platform's ID and link
  - the revision on each row

## Every writer of audit rows, and what it now keeps

All writers go through `writeAudit` in `src/lib/marketing/audit.ts`. Nothing else calls `marketingAuditLog.create`, and nothing in `src` updates or deletes audit rows.

| Writer | Changes | Revision | Reason | Provider |
|---|---|---|---|---|
| content.ts `content.update` | yes | yes | owner | |
| posts.ts `post.edit` | yes | yes | owner | |
| posts.ts `post.<action>` (transitionPost) | | yes | owner (route) or the platform's error on failed, uncertain and confirm_not_published | ID and link on published and confirm_published |
| publish.ts `post.publish_note` | | | | yes |
| publish.ts `campaign.ended`, `post.withdrawn`, `post.uncertain` | | yes | system | |
| campaigns.ts `campaign.update` or a status change | yes (product list as IDs) | yes | owner | |
| broadcasts.ts `broadcast.edit` | yes | yes | owner | |
| broadcasts.ts `broadcast.<action>` (approve, submit, reject, cancel) | | yes | | |
| ads.ts `ad.edit` and `ad.edit_live` | yes | yes | owner | |
| ads.ts `ad.created` | | yes | | IDs, status paused |
| ads.ts `ad.create_failed` | | yes | the platform's error | IDs it gave, status failed |
| settings.ts `settings.update` | yes | yes | owner | |

The remaining writers keep their earlier detail unchanged:

- create, delete and archive rows
- the AI rows
- capture rows
- audiences, partners and enquiries
- sync rows
- channel connect, refresh and disconnect
- contact rows, which list only the names of the fields changed and never the values

## Export, delete and retention

- No code path deletes or edits audit rows. Deleting content, a contact or an ad leaves its audit rows in place.
- Personal values are never written into `changes`, so keeping the rows keeps no personal data.
- Financial rows, such as ad budgets, spend caps and message costs, keep their numbers.
