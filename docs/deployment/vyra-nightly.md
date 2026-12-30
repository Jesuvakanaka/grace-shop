# The nightly work of a Vyra server

One server holds several businesses. Every night `server/nightly.ts` does this for each of them, one after the other:

1. **Visits.** Counts yesterday and the day before, then deletes visit details older than 90 days and counts older than 25 months.
2. **Order of the products.** Works out what customers look at, for "Rank automatically" (`docs/storefront/ranking.md`).
3. **Review photos.** Deletes photos sent with a link that ended unused, or without consent. A photo that is still used
   anywhere, also as a website's logo or its own photo of a product, is kept.

The steps are the ones Grace Shop has (`src/lib/nightly.ts`); Grace Shop's own job is unchanged.

| What if | Then |
| -- | -- |
| One business's database is down | The others are done. The last line names it, and the program ends with 1 |
| One business hangs | It is left after 10 minutes, and the others get their turn |
| It runs twice | No harm |
| A night is missed | The next night does two days. For more: `--from` and `--to`, up to 90 days back |

```
npx tsx server/nightly.ts                                           # every business
npx tsx server/nightly.ts msasa --from 2027-01-01 --to 2027-01-07   # one business, missed days
```

It prints counts, never names, numbers, photos or logins. For an error it shows the step and the error's number only.

## On Google

`deploy-vyra.yml` puts the job `vyra-nightly` beside the server, with the server's own login. `vyra-nightly.yml` starts it
at 01:30 in Harare. **GitHub follows a timetable only on the main branch.** Until this work is merged there, start it by hand:

```
gcloud run jobs execute vyra-nightly --project=project-f4cd7300-6eb7-46cc-be3 --region=africa-south1 --wait
```

After adding a business, its database secret must be added to this job as well as to the server.

## Not here

- Marketing and Meta: those jobs know one shop only. Vyra Start does not include them.
- Backups: `docs/deployment/vyra-backup.md`.
- Messages to owners: `server/messages.ts` is a list for a person at Vyra, who sends them by hand.
