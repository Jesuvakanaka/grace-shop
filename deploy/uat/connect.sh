#!/usr/bin/env bash
# Run once with gcloud as an authorised administrator. No build is submitted here.
set -euo pipefail
project=project-f4cd7300-6eb7-46cc-be3
region=${CONNECTION_REGION:?Set CONNECTION_REGION to the existing zimparts-github connection region}
account="grace-shop-uat-builder@$project.iam.gserviceaccount.com"
remote=https://github.com/Jesuvakanaka/grace-shop.git
connection=zimparts-github
name=grace-shop
flags=(--project="$project" --region="$region")
gcloud iam service-accounts describe "$account" --project="$project" >/dev/null
gcloud builds connections describe "$connection" "${flags[@]}" >/dev/null
repos=(--connection="$connection" "${flags[@]}")
if ! gcloud builds repositories describe "$name" "${repos[@]}" >/dev/null 2>&1; then
  gcloud builds repositories create "$name" --remote-uri="$remote" "${repos[@]}"
fi
[[ $(gcloud builds repositories describe "$name" "${repos[@]}" --format='value(remoteUri)') == "$remote" ]]
gcloud builds triggers create github "${flags[@]}" --name=grace-shop-uat-deploy \
  --repository="projects/$project/locations/$region/connections/$connection/repositories/$name" \
  --branch-pattern='^uat$' --build-config=deploy/uat/cloudbuild.yaml \
  --service-account="projects/$project/serviceAccounts/$account"
