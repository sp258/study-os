-- Referenced mistakes must belong to the same account as the referencing row.
begin;
grant select, insert, update, delete on public.study_sessions, public.words, public.mistakes to authenticated;
create unique index if not exists mistakes_owner_id_unique on public.mistakes(user_id,id);
alter table public.mistakes drop constraint if exists mistakes_source_same_owner;
alter table public.mistakes add constraint mistakes_source_same_owner foreign key(user_id,source_mistake_id)
  references public.mistakes(user_id,id) on delete set null (source_mistake_id);
alter table public.variant_attempts drop constraint if exists variant_source_same_owner;
alter table public.variant_attempts add constraint variant_source_same_owner foreign key(user_id,source_mistake_id)
  references public.mistakes(user_id,id) on delete cascade;
alter table public.variant_attempts drop constraint if exists variant_promoted_same_owner;
alter table public.variant_attempts add constraint variant_promoted_same_owner foreign key(user_id,promoted_mistake_id)
  references public.mistakes(user_id,id) on delete set null (promoted_mistake_id);
commit;
