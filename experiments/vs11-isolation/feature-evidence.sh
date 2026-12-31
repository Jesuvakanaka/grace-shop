#!/usr/bin/env bash
# ZP-1669: the feature evidence, run from a clean checkout of one commit and kept as files.
# It is the same thing a reviewable job would do, on this machine only: no cloud, no CI, no shared database.
#   bash experiments/vs11-isolation/feature-evidence.sh <commit> <folder for everything it writes>
# It makes its own working copy of <commit> (git worktree) beside this checkout, so nothing uncommitted can take part.
# The installed packages are the ones of the checkout it is started from (linked file by file, nothing is installed);
# the database client is generated afresh from the commit's own schema. Needs Postgres on this machine (DATABASE_URL, VS11_ADMIN_URL or the
# defaults) and a Chromium (PLAYWRIGHT_CHROMIUM_PATH when it is not Playwright's own).
# Every command is written to run-record.txt with its exit status and its counts; every log and picture is kept
# beside it with its sha256, so a reviewer can run the same lines and compare.
set -u
HERE="$(cd "$(dirname "$0")/../.." && pwd)"
COMMIT=$(git -C "$HERE" rev-parse "${1:?commit}") || exit 2
OUT=$(mkdir -p "${2:?folder}" && cd "$2" && pwd); COPY="$(dirname "$HERE")/.feature-evidence-${COMMIT:0:10}"
git -C "$HERE" worktree remove --force "$COPY" >/dev/null 2>&1; rm -rf "$COPY"
git -C "$HERE" worktree add --detach "$COPY" "$COMMIT" >/dev/null 2>&1 || { echo "cannot check out $COMMIT"; exit 2; }
cp -al "$HERE/node_modules" "$COPY/node_modules" || { echo "cannot link the packages"; exit 2; }
rm -rf "$COPY/node_modules/.prisma" "$COPY/node_modules/.cache"; cp -r "$HERE/node_modules/.prisma" "$COPY/node_modules/.prisma"
cd "$COPY"; mkdir -p "$OUT/pictures"; R="$OUT/run-record.txt"; FAILED=0
{
  echo "Feature evidence run record"
  echo "started (UTC):     $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "commit:            $COMMIT"
  echo "working copy:      a fresh git worktree of that commit; uncommitted files in it: $(git status --porcelain | wc -l)"
  echo "node:              $(node --version)   postgres: $(psql --version 2>/dev/null | head -1)"
  echo "environment:       made-up data only; GRACE_MULTI_BUSINESS=true, VYRA_SAMPLE_AI=true (no AI key), local photo storage; every database is made and dropped by the run"
  echo
} > "$R"
# name, log file, then the command. The counts are node:test's own last lines.
step() {
  local name=$1 log=$2; shift 2
  echo "\$ $*" >> "$R"
  "$@" > "$OUT/$log" 2>&1; local status=$?
  { echo "  $name: exit status $status   $(grep -E '^# (tests|pass|fail|skipped) ' "$OUT/$log" | tr '\n' ' ')"; echo; } >> "$R"
  [ "$status" = 0 ] || FAILED=1
}
export GRACE_ENV=test
step "client for the database" 0-prisma.log npx prisma generate
step "type check" 1-types.log npx tsc --noEmit -p .
step "rules, without a server" 2-rules.log npx tsx --test tests/category-checks.test.ts tests/variants.test.ts tests/finished-options.test.ts tests/electronics-search.test.ts tests/storefront-technology.test.ts tests/product-preview.test.ts tests/variant-prices.test.ts tests/enquiry-list.test.ts tests/search-one-choice.test.ts tests/draft-sites.test.ts tests/storefront-feed-guide.test.ts
rm -rf .next
step "build" 3-build.log env GRACE_MULTI_BUSINESS=true npx next build
pg_isready -q || { service postgresql start >/dev/null 2>&1; sleep 5; }
step "two businesses on the real program (approval, colours, finished sizes, category checks, Studio, isolation)" 4-real-app.log npx tsx --test --test-concurrency=1 experiments/vs11-isolation/real-app.test.ts
pg_isready -q || { service postgresql start >/dev/null 2>&1; sleep 5; }
step "isolation of databases and photos" 5-isolation.log npx tsx --test --test-concurrency=1 experiments/vs11-isolation/isolation.test.ts
pg_isready -q || { service postgresql start >/dev/null 2>&1; sleep 5; }
step "journeys A to G in a browser (retry of the AI service is in D)" 6-journeys.log env -u GRACE_ENV npx tsx experiments/vs11-isolation/journeys.ts "$OUT/pictures"
{
  echo "finished (UTC):    $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "overall:           $([ $FAILED = 0 ] && echo every step ended with exit status 0 || echo AT LEAST ONE STEP FAILED)"
  echo
  echo "--- journeys result ---"; cat "$OUT/pictures/result.txt" 2>/dev/null
  echo "--- sha256 of every log ---"; (cd "$OUT" && sha256sum ./*.log | sed 's/  \.\//  /')
  echo "--- sha256 of every picture ($(ls "$OUT"/pictures/*.png 2>/dev/null | wc -l)) ---"; (cd "$OUT/pictures" && sha256sum ./*.png 2>/dev/null | sed 's/  \.\//  /')
} >> "$R"
cd "$HERE"; git worktree remove --force "$COPY" >/dev/null 2>&1; rm -rf "$COPY"
echo "overall exit $FAILED, record in $R"; exit $FAILED
