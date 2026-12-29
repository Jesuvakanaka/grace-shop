# Vyra: the owner's own copy of the business (ZP-1558)

More, then "Download your data" (`/settings/your-data`), for the owner only and only on a server with several businesses.
`GET /api/business/export` gives a ZIP of tables; `?photos=1` adds every product photo and video, logos, category pictures and the
review photos customers agreed to show. `READ ME.txt` in the file says what each table is.

- The tables are read at one moment, so sales and their products always match. Pictures follow one at a time, straight to the
  phone; nothing is kept on the server.
- Never in it: passwords, keys, the cost of AI to Vyra, visitor statistics, people the owner erased, and AI drafts that are
  not products yet. The download is written in the activity log with the number of contacts, never their names.
- Text that a spreadsheet would run gets a leading `'`. Times are Zimbabwe's.
- The file stops at 3.8 GB. What does not fit, or is missing from storage, is listed in `NOT INCLUDED.csv`.
- The request may last an hour (`--timeout=3600` in `deploy-vyra.yml`). A download that breaks off has to start again.

This is a copy to read or take elsewhere. To bring a shop back after an accident, use `docs/deployment/vyra-backup.md`.
