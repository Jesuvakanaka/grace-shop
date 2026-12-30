#!/usr/bin/env bash
# Builds and tests one joined commit against master, from clean checkouts, and keeps all output. Made-up data on this machine only. ZP-975.
#   experiments/vs11-isolation/integration.sh prepare|checks|signed-in|browser|rollback|clean <folder> <joined commit> [master commit]
# Needs: Postgres 16 here with the login of DATABASE_URL, node_modules of this checkout, a Chromium for Playwright.
set -uo pipefail
step=$1; out=$(realpath -m "$2"); sha=$(git rev-parse --short=7 "$3"); old=$(git rev-parse --short=7 "${4:-origin/master}"); root=$(git rev-parse --show-toplevel)
base=${VS11_BASE:-${DATABASE_URL:?}}; w=/tmp/vs11-joined-$sha; here=$root/experiments/vs11-isolation; mkdir -p "$out"; export GRACE_ENV=test NEXT_TELEMETRY_DISABLED=1
db() { export DATABASE_URL="${base%/*}/vs11_joined_$1" DIRECT_URL="${base%/*}/vs11_joined_$1"; }
run() { # file, then the command
  local file="$out/$1.txt"; shift
  ( echo "\$ $*"; echo "commit $(git rev-parse HEAD)   $(git status --porcelain | wc -l) changed files"; echo; "$@" 2>&1; code=$?; echo; echo "exit code $code"; exit $code ) > "$file"; local code=$?
  echo "$(basename "$file"): exit $code | $(grep -E '^# (tests|pass|fail|skipped) |^  [0-9]+ (passed|failed|skipped)|different\.$' "$file" | tr -d '#' | tr '\n' ' ')"; return $code
}
# Never --test-force-exit for many files: node then drops the last results of a file without a word (seen: 756 of 760).
all() { run "$1" node --import tsx --test --test-reporter=tap --test-concurrency=1 "${@:2}"; }
tests() { run "$1" node --import tsx --test --test-force-exit --test-reporter=tap --test-concurrency=1 "${@:2}"; }

case $step in
prepare)
  for d in multi single before; do git worktree add -q --detach "$w/$d" "$([ $d = before ] && echo "$old" || echo "$sha")" && cp -a "$root/node_modules" "$w/$d/node_modules"; done
  for d in multi single before focus1 focus2 focus3 tz harare walk; do db $d; psql -q "$base" -c "DROP DATABASE IF EXISTS vs11_joined_$d WITH (FORCE)" -c "CREATE DATABASE vs11_joined_$d" 2>/dev/null; done
  ( cd "$w/before"; db before; npx prisma generate; npx prisma migrate deploy; node prisma/seed.js; npm run -s smoke:fixture; npx next build ) > "$out/build-before.txt" 2>&1; echo "before: $?"
  cd "$w/single"; npx prisma generate > /dev/null 2>&1; db single; run 0-migrations npx prisma migrate deploy; run 1-types npx tsc --noEmit -p .; run 2-lint node .github/scripts/lint-no-new-errors.mjs "$old"
  for d in multi focus1 focus2 focus3 tz harare walk; do db $d; npx prisma migrate deploy > /dev/null 2>&1; done
  ( db single; node prisma/seed.js; npm run -s smoke:fixture ) > "$out/fixture.txt" 2>&1; db single; run 3-build-single-shop npx next build
  cd "$w/multi"; npx prisma generate > /dev/null 2>&1; db multi; run 4-build-several-businesses env GRACE_MULTI_BUSINESS=true npx next build ;;
checks) # three parts of the focused tests, the shop-day tests on another clock and the several-business server side by side, each on its own database
  cd "$w/single"; mapfile -t all < "$here/integration-tests.txt"
  for n in 0 1 2; do part=(); for i in "${!all[@]}"; do [ $((i % 3)) = $n ] && part+=("${all[$i]}"); done; ( db focus$((n+1)); all 5-focused-$((n+1)) "${part[@]}" ) & done
  ( db tz; export TZ=Asia/Dubai; run 6-other-time-zone npm run test:tz ) &
  ( cd "$w/multi"; db multi; tests 7-isolation experiments/vs11-isolation/isolation.test.ts; rm -rf .next/cache/fetch-cache; tests 8-real-app experiments/vs11-isolation/real-app.test.ts ) & wait ;;
