#!/bin/sh
# Run as a non-root user with PostgreSQL binaries on PATH.
set -eu
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
trap 'pg_ctl -D "$tmp/db" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$tmp"' EXIT
mkdir "$tmp/socket"
initdb -D "$tmp/db" --auth=trust --no-sync -U postgres >"$tmp/setup.log"
export PGHOST="$tmp/socket" PGPORT=55443 PGUSER=postgres PGDATABASE=postgres
listen="-h '' -k '$PGHOST'"
if [ "${PG_TEST_LOOPBACK:-}" = 1 ]; then
  PGHOST=127.0.0.1
  listen="-h 127.0.0.1 -k ''"
fi
pg_ctl -D "$tmp/db" -l "$tmp/server.log" -o "$listen -p $PGPORT" -w start
psql -X -v ON_ERROR_STOP=1 <<'SQL'
create role anon;
create role authenticated;
-- Model deployments that pre-grant excessive rights to new public tables.
alter default privileges in schema public grant all on tables to public, anon, authenticated;
create schema auth;
create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
create schema storage;
create table storage.objects(id uuid default gen_random_uuid(),bucket_id text,name text);
alter table storage.objects enable row level security;
create table storage.buckets(id text primary key,name text,public boolean);
create function storage.foldername(text) returns text[] language sql as $$select (string_to_array($1,'/'))[1:array_length(string_to_array($1,'/'),1)-1]$$;
grant usage on schema auth,storage,public to authenticated;
grant select,insert,update,delete on storage.objects to authenticated;
SQL
for file in supabase_setup.sql supabase_migration_v1.7.sql supabase_migration_v1.9.sql supabase_migration_v1.9.1.sql supabase_migration_release.sql supabase_migration_table_privileges.sql supabase_migration_table_privileges.sql tests/base-table-privileges.sql tests/owner-isolation.sql; do
  psql -X -v ON_ERROR_STOP=1 -f "$file"
done
