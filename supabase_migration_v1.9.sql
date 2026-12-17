-- Study OS v3 Alpha 1.9：每日打卡 + 真实学习动作统计
-- 在已有 supabase_setup.sql / supabase_migration_v1.7.sql 的项目执行。
-- 事务内幂等执行；不改 Auth / Storage、既有列或既有学习数据，不回填历史事件。
-- 日期由应用以用户本地 YYYY-MM-DD 提交；不能用服务端 UTC current_date 限制未来日期。

begin;

do $$
begin
  if pg_catalog.to_regclass('public.words') is null
    or pg_catalog.to_regclass('public.mistakes') is null
    or pg_catalog.to_regclass('public.variant_attempts') is null then
    raise exception '请先运行 supabase_setup.sql 和 supabase_migration_v1.7.sql，再运行 1.9 迁移';
  end if;
end;
$$;

create table if not exists public.daily_checkins (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  checkin_date date not null,
  summary text not null default '',
  mood text not null default 'none'
    check (mood in ('none', 'great', 'okay', 'tired', 'slacking')),
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  constraint daily_checkins_user_date_key unique (user_id, checkin_date)
);

create table if not exists public.learning_activity (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  -- 来源 ID 用于审计；保留已实际发生的动作，不因学习条目后续删除而删统计。
  source_id uuid not null,
  kind text not null check (kind in ('word_review', 'mistake_review', 'variant_completed')),
  result text check (result is null or result in ('correct', 'assisted', 'wrong')),
  occurred_at timestamptz not null default pg_catalog.now()
);

create index if not exists learning_activity_user_occurred_idx
  on public.learning_activity (user_id, occurred_at);
-- 每行变式作答只算一次完成；重复评价/更正结果不制造新的学习量。
create unique index if not exists learning_activity_variant_source_uidx
  on public.learning_activity (user_id, source_id)
  where kind = 'variant_completed';

alter table public.daily_checkins enable row level security;
alter table public.learning_activity enable row level security;

drop policy if exists daily_checkins_owner_all on public.daily_checkins;
create policy daily_checkins_owner_all on public.daily_checkins
  for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists learning_activity_owner_select on public.learning_activity;
create policy learning_activity_owner_select on public.learning_activity
  for select to authenticated
  using (auth.uid() = user_id);

revoke all on table public.daily_checkins from public, anon, authenticated;
grant select, insert, update, delete on table public.daily_checkins to authenticated;
-- 客户端只能读取自己的事件，不能伪造、修改或删除事件。
revoke all on table public.learning_activity from public, anon, authenticated;
grant select on table public.learning_activity to authenticated;

create or replace function public.touch_daily_checkin_v19()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := pg_catalog.now();
  return new;
end;
$$;

drop trigger if exists daily_checkins_updated_at_v19 on public.daily_checkins;
create trigger daily_checkins_updated_at_v19
  before update on public.daily_checkins
  for each row execute function public.touch_daily_checkin_v19();

create or replace function public.record_learning_activity_v19()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  action_kind text;
  action_result text;
begin
  if tg_table_schema <> 'public' or tg_op <> 'UPDATE' then
    return new;
  end if;

  if tg_table_name = 'words' or tg_table_name = 'mistakes' then
    if new.reviews <= old.reviews then
      return new;
    end if;
    if tg_table_name = 'words' then
      action_kind := 'word_review';
      action_result := case new.last_grade
        when 'know' then 'correct'
        when 'fuzzy' then 'assisted'
        when 'no' then 'wrong'
        else null
      end;
    else
      action_kind := 'mistake_review';
      action_result := case new.last_grade
        when 'good' then 'correct'
        when 'hard' then 'assisted'
        when 'again' then 'wrong'
        when 'bad' then 'wrong'
        else null
      end;
    end if;
    insert into public.learning_activity (user_id, source_id, kind, result)
      values (new.user_id, new.id, action_kind, action_result);
  elsif tg_table_name = 'variant_attempts' then
    if old.result is null and new.result is not null then
      insert into public.learning_activity (user_id, source_id, kind, result)
        values (new.user_id, new.id, 'variant_completed', new.result)
        on conflict (user_id, source_id) where kind = 'variant_completed' do nothing;
    elsif old.result is not null and new.result is null then
      delete from public.learning_activity
        where user_id = new.user_id and source_id = new.id and kind = 'variant_completed';
    elsif old.result is distinct from new.result then
      -- 仅更正已有事件的结果，保留首次完成时间；不伪造旧版已有评价的历史。
      update public.learning_activity set result = new.result
        where user_id = new.user_id and source_id = new.id and kind = 'variant_completed';
    end if;
  end if;
  return new;
end;
$$;

-- SECURITY DEFINER 仅供数据库触发器使用，禁止客户端直接执行。
revoke all on function public.record_learning_activity_v19() from public, anon, authenticated;
revoke all on function public.touch_daily_checkin_v19() from public, anon, authenticated;

drop trigger if exists words_learning_activity_v19 on public.words;
create trigger words_learning_activity_v19
  after update of reviews on public.words
  for each row execute function public.record_learning_activity_v19();

drop trigger if exists mistakes_learning_activity_v19 on public.mistakes;
create trigger mistakes_learning_activity_v19
  after update of reviews on public.mistakes
  for each row execute function public.record_learning_activity_v19();

drop trigger if exists variants_learning_activity_v19 on public.variant_attempts;
create trigger variants_learning_activity_v19
  after update of result on public.variant_attempts
  for each row execute function public.record_learning_activity_v19();

commit;
