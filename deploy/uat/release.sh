#!/usr/bin/env bash
set -euo pipefail
project=project-f4cd7300-6eb7-46cc-be3
region=africa-south1
service=grace-shop-uat
[[ $1 == "$project" && $2 =~ ^[0-9a-f]{40}$ && $3 =~ ^[0-9a-f-]+$ ]]
image="$region-docker.pkg.dev/$project/$service-docker/grace-shop"
digest=$(gcloud artifacts docker images describe "$image:$2" --project="$project" --format='get(image_summary.digest)')
[[ $digest =~ ^sha256:[0-9a-f]{64}$ ]]
ref="$image@$digest"
tag="candidate-${3:0:12}"
revision="$service-${3:0:12}"
run() { gcloud run "$@" --project="$project" --region="$region" --quiet; }
describe() { run services describe "$service" --format=json; }
[[ $(gcloud sql instances describe fieldstream-uat-db --project="$project" --format='value(state)') == RUNNABLE ]]
# Preserve existing service accounts, secrets, connections and feature switches.
before=$(describe | python3 -c 'import json,sys; print(next(t["revisionName"] for t in json.load(sys.stdin)["status"]["traffic"] if t.get("percent")==100))')
run jobs update "$service-migrate" --image="$ref" --command=npm --args=run,migrate
run jobs execute "$service-migrate" --wait
run services update "$service" --image="$ref" --no-traffic --revision-suffix="${3:0:12}" --tag="$tag"
candidate=$(describe | python3 -c 'import json,sys
traffic=json.load(sys.stdin)["status"]["traffic"]
assert any(t.get("percent")==100 and t.get("revisionName")==sys.argv[3] for t in traffic)
print(next(t["url"] for t in traffic if t.get("tag")==sys.argv[1] and t.get("revisionName")==sys.argv[2]))' "$tag" "$revision" "$before")
bash .github/scripts/smoke-test.sh "$candidate" candidate
run services update-traffic "$service" --to-revisions="$revision=100"
verify() {
  local url
  url=$(describe | python3 -c 'import json,sys
s=json.load(sys.stdin)["status"]
assert any(t.get("percent")==100 and t.get("revisionName")==sys.argv[1] for t in s["traffic"])
print(s["url"])' "$revision") || return 1
  bash .github/scripts/smoke-test.sh "$url" service
}
if ! verify; then
  run services update-traffic "$service" --to-revisions="$before=100"
  exit 1
fi
run jobs update "$service-analytics-rollup" --image="$ref"
run services update-traffic "$service" --remove-tags="$tag"
echo "Verified $revision at $2, image $ref. Previous revision $before."
