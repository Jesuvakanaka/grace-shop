# Rehearsal: one shop brought back from Google's own copy (ZP-975)

**Never done.** It needs the lasting server and Michael's yes, because it makes a second database that costs money while it exists (about $0.07 an hour).
Do it with the made-up pilot shop, **before any real customer**, and again after each change to the database server. The commands were written from
Google's pages (22 October and 22 December 2026) and not run, so expect to correct something; that is what a rehearsal is for.

What is already proven on one machine: the same way of working, with a nightly copy, the log of changes, one shop taken from it, a photo that is missing
(refused, nothing changed) and the same with the photo back (`experiments/vs11-isolation/recovery.ts`; `docs/evidence/vs11-checkpoint-06/recovery.txt`). What only Google can show: its button, its time, its logins on
the copy, and its photo storage.

**How far back.** Every night is kept 14 days. *Any moment* reaches back at most **7 days**: that is the longest Google keeps the log on this kind of server.

## Steps, in Google Cloud Shell

```bash
export CLOUDSDK_CORE_PROJECT=<the project of deploy/vyra/setup.sh>; R=africa-south1; N=<the project number>
DB="$CLOUDSDK_CORE_PROJECT:$R:vyra-db"; IMAGE=<the image of the running vyra-start>
```

1. In the pilot shop add a product with a photo, called "Before". Wait 5 minutes. Write the time down: `T=$(date -u +%Y-%m-%dT%H:%M:%SZ)`.
2. Wait 5 minutes. Do the damage, by hand in the app: delete "Before", change a price, add a product called "After". Then take the photo of "Before"
   out of the shop's bucket (`gcloud storage rm gs://vyra-pilot-photos-$N/products/<its name>`), as a real accident could.
3. Start the clock. Make the second database server as it was at T, and write down how long it takes:

   ```bash
   time gcloud sql instances clone vyra-db vyra-db-again --point-in-time="$T"
   ```
4. **First without the photo: it must be refused.** The second server holds the shop of time T, the bucket holds the photos of now. The job takes the shop
   from the second server and puts it back. The login is the shop's own, so no other shop can be touched. The job stops by itself if the two database
   addresses are not two different ones, and `--other-server` makes the program check the same from what the backup says about itself.

   ```bash
   DIR=$(gcloud run services describe vyra-start --region=$R --format=json | jq -r '.spec.template.spec.containers[0].env[] | select(.name=="VYRA_DIRECTORY").value')
   gcloud run jobs deploy vyra-restore --region=$R --image="$IMAGE" --service-account="vyra-run@$CLOUDSDK_CORE_PROJECT.iam.gserviceaccount.com" \
     --set-cloudsql-instances="$DB,$DB-again" --set-secrets=VYRA_DB_PILOT=vyra-db-pilot:latest --set-env-vars="^@^GRACE_IMAGE_STORAGE=gcs@VYRA_DIRECTORY=$DIR" \
     --command=sh --args='^@^-c@set -e; FROM="$(printf %s "$VYRA_DB_PILOT" | sed "s/:vyra-db$/:vyra-db-again/")"; [ "$FROM" != "$VYRA_DB_PILOT" ] || { echo "The second server is not named: stopped, nothing was done."; exit 1; }; VYRA_DB_PILOT="$FROM" node --import tsx server/backup.ts save pilot /tmp/pilot; node --import tsx server/backup.ts restore pilot /tmp/pilot --replace --other-server' \
     --tasks=1 --max-retries=0 --task-timeout=30m --memory=2Gi --cpu=1
   gcloud run jobs execute vyra-restore --region=$R --wait
   ```

   It must end with an error, and its log must say "NOT brought back. Nothing was changed." and name the photo. Look at the shop: it is still damaged, exactly
   as before. If the job went through, **stop here**: that is a fault to report, not a result.
5. Bring the photo back from what the bucket keeps for 30 days (`gcloud storage ls --soft-deleted gs://vyra-pilot-photos-$N/products/`, then
   `gcloud storage restore` with the address and number it shows). Run the same job again, with the clock: `time gcloud run jobs execute vyra-restore --region=$R --wait`.
   Its log says where the backup was saved from; that must be the second server. It must end without an error.
6. Start the server again so that it forgets the pages it remembers (`gcloud run services update vyra-start --region=$R --update-labels=again=$(date +%s)`). Stop the clock.
7. Look, as the owner and as a customer: "Before" is back with its photo, the price is right, "After" is gone. Both websites open.
8. Clean up **only** the second server and the job. Read the name twice:

   ```bash
   gcloud sql instances patch vyra-db-again --no-deletion-protection; gcloud sql instances delete vyra-db-again
   gcloud run jobs delete vyra-restore --region=$R
   ```

## Passed when

- step 4 was refused and changed nothing;
- in step 5 the job says that every table is what was saved, and step 7 is right;
- these are written down: minutes for step 3, for step 5, from start to open again, and how much later than T the last kept change was;
- the second server and the job are gone.

Not passed: do not take a customer. The shop's data from before the restore is still in its database as `before_restore_<time>`.

Then Michael decides what Vyra may promise a shop: how much work can be lost, and how long bringing it back may take. Nothing is promised today.
