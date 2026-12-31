# Rehearsal: one shop brought back from Google's own copy (ZP-975)

**Never done.** It needs the lasting server and Michael's yes, because it makes a second database that costs money while it exists (about $0.07 an hour).
Do it with the made-up pilot shop, **before any real customer**, and again after each change to the database server. The commands were written from
Google's pages (22 October and 22 December 2026) and not run, so expect to correct something; that is what a rehearsal is for.

What is already proven on one machine: the same way of working, with a nightly copy, the log of changes and one shop taken from it
(`experiments/vs11-isolation/recovery.ts`; `docs/evidence/vs11-checkpoint-02/recovery.txt`). What only Google can show: its button, its time, its logins on
the copy, and its photo storage.

**How far back.** Every night is kept 14 days. *Any moment* reaches back at most **7 days**: that is the longest Google keeps the log on this kind of server.

## Steps, in Google Cloud Shell

```bash
export CLOUDSDK_CORE_PROJECT=<the project of deploy/vyra/setup.sh>; R=africa-south1; N=<the project number>
DB="$CLOUDSDK_CORE_PROJECT:$R:vyra-db"; IMAGE=<the image of the running vyra-start>
```

1. In the pilot shop add a product with a photo, called "Before". Wait 5 minutes. Write the time down: `T=$(date -u +%Y-%m-%dT%H:%M:%SZ)`.
2. Wait 5 minutes. Do the damage, by hand in the app: delete "Before", change a price, add a product called "After".
3. Start the clock. Make the second database server as it was at T, and write down how long it takes:

   ```bash
   time gcloud sql instances clone vyra-db vyra-db-again --point-in-time="$T"
   ```
4. Take the shop from it and put it back, in one job. The login is the shop's own, so no other shop can be touched:

   ```bash
   DIR=$(gcloud run services describe vyra-start --region=$R --format=json | jq -r '.spec.template.spec.containers[0].env[] | select(.name=="VYRA_DIRECTORY").value')
   gcloud run jobs deploy vyra-restore --region=$R --image="$IMAGE" --service-account="vyra-run@$CLOUDSDK_CORE_PROJECT.iam.gserviceaccount.com" \
     --set-cloudsql-instances="$DB,$DB-again" --set-secrets=VYRA_DB_PILOT=vyra-db-pilot:latest --set-env-vars="^@^GRACE_IMAGE_STORAGE=gcs@VYRA_DIRECTORY=$DIR" \
     --command=sh --args='^@^-c@set -e; VYRA_DB_PILOT="$(printf %s "$VYRA_DB_PILOT" | sed "s/:vyra-db$/:vyra-db-again/")" node --import tsx server/backup.ts save pilot /tmp/pilot; node --import tsx server/backup.ts restore pilot /tmp/pilot --replace' \
     --tasks=1 --max-retries=0 --task-timeout=30m --memory=2Gi --cpu=1
   time gcloud run jobs execute vyra-restore --region=$R --wait
   ```
5. Start the server again so that it forgets the pages it remembers (`gcloud run services update vyra-start --region=$R --update-labels=again=$(date +%s)`). Stop the clock.
6. Look, as the owner and as a customer: "Before" is back with its photo, the price is right, "After" is gone. Both websites open.
7. Photos: delete one file from the shop's bucket, bring it back with `gcloud storage restore`, open its product.
8. Clean up **only** the second server and the job. Read the name twice:

   ```bash
   gcloud sql instances patch vyra-db-again --no-deletion-protection; gcloud sql instances delete vyra-db-again
   gcloud run jobs delete vyra-restore --region=$R
   ```

## Passed when

- the job says that every table is what was saved, and step 6 and 7 are right;
- these are written down: minutes for step 3, for step 4, from start to open again, and how much later than T the last kept change was;
- the second server and the job are gone.

Not passed: do not take a customer. The shop's data from before the restore is still in its database as `before_restore_<time>`.

Then Michael decides what Vyra may promise a shop: how much work can be lost, and how long bringing it back may take. Nothing is promised today.
