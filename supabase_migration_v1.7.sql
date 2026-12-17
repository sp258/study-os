-- Study OS v3 Alpha 1.7 增量迁移
-- 只新增变式题训练表，不会删除或修改现有单词/错题/学习时长数据。

create table if not exists public.variant_attempts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  source_mistake_id uuid not null references public.mistakes(id) on delete cascade,
  level integer not null check (level between 1 and 3),
  question text not null,
  answer text,
  result text check (result is null or result in ('correct','assisted','wrong')),
  promoted_mistake_id uuid references public.mistakes(id) on delete set null,
  created_at timestamptz not null default now()
);

alter table public.variant_attempts enable row level security;

drop policy if exists "variant_attempts_owner_all" on public.variant_attempts;
create policy "variant_attempts_owner_all" on public.variant_attempts
for all to authenticated
using (auth.uid() = user_id)
with check (auth.uid() = user_id);

grant select, insert, update, delete
on table public.variant_attempts
to authenticated;

create index if not exists variant_attempts_user_source_idx
on public.variant_attempts(user_id, source_mistake_id);