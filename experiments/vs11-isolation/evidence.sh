#!/usr/bin/env bash
# Repeats the focused checks of named commits, each from a clean checkout of exactly that commit and a new empty database, and keeps
# everything the programs print. Made-up data on this machine only. ZP-975, for the independent review.
#   experiments/vs11-isolation/evidence.sh <folder for the output>
# Needs: Postgres 16 here with the login of DATABASE_URL (it must be able to make databases), and node_modules of this checkout.
set -uo pipefail
out=$(realpath -m "${1:?a folder for the output}"); root=$(git rev-parse --show-toplevel); base=${DATABASE_URL:?}; mkdir -p "$out"; bad=0
export GRACE_ENV=test NEXT_TELEMETRY_DISABLED=1
run() { # file, then the command
  local file=$1; shift
  ( echo "\$ $*"; echo "commit $(git rev-parse HEAD)   $(git status --porcelain | wc -l) changed files"; echo; "$@" 2>&1; local code=$?; echo; echo "exit code $code"; exit $code ) > "$file"
  local code=$?; [ $code = 0 ] || bad=1
  echo "$(basename "$file"): exit $code | $(grep -E '^# (tests|pass|fail|skipped) ' "$file" | tr -d '#' | tr '\n' ' ')"
}
slice() { # commit, needs a build (yes or no), then name=command lines on stdin
  local sha=$1 build=$2 work db; work=$(mktemp -d); db=vs11_evidence_$sha
  git worktree add -q --detach "$work/app" "$sha" && cp -a "$root/node_modules" "$work/app/node_modules" && cd "$work/app" || exit 1
  psql -q "$base" -c "DROP DATABASE IF EXISTS $db WITH (FORCE)" -c "CREATE DATABASE $db" 2>/dev/null; export DATABASE_URL="${base%/*}/$db" DIRECT_URL="${base%/*}/$db"
  npx prisma generate > /dev/null 2>&1; run "$out/$sha-0-migrations.txt" npx prisma migrate deploy; run "$out/$sha-1-types.txt" npx tsc --noEmit -p .
  [ "$build" = no ] || run "$out/$sha-2-build.txt" env GRACE_MULTI_BUSINESS=true npx next build
  while IFS='=' read -r name command; do [ -z "$name" ] || { rm -rf .next/cache/fetch-cache; eval "run '$out/$sha-$name.txt' $command" < /dev/null; }; done
  cd "$root"; git worktree remove --force "$work/app"; rm -rf "$work"; export DATABASE_URL=$base; psql -q "$base" -c "DROP DATABASE $db WITH (FORCE)"
}
TAP="node --import tsx --test --test-force-exit --test-reporter=tap"
slice 6b115fb yes <<S
3-colours=$TAP tests/website-colours.test.ts
4-colours-migration-up-back-up=$TAP experiments/vs11-isolation/colours-migration.test.ts
5-colours-real-app=$TAP --test-name-pattern="own colours" experiments/vs11-isolation/real-app.test.ts
6-isolation=$TAP experiments/vs11-isolation/isolation.test.ts
S
slice 483585f yes <<S
3-directory=$TAP tests/vyra-directory.test.ts
4-server-with-nightly=$TAP experiments/vs11-isolation/vyra-server.test.ts
S
slice b948e4d yes <<S
3-roles-and-addresses=$TAP --test-concurrency=1 tests/team-access.test.ts tests/host-routing.test.ts
4-server-with-help=$TAP experiments/vs11-isolation/vyra-server.test.ts
5-real-app-all=$TAP experiments/vs11-isolation/real-app.test.ts
S
exit $bad
