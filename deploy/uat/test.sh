#!/usr/bin/env bash
set -euo pipefail
# Share a private network namespace with a disposable server. No published port.
db=$(docker run -d --rm -e POSTGRES_PASSWORD=test_only -e POSTGRES_DB=grace_ci postgres:16-bookworm)
trap 'docker rm -f "$db" >/dev/null' EXIT
docker run --rm --network="container:$db" -v /workspace:/workspace -w /workspace node:24-trixie bash -ec '
  apt-get update -qq
  apt-get install -y -qq postgresql-client ffmpeg
  export GRACE_ENV=test NEXT_TELEMETRY_DISABLED=1 TZ=UTC
  export DATABASE_URL=postgresql://postgres:test_only@localhost:5432/grace_ci
  export DIRECT_URL=$DATABASE_URL JWT_SECRET=disposable_ci_only_secret_for_tests_0123456789 MARKETING_TOKEN_KEY=disposable_ci_only_key_for_marketing_0123456789
  npm ci
  npm run migrate
  npx tsc --noEmit
  npm test
  psql "$DATABASE_URL" -c "CREATE DATABASE grace_fixture"
  export DATABASE_URL=postgresql://postgres:test_only@localhost:5432/grace_fixture
  export DIRECT_URL=$DATABASE_URL
  npm run migrate
  npm run harare:fixture
  npm run harare:check
'
