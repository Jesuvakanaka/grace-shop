# Vyra: saving one business and bringing it back (ZP-1558)

For the person who runs Vyra. `server/backup.ts` works on one business at a time, with that business's own login and photo
storage. It needs the server's usual settings, and `psql` and `pg_dump` of the database's own version (16).

```bash
npx tsx server/backup.ts save msasa /safe/msasa-2027-01-15      # the shop stays open
npx tsx server/backup.ts check /safe/msasa-2027-01-15           # is every file whole?
npx tsx server/backup.ts restore msasa /safe/msasa-2027-01-15   # into an empty database
npx tsx server/backup.ts restore msasa /safe/msasa-2027-01-15 --replace
```

The folder holds customer details and password hashes. Keep it as private as the shop itself, and never in this repository.

## Bringing a shop back

1. Find out when the damage happened, and pick a backup from before it.
2. If the database still exists, save it as it is now, under another name.
3. If the database is gone, run `server/new-database.ts`. It makes an empty one.
4. Run `restore`. Use `--replace` when the database still holds data.
5. Run `server/migrate.ts`, then start the server again, or it can go on showing pages it remembers.
6. Sign in as the owner. Look at the products, prices, photos and websites.

What the program makes sure of:

- It refuses another business's backup, a damaged or unfinished one, and a full database without `--replace`.
- It refuses, before anything is changed, a backup whose database names a photo or video that is neither in the backup nor in the shop's photo
  storage. `save` already says so ("LOOK AT THIS"). Bring the files back into the storage and save again. Only when they are lost for good:
  `--without-missing-photos`, and the products concerned will show no photo.
  A file counts only in its own folder: `products/<name>` for a product photo, `videos/<name>` for a video and its first picture. A file
  of the same name in the other folder, or in another shop's storage, is not that file. Names in the statistics tables (`Analytics…`) are
  not looked at: visitors' browsers send them. The rehearsal never uses `--without-missing-photos`.
- With `--other-server` it also refuses a backup that was saved from the very database it would go into. Use it whenever the backup comes from a
  second database server.
- Photos come back first. The database is then replaced in one step and every table is compared with what was saved. If anything
  differs, or the load fails, the database stays as it was.
- Nothing is deleted. The replaced data stays in the same database as `before_restore_<time>`, and photos made after the backup
  stay. A person removes them later, when nobody needs them.

What was done after the backup is not in it. Look at these with the owner:

- sales, stock counts and products entered since then (they are in `before_restore_<time>`)
- AI credits bought or used since then: compare with the payments received, and correct with `server/studio-credits.ts`
- staff who were removed since then: they can sign in again until they are removed again

## On Google (not tried yet)

Google saves the whole database server every night and can go back to any minute of the last 7 days; it cannot bring back one
business alone. To do that: make a second database server from the wanted minute (it costs money while it exists), run `save` with
the business's `VYRA_DB_<ID>` pointing at that second server, run `restore --replace` with the usual setting, then delete the second
server. Every step: `vyra-restore-rehearsal.md`. Deleted photos can be brought back from the bucket for 30 days; do that before `save`.

## Tested

`experiments/vs11-isolation/vyra-server.test.ts`, on one machine with made-up data: a damaged shop and a shop that lost its
database and every photo both came back complete and opened, and the other businesses did not change.
