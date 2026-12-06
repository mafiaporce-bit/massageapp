#!/usr/bin/env bash
# Full local smoke test: fresh database + demo data, local test backend, production
# build of the app, then tests/e2e/smoke.mjs in a real browser.
# Usage: DATABASE_URL=postgres://user@host:port/db scripts/smoke.sh <psql args for the same db>
set -euo pipefail
cd "$(dirname "$0")/.."
: "${DATABASE_URL:?set DATABASE_URL}"
./scripts/db-local.sh "$@" --seed >/dev/null
PW=$(grep -o "v_pw constant text := '[^']*'" supabase/seed.sql | sed "s/.*'\(.*\)'/\1/")
node scripts/local-backend.mjs & BACK=$!
trap 'kill $BACK $PREV 2>/dev/null || true' EXIT
VITE_SUPABASE_URL=http://127.0.0.1:54321 VITE_SUPABASE_ANON_KEY=local VITE_DEMO_MODE=true VITE_DEMO_PASSWORD="$PW" npx vite build --logLevel error
npx vite preview --port 4173 --strictPort --host 127.0.0.1 >/dev/null 2>&1 & PREV=$!
sleep 2
node "${SMOKE_SCRIPT:-tests/e2e/smoke.mjs}"