signed-in) # master's shop is filled, copied as it is, and the joined version's updates are applied to the copy, as an upgrade would
  up() { ( cd "$w/$1"; db "$2"; GRACE_IMAGE_DIR="$w/before/.data/uploads" exec node node_modules/next/dist/bin/next start -p "$3" ) > "$out/server-$1.txt" 2>&1 & for _ in $(seq 60); do curl -sf --noproxy localhost "localhost:$3/api/health" > /dev/null && return; sleep .5; done; echo "$1 did not start"; exit 1; }
  export PLAYWRIGHT_CHROMIUM_PATH=${PLAYWRIGHT_CHROMIUM_PATH:-/opt/pw-browsers/chromium}; cd "$root"; trap 'kill $(jobs -p) 2> /dev/null' EXIT
  up before before 3301; npx tsx "$here/signed-in.mts" fill http://localhost:3301 || exit 1
  psql -q "$base" -c "DROP DATABASE IF EXISTS vs11_joined_after WITH (FORCE)" -c "CREATE DATABASE vs11_joined_after" 2>/dev/null; pg_dump "${base%/*}/vs11_joined_before" | psql -q "${base%/*}/vs11_joined_after" > /dev/null
  ( cd "$w/single"; db after; run 9-upgrade-of-a-filled-shop npx prisma migrate deploy ); up single after 3302
  ( cd "$w/single"; run 10-signed-in-before-and-after npx tsx "$here/signed-in.mts" compare http://localhost:3301 http://localhost:3302 "$w/before" "$out/pictures" ) ;;
browser) # the storefront smoke test, then master's own browser tests of the signed-in screens it last changed, on the built single shop
  export PLAYWRIGHT_CHROMIUM_PATH=${PLAYWRIGHT_CHROMIUM_PATH:-/opt/pw-browsers/chromium}; cd "$w/single"
  ( db single; run 11-storefront-smoke npx playwright test -c playwright.smoke.config.ts --trace off ) &
  cat > joined.config.ts <<'C'
import base from './playwright.config'
export default { ...base, outputDir: 'test-results/joined', reporter: [['list']], use: { ...base.use, baseURL: 'http://localhost:3303', trace: 'off', video: 'off', screenshot: 'off', launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH } },
  webServer: { command: 'npx next start -p 3303', url: 'http://localhost:3303/api/health', reuseExistingServer: false, timeout: 60000 } }
C
  ( db walk; run 12-signed-in-browser-tests npx playwright test -c joined.config.ts auth day-closing day-selection daily-log creditor-payment debtor-payment products reports cash-position ) &
  ( cd "$w/multi"; db multi; tests 13-server experiments/vs11-isolation/vyra-server.test.ts; run 14-first-visit-on-a-phone npx tsx experiments/vs11-isolation/rehearsal.ts "$out/first-visit" ) & wait
  # products.spec.ts fails on the joined version; the same test on master says whether that is new
  cp joined.config.ts "$w/before/"; cd "$w/before"; db walk; run 15-products-test-on-master npx playwright test -c joined.config.ts products ;;
rollback) # after the updates of the joined version, master's program again: does it still read and write?
  up() { ( cd "$w/before"; db "$1"; GRACE_IMAGE_DIR="$w/before/.data/uploads" exec node node_modules/next/dist/bin/next start -p "$2" ) > "$out/server-rollback-$1.txt" 2>&1 & for _ in $(seq 60); do curl -sf --noproxy localhost "localhost:$2/api/health" > /dev/null && return; sleep .5; done; echo "$1 did not start"; exit 1; }
  export PLAYWRIGHT_CHROMIUM_PATH=${PLAYWRIGHT_CHROMIUM_PATH:-/opt/pw-browsers/chromium}; trap 'kill $(jobs -p) 2> /dev/null' EXIT
  psql -q "$base" -c "DROP DATABASE IF EXISTS vs11_joined_back WITH (FORCE)" -c "CREATE DATABASE vs11_joined_back" 2>/dev/null; ( cd "$w/single"; db back; npx prisma migrate deploy > /dev/null; node prisma/seed.js > /dev/null )
  up before 3301; up after 3304; up back 3305; cd "$w/before"
  run 16-rollback-master-writes-to-the-updated-database npx tsx "$here/signed-in.mts" fill http://localhost:3305
  run 17-rollback-master-reads-the-updated-shop npx tsx "$here/signed-in.mts" compare http://localhost:3301 http://localhost:3304 "$w/before" "$out/pictures-rollback" ;;
clean) for d in multi single before; do git worktree remove --force "$w/$d"; done; for d in multi single before after back focus1 focus2 focus3 tz harare walk; do psql -q "$base" -c "DROP DATABASE IF EXISTS vs11_joined_$d WITH (FORCE)" 2>/dev/null; done ;;
esac
