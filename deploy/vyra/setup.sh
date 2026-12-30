#!/usr/bin/env bash
# One-time set-up of Vyra's own place in Google Cloud. Run by the project's owner in Google Cloud Shell:
#   curl -fsSL https://raw.githubusercontent.com/jesuvakanaka/grace-shop/vs11/zp-975-isolation-spike/deploy/vyra/setup.sh -o vyra-setup.sh && bash vyra-setup.sh
# It only adds things whose names start with "vyra-". It does not change Grace Shop, Fieldstream or their data.
# If it stops half way, run it again: it carries on where it stopped.
set -euo pipefail
PROJECT=project-f4cd7300-6eb7-46cc-be3; NUMBER=266452509449; REGION=africa-south1
SQL=vyra-db; REPO=vyra-docker; BUCKET="vyra-pilot-photos-${NUMBER}"
DEPLOY="vyra-deploy@${PROJECT}.iam.gserviceaccount.com"; RUN="vyra-run@${PROJECT}.iam.gserviceaccount.com"; SETUP="vyra-setup@${PROJECT}.iam.gserviceaccount.com"
GRACE_DEPLOY="grace-shop-uat-deploy@${PROJECT}.iam.gserviceaccount.com"
export CLOUDSDK_CORE_PROJECT="${PROJECT}" CLOUDSDK_CORE_DISABLE_PROMPTS=1

say() { printf '\n%s\n' "$*"; }
quiet() { local out; out="$("$@" 2>&1)" || { echo "${out}" >&2; return 1; }; }
# Only "it does not exist" means it must be made. Any other failure stops here.
missing() {
  local out
  if out="$("$@" 2>&1)"; then return 1; fi
  if grep -qiE 'not[ _]?found|does not exist|404' <<<"${out}"; then return 0; fi
  echo "${out}" >&2; exit 1
}

cat <<'T'
This sets up Vyra's own database, photo storage and logins in Google Cloud.
The database costs money from today: about $65 to $72 a month, until it is deleted.
Grace Shop is not changed.
T
read -r -p 'Type yes to start: ' ANSWER </dev/tty
[[ "${ANSWER}" == "yes" ]] || { echo 'Nothing was done.'; exit 0; }

say '1 of 6  Checking your access'
quiet gcloud projects describe "${PROJECT}"
quiet gcloud services enable run.googleapis.com sqladmin.googleapis.com secretmanager.googleapis.com artifactregistry.googleapis.com iamcredentials.googleapis.com

say '2 of 6  Logins for the release program, the set-up program and the shop server'
for NAME in vyra-deploy vyra-setup vyra-run; do
  if missing gcloud iam service-accounts describe "${NAME}@${PROJECT}.iam.gserviceaccount.com"; then
    quiet gcloud iam service-accounts create "${NAME}" --display-name="${NAME}"; sleep 15
  fi
done
# The same GitHub repository that may release Grace Shop's test site may release Vyra.
MEMBERS="$(gcloud iam service-accounts get-iam-policy "${GRACE_DEPLOY}" --format=json | jq -r '.bindings[]? | select(.role=="roles/iam.workloadIdentityUser") | .members[]')"
[[ -n "${MEMBERS}" ]] || { echo 'The GitHub link of Grace Shop was not found.' >&2; exit 1; }
while read -r MEMBER; do quiet gcloud iam service-accounts add-iam-policy-binding "${DEPLOY}" --role=roles/iam.workloadIdentityUser --member="${MEMBER}"; done <<<"${MEMBERS}"
for WHO in "${RUN}" "${SETUP}"; do
  quiet gcloud iam service-accounts add-iam-policy-binding "${WHO}" --role=roles/iam.serviceAccountUser --member="serviceAccount:${DEPLOY}"
  quiet gcloud projects add-iam-policy-binding "${PROJECT}" --member="serviceAccount:${WHO}" --role=roles/cloudsql.client --condition=None
done
# The release program may touch only services and jobs named vyra-*: Grace Shop's own rule, with the name changed.
RULE="$(gcloud projects get-iam-policy "${PROJECT}" --format=json | jq -r --arg m "serviceAccount:${GRACE_DEPLOY}" '[.bindings[] | select(.role=="roles/run.admin" and .condition != null and (.members | index($m)))][0].condition.expression // empty')"
[[ "${RULE}" == *grace-shop-* ]] || { echo 'The name rule of the Grace Shop release login was not found.' >&2; exit 1; }
RULE_FILE="$(mktemp)"; jq -n --arg e "${RULE//grace-shop-/vyra-}" '{title:"only-vyra",expression:$e}' > "${RULE_FILE}"
quiet gcloud projects add-iam-policy-binding "${PROJECT}" --member="serviceAccount:${DEPLOY}" --role=roles/run.admin --condition-from-file="${RULE_FILE}"

