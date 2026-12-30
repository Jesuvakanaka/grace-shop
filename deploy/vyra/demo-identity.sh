#!/usr/bin/env bash
# ZP-1647, review finding 02: gives the Vyra test copy an identity of its own, which may do nothing at all in Google Cloud.
# Until now it runs as grace-shop-uat-run, which can read the data and secrets of Grace Shop's test site. The test copy needs none
# of that: its database is inside the container and its keys are made at every start.
# Run by the project's owner in Google Cloud Shell. NOT RUN YET: it changes live permissions, so it waits for the owner's yes.
#   bash demo-identity.sh          shows what would change, and changes nothing
#   bash demo-identity.sh apply    makes the identity, lets the release program use it, and moves the running test copy to it
#   bash demo-identity.sh check    says whether the test copy uses it and that it holds no role
#   bash demo-identity.sh undo     moves the test copy back to the old identity and removes the new one
# It costs nothing and does not touch grace-shop-uat, its database, photos or secrets.
set -euo pipefail
PROJECT=project-f4cd7300-6eb7-46cc-be3; REGION=africa-south1; SERVICE=grace-shop-vyra-demo
NEW="vyra-demo-run@${PROJECT}.iam.gserviceaccount.com"; OLD="grace-shop-uat-run@${PROJECT}.iam.gserviceaccount.com"
DEPLOY="grace-shop-uat-deploy@${PROJECT}.iam.gserviceaccount.com"
export CLOUDSDK_CORE_PROJECT="${PROJECT}" CLOUDSDK_CORE_DISABLE_PROMPTS=1

exists() { # only "it does not exist" means no; any other failure stops here
  local out
  if out="$(gcloud iam service-accounts describe "${NEW}" 2>&1)"; then return 0; fi
  grep -qiE 'not[ _]?found|does not exist|404' <<<"${out}" && return 1
  echo "${out}" >&2; exit 1
}
runs_as() { gcloud run services describe "${SERVICE}" --region="${REGION}" --format='value(spec.template.spec.serviceAccountName)'; }
roles() { gcloud projects get-iam-policy "${PROJECT}" --flatten='bindings[].members' --filter="bindings.members:serviceAccount:${NEW}" --format='value(bindings.role)'; }
no_roles() {
  local held; held="$(roles)"
  [[ -z "${held}" ]] || { echo "STOP: the new identity holds project roles, and it must hold none: ${held}" >&2; exit 1; }
}

case "${1:-plan}" in
  plan)
    echo "The test copy runs as: $(runs_as)"
    exists && echo "${NEW} is there already." || echo "Would make ${NEW}, with no role."
    echo "Would let ${DEPLOY} start services as it, and move ${SERVICE} to it. Nothing was changed." ;;
  apply)
    exists || { gcloud iam service-accounts create vyra-demo-run --display-name='Vyra test copy (no access)' --quiet; sleep "${WAIT:-15}"; }
    no_roles
    gcloud iam service-accounts add-iam-policy-binding "${NEW}" --role=roles/iam.serviceAccountUser --member="serviceAccount:${DEPLOY}" --quiet >/dev/null
    gcloud run services update "${SERVICE}" --region="${REGION}" --service-account="${NEW}" --quiet
    [[ "$(runs_as)" == "${NEW}" ]] || { echo 'The test copy did not move.' >&2; exit 1; }
    echo 'Done. The test copy has no access to anything in Google Cloud.' ;;
  check)
    [[ "$(runs_as)" == "${NEW}" ]] || { echo "NOT SAFE YET: it runs as $(runs_as)" >&2; exit 1; }
    no_roles; echo 'Good: its own identity, with no role in this project.' ;;
  undo)
    gcloud run services update "${SERVICE}" --region="${REGION}" --service-account="${OLD}" --quiet
    if exists; then gcloud iam service-accounts delete "${NEW}" --quiet; fi
    echo 'Undone.' ;;
  *) echo 'Use: plan, apply, check or undo.' >&2; exit 2 ;;
esac
