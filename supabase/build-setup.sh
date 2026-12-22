#!/usr/bin/env bash
# Joins every migration into supabase/setup.sql, for setting up an EMPTY project from the Supabase SQL Editor.
# It also records each migration as applied, so GitHub's "db push" carries on from there. Run after adding a migration.
set -euo pipefail
cd "$(dirname "$0")"
{
  echo "-- MFV: complete database setup for an EMPTY Supabase project. Made by build-setup.sh; do not edit."
  echo "-- Paste all of it into SQL Editor > New query, then press Run. It runs as one step: if anything fails, nothing is changed."
  echo "begin;"
  echo "do \$\$ begin if to_regclass('public.profiles') is not null then raise exception 'MFV is already set up in this project. Nothing was changed.'; end if; end \$\$;"
  for f in migrations/*.sql; do echo; echo "-- ===== $(basename "$f") ====="; tr -d '\r' < "$f"; done
  echo; echo "-- ===== Record what was applied ====="
  echo "create schema if not exists supabase_migrations;"
  echo "create table if not exists supabase_migrations.schema_migrations (version text not null primary key, statements text[], name text);"
  echo "insert into supabase_migrations.schema_migrations (version, name) values"
  for f in migrations/*.sql; do b=$(basename "$f" .sql); echo "  ('${b%%_*}', '${b#*_}')"; done | sed '$!s/$/,/'
  echo "on conflict (version) do nothing;"
  echo "commit;"
  echo "select 'MFV database ready: ' || count(*) || ' tables' as result from pg_tables where schemaname = 'public';"
} > setup.sql
