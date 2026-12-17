-- Apply after supabase_migration_release.sql, including on existing installations.
begin;
revoke all privileges on table public.study_sessions, public.words,
  public.mistakes, public.variant_attempts from public, anon, authenticated;
grant select, insert on table public.study_sessions to authenticated;
grant select, insert, update on table public.mistakes, public.variant_attempts to authenticated;
grant select, insert, update, delete on table public.words to authenticated;
commit;
