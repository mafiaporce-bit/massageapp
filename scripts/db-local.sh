#!/usr/bin/env bash
# Rebuild a throw-away local database from the migrations (+ seed with --seed).
# Usage: scripts/db-local.sh <psql connection args...> [--seed]
set -euo pipefail
cd "$(dirname "$0")/.."
SEED=0; ARGS=()
for a in "$@"; do if [ "$a" = "--seed" ]; then SEED=1; else ARGS+=("$a"); fi; done
P=(psql -v ON_ERROR_STOP=1 -q "${ARGS[@]}")
"${P[@]}" -c "drop schema if exists public cascade; drop schema if exists auth cascade; create schema public;"
"${P[@]}" -f tests/helpers/supabase_stub.sql
for f in supabase/migrations/*.sql; do echo "-> $f"; "${P[@]}" -c "set search_path = public, extensions" -f "$f"; done
if [ $SEED = 1 ]; then echo "-> seed"; "${P[@]}" -c "set search_path = public, extensions" -f supabase/seed.sql; fi
echo "done"