say '3 of 6  A place for the program, and private photo storage'
missing gcloud artifacts repositories describe "${REPO}" --location="${REGION}" && quiet gcloud artifacts repositories create "${REPO}" --location="${REGION}" --repository-format=docker
quiet gcloud artifacts repositories add-iam-policy-binding "${REPO}" --location="${REGION}" --member="serviceAccount:${DEPLOY}" --role=roles/artifactregistry.writer
missing gcloud storage buckets describe "gs://${BUCKET}" && quiet gcloud storage buckets create "gs://${BUCKET}" --location="${REGION}" --uniform-bucket-level-access --public-access-prevention --soft-delete-duration=30d
quiet gcloud storage buckets add-iam-policy-binding "gs://${BUCKET}" --member="serviceAccount:${RUN}" --role=roles/storage.objectAdmin

say '4 of 6  The database. This takes 5 to 15 minutes. Leave this window open.'
if missing gcloud sql instances describe "${SQL}"; then
  gcloud sql instances create "${SQL}" --database-version=POSTGRES_16 --edition=enterprise --cpu=1 --memory=3840MiB --region="${REGION}" \
    --availability-type=zonal --storage-type=SSD --storage-size=10 --storage-auto-increase --backup-start-time=00:00 --enable-point-in-time-recovery \
    --retained-backups-count=14 --ssl-mode=ENCRYPTED_ONLY --deletion-protection \
    --database-flags=max_connections=200
fi
STATE="$(gcloud sql instances describe "${SQL}" --format='value(state)')"
[[ "${STATE}" == RUNNABLE ]] || { echo "The database is not ready yet (${STATE}). Wait 10 minutes, then run this again." >&2; exit 1; }
# Every shop has its own connections: docs/architecture/vyra-start-hosting-and-data.md. Changing this restarts the database once.
if ! gcloud sql instances describe "${SQL}" --format=json | tr -d ' \n' | grep -q '"name":"max_connections","value":"200"'; then
  quiet gcloud sql instances patch "${SQL}" --database-flags=max_connections=200
fi

say '5 of 6  Passwords. They are made here and kept only in Google.'
SOCKET="/cloudsql/${PROJECT}:${REGION}:${SQL}"
keep() { # name, value from standard input
  quiet gcloud secrets create "$1" --replication-policy=user-managed --locations="${REGION}" --data-file=-
}
new() { openssl rand -hex 24; }
if missing gcloud secrets describe vyra-db-admin; then
  P="$(new)"
  if gcloud sql users list --instance="${SQL}" --format='value(name)' | grep -qx vyra_admin; then quiet gcloud sql users set-password vyra_admin --instance="${SQL}" --password="${P}"
  else quiet gcloud sql users create vyra_admin --instance="${SQL}" --password="${P}"; fi
  printf 'postgresql://vyra_admin:%s@localhost/postgres?host=%s' "${P}" "${SOCKET}" | keep vyra-db-admin
fi
missing gcloud secrets describe vyra-db-pilot && printf 'postgresql://vyra_pilot:%s@localhost/vyra_pilot?host=%s' "$(new)" "${SOCKET}" | keep vyra-db-pilot
for NAME in vyra-session-key vyra-hearts-key vyra-marketing-key; do missing gcloud secrets describe "${NAME}" && new | tr -d '\n' | keep "${NAME}"; done
missing gcloud secrets describe vyra-pilot-owner && openssl rand -hex 9 | tr -d '\n' | keep vyra-pilot-owner
may_read() { local who="$1"; shift; for NAME in "$@"; do quiet gcloud secrets add-iam-policy-binding "${NAME}" --member="serviceAccount:${who}" --role=roles/secretmanager.secretAccessor; done; }
may_read "${RUN}" vyra-db-pilot vyra-session-key vyra-hearts-key vyra-marketing-key # the shop server cannot read the other two
may_read "${SETUP}" vyra-db-admin vyra-db-pilot vyra-pilot-owner

say '6 of 6  Done.'
cat <<T
Vyra's place in Google Cloud is ready. Tell Claude: "the set-up is done".
Your login for the permanent shop, once it is released (write it down, and do not send it to anyone):
  name      owner
  password  $(gcloud secrets versions access latest --secret=vyra-pilot-owner)
T
