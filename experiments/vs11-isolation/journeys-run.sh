#!/usr/bin/env bash
# ZP-1669: one written record of a journeys run, for the commit it ran on. No cloud, no CI: this machine only.
#   bash experiments/vs11-isolation/journeys-run.sh <folder for pictures> <folder for the record>
# Needs Postgres on this machine (VS11_ADMIN_URL or the default) and Chromium (PLAYWRIGHT_CHROMIUM_PATH when not Playwright's own).
set -u
cd "$(dirname "$0")/../.."
PICTURES=${1:-/tmp/journeys}; RECORD=${2:-/tmp/journeys-record}; mkdir -p "$RECORD"; OUT="$RECORD/run-record.txt"
{
  echo "Journeys run record"
  echo "started (UTC):     $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "commit:            $(git rev-parse HEAD)"
  echo "branch:            $(git rev-parse --abbrev-ref HEAD)"
  echo "uncommitted files: $(git status --porcelain | wc -l)"
  echo "node:              $(node --version)   postgres: $(psql --version 2>/dev/null | head -1)"
  echo "environment:       GRACE_MULTI_BUSINESS=true, VYRA_SAMPLE_AI=true (no AI key), GRACE_IMAGE_STORAGE=local, two empty databases made and dropped by the run"
  echo
  echo "\$ rm -rf .next/types .next/cache/fetch-cache && GRACE_MULTI_BUSINESS=true npx next build"
} > "$OUT"
rm -rf .next/types .next/cache/fetch-cache
GRACE_MULTI_BUSINESS=true npx next build > "$RECORD/build.log" 2>&1; BUILD=$?
{ grep -E "Compiled|Failed|Type error|error" "$RECORD/build.log" | head -5; echo "build exit status: $BUILD"; echo; echo "\$ npx tsx experiments/vs11-isolation/journeys.ts $PICTURES"; } >> "$OUT"
RUN=1
if [ "$BUILD" = 0 ]; then env -u GRACE_ENV npx tsx experiments/vs11-isolation/journeys.ts "$PICTURES" > "$RECORD/journeys.log" 2>&1; RUN=$?; fi
{
  echo "journeys exit status: $RUN"
  echo "finished (UTC):    $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo
  echo "--- result.txt ---"; cat "$PICTURES/result.txt" 2>/dev/null
  echo "--- pictures kept ($(ls "$PICTURES"/*.png 2>/dev/null | wc -l)), sha256 of each ---"
  (cd "$PICTURES" && sha256sum ./*.png 2>/dev/null | sed 's/  \.\//  /')
} >> "$OUT"
rm -f "$RECORD/build.log"
echo "exit $RUN, record in $OUT"; exit $RUN
