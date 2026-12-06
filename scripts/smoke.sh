#!/usr/bin/env bash
# Browser smoke test of the real production build, in on-device mode (the database
# runs inside the browser, exactly as on Netlify with no Supabase connected).
# Every role, every screen, PC + phone sizes, plus real click-through workflows.
# Usage: scripts/smoke.sh        (needs Google Chrome installed)
set -euo pipefail
cd "$(dirname "$0")/.."
env -u VITE_SUPABASE_URL -u VITE_SUPABASE_ANON_KEY npx vite build --logLevel error
npx vite preview --port 4173 --strictPort --host 127.0.0.1 >/dev/null 2>&1 & PREV=$!
trap 'kill $PREV 2>/dev/null || true' EXIT
sleep 2
node "${SMOKE_SCRIPT:-tests/e2e/smoke.mjs}"
