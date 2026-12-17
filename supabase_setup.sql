-- Study OS v3 Alpha · Supabase 初始化脚本
-- 在 Supabase -> SQL Editor 新建 query，完整粘贴并 Run 一次。

create extension if not exists pgcrypto;

create table if not exists public.study_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  subject text not null,
  task text,
  minutes integer not null check (minutes > 0 and minutes <= 1440),
  started_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create table if not exists public.words (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  word text not null,
  meaning text,
  stage integer not null default 0,
  next_review date not null default current_date,
  reviews integer not null default 0,
  last_grade text,
  created_at timestamptz not null default now()
);
create unique index if not exists words_user_lower_word_uidx
on public.words (user_id, lower(word));

create table if not exists public.mistakes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  subject text not null,
  image_path text not null,
  tags text[] not null default '{}',
  reason text,
  note text,

  wrong_method text,
  correct_method text,
  error_note text,
  marker_x real check (marker_x is null or (marker_x >= 0 and marker_x <= 1)),
  marker_y real check (marker_y is null or (marker_y >= 0 and marker_y <= 1)),

  stage integer not null default 0,
  next_review date not null default current_date,
  reviews integer not null default 0,
  last_grade text,

  source_mistake_id uuid references public.mistakes(id) on delete set null,
  is_variant boolean not null default false,
  variant_level integer,

  created_at timestamptz not null default now()
);

alter table public.study_sessions enable row level security;
alter table public.words enable row level security;
alter table public.mistakes enable row level security;

drop policy if exists "sessions_owner_all" on public.study_sessions;
create policy "sessions_owner_all" on public.study_sessions
for all to authenticated
using (auth.uid() = user_id)
with check (auth.uid() = user_id);

drop policy if exists "words_owner_all" on public.words;
create policy "words_owner_all" on public.words
for all to authenticated
using (auth.uid() = user_id)
with check (auth.uid() = user_id);

drop policy if exists "mistakes_owner_all" on public.mistakes;
create policy "mistakes_owner_all" on public.mistakes
for all to authenticated
using (auth.uid() = user_id)
with check (auth.uid() = user_id);

insert into storage.buckets (id, name, public)
values ('mistake-images','mistake-images',false)
on conflict (id) do update set public=false;

drop policy if exists "mistake_images_owner_select" on storage.objects;
create policy "mistake_images_owner_select" on storage.objects
for select to authenticated
using (
  bucket_id = 'mistake-images'
  and (storage.foldername(name))[1] = auth.uid()::text
);

drop policy if exists "mistake_images_owner_insert" on storage.objects;
create policy "mistake_images_owner_insert" on storage.objects
for insert to authenticated
with check (
  bucket_id = 'mistake-images'
  and (storage.foldername(name))[1] = auth.uid()::text
);

drop policy if exists "mistake_images_owner_update" on storage.objects;
create policy "mistake_images_owner_update" on storage.objects
for update to authenticated
using (
  bucket_id = 'mistake-images'
  and (storage.foldername(name))[1] = auth.uid()::text
)
with check (
  bucket_id = 'mistake-images'
  and (storage.foldername(name))[1] = auth.uid()::text
);

drop policy if exists "mistake_images_owner_delete" on storage.objects;
create policy "mistake_images_owner_delete" on storage.objects
for delete to authenticated
using (
  bucket_id = 'mistake-images'
  and (storage.foldername(name))[1] = auth.uid()::text
);