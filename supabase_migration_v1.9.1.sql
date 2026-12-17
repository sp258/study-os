-- Study OS v3 Alpha 1.9.1：单词轻量测试、手动掌握度/复习队列、学校时间。
-- 在已有 supabase_setup.sql 项目执行；建议先完成 1.7、1.9 迁移。
-- 仅新增对象，事务内可重复执行；不改既有 SQL、词义、学习事件或历史状态。
-- 自动掌握度由客户端重放最近测试证据，不保存另一份可能漂移的自动状态。
-- 删除单词会级联删除它的测试、手动状态与队列；其他词的混淆引用置空。

begin;

do $$
begin
  if pg_catalog.to_regclass('public.words') is null then
    raise exception '请先运行 supabase_setup.sql，再运行 1.9.1 迁移';
  end if;
end;
$$;

create table if not exists public.word_test_attempts (
  -- 客户端为每次已提交作答生成 UUID；重试相同 UUID 不产生第二条证据。
  id uuid primary key default pg_catalog.gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  word_id uuid not null references public.words(id) on delete cascade,
  test_type text not null check (test_type in ('en_to_zh', 'zh_to_en', 'choice')),
  correct boolean not null,
  used_hint boolean not null default false,
  response_ms integer not null check (response_ms between 0 and 3600000),
  hesitated boolean not null default false,
  confused_word_id uuid references public.words(id) on delete set null,
  created_at timestamptz not null default pg_catalog.now(),
  constraint word_test_attempts_confusion_check check (
    confused_word_id is null or
    (test_type = 'choice' and not correct and confused_word_id <> word_id)
  )
);

create table if not exists public.word_learning_states (
  user_id uuid not null references auth.users(id) on delete cascade,
  word_id uuid not null references public.words(id) on delete cascade,
  manual_state text not null check (manual_state in ('unknown', 'fuzzy', 'known', 'mastered')),
  updated_at timestamptz not null default pg_catalog.now(),
  primary key (user_id, word_id)
);

create table if not exists public.word_review_queue (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  word_id uuid not null references public.words(id) on delete cascade,
  -- 用户本地日期；不以数据库 UTC current_date 限制历史/未来复习计划。
  review_date date not null,
  created_at timestamptz not null default pg_catalog.now(),
  constraint word_review_queue_owner_word_date_key unique (user_id, word_id, review_date)
);

create table if not exists public.school_schedule (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  weekday integer not null check (weekday between 1 and 7),
  start_time time not null,
  end_time time not null,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  constraint school_schedule_interval_check check (start_time < end_time),
  constraint school_schedule_minute_check check (
    extract(second from start_time) = 0 and extract(second from end_time) = 0
    and start_time < time '24:00' and end_time < time '24:00'
  ),
  constraint school_schedule_owner_interval_key unique (user_id, weekday, start_time, end_time)
);

-- 每词最近证据、按本地日边界查询测试以及外键级联删除的查询索引。
create index if not exists word_test_attempts_owner_word_time_idx
  on public.word_test_attempts (user_id, word_id, created_at desc, id desc);
create index if not exists word_test_attempts_owner_time_idx
  on public.word_test_attempts (user_id, created_at);
create index if not exists word_test_attempts_word_idx on public.word_test_attempts (word_id);
create index if not exists word_test_attempts_confused_word_idx
  on public.word_test_attempts (confused_word_id) where confused_word_id is not null;
create index if not exists word_learning_states_word_idx on public.word_learning_states (word_id);
create index if not exists word_review_queue_owner_date_idx
  on public.word_review_queue (user_id, review_date, created_at);
create index if not exists word_review_queue_word_idx on public.word_review_queue (word_id);
create index if not exists school_schedule_owner_day_time_idx
  on public.school_schedule (user_id, weekday, start_time);

alter table public.word_test_attempts enable row level security;
alter table public.word_learning_states enable row level security;
alter table public.word_review_queue enable row level security;
alter table public.school_schedule enable row level security;

drop policy if exists word_test_attempts_owner_select_v191 on public.word_test_attempts;
create policy word_test_attempts_owner_select_v191 on public.word_test_attempts
  for select to authenticated
  using (auth.uid() = user_id and exists (
    select 1 from public.words w where w.id = word_id and w.user_id = auth.uid()
  ));
drop policy if exists word_test_attempts_owner_insert_v191 on public.word_test_attempts;
create policy word_test_attempts_owner_insert_v191 on public.word_test_attempts
  for insert to authenticated
  with check (auth.uid() = user_id and exists (
    select 1 from public.words w where w.id = word_id and w.user_id = auth.uid()
  ) and (confused_word_id is null or exists (
    select 1 from public.words w where w.id = confused_word_id and w.user_id = auth.uid()
  )));

drop policy if exists word_learning_states_owner_select_v191 on public.word_learning_states;
create policy word_learning_states_owner_select_v191 on public.word_learning_states
  for select to authenticated
  using (auth.uid() = user_id and exists (
    select 1 from public.words w where w.id = word_id and w.user_id = auth.uid()
  ));

drop policy if exists word_review_queue_owner_select_v191 on public.word_review_queue;
create policy word_review_queue_owner_select_v191 on public.word_review_queue
  for select to authenticated
  using (auth.uid() = user_id and exists (
    select 1 from public.words w where w.id = word_id and w.user_id = auth.uid()
  ));
drop policy if exists word_review_queue_owner_insert_v191 on public.word_review_queue;
create policy word_review_queue_owner_insert_v191 on public.word_review_queue
  for insert to authenticated
  with check (auth.uid() = user_id and exists (
    select 1 from public.words w where w.id = word_id and w.user_id = auth.uid()
  ));
drop policy if exists word_review_queue_owner_delete_v191 on public.word_review_queue;
create policy word_review_queue_owner_delete_v191 on public.word_review_queue
  for delete to authenticated
  using (auth.uid() = user_id and exists (
    select 1 from public.words w where w.id = word_id and w.user_id = auth.uid()
  ));

drop policy if exists school_schedule_owner_select_v191 on public.school_schedule;
create policy school_schedule_owner_select_v191 on public.school_schedule
  for select to authenticated using (auth.uid() = user_id);

revoke all on table public.word_test_attempts, public.word_learning_states,
  public.word_review_queue, public.school_schedule from public, anon, authenticated;
grant select, insert on table public.word_test_attempts to authenticated;
grant select on table public.word_learning_states, public.school_schedule to authenticated;
grant select, insert, delete on table public.word_review_queue to authenticated;

-- 客户端不能回填/伪造作答或排队时间，也不能引用猜中的其他用户词 UUID。
create or replace function public.pin_word_test_attempt_v191()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or new.user_id is distinct from auth.uid()
    or not exists (select 1 from public.words w where w.id = new.word_id and w.user_id = auth.uid()) then
    raise exception using errcode = '42501', message = 'word_not_owned';
  end if;
  if new.confused_word_id is not null and not exists (
    select 1 from public.words w where w.id = new.confused_word_id and w.user_id = auth.uid()
  ) then
    raise exception using errcode = '42501', message = 'confused_word_not_owned';
  end if;
  new.created_at := pg_catalog.clock_timestamp();
  return new;
end;
$$;

create or replace function public.pin_word_review_queue_v191()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or new.user_id is distinct from auth.uid()
    or not exists (select 1 from public.words w where w.id = new.word_id and w.user_id = auth.uid()) then
    raise exception using errcode = '42501', message = 'word_not_owned';
  end if;
  new.created_at := pg_catalog.clock_timestamp();
  return new;
end;
$$;

drop trigger if exists word_test_attempts_pin_v191 on public.word_test_attempts;
create trigger word_test_attempts_pin_v191 before insert on public.word_test_attempts
  for each row execute function public.pin_word_test_attempt_v191();
drop trigger if exists word_review_queue_pin_v191 on public.word_review_queue;
create trigger word_review_queue_pin_v191 before insert on public.word_review_queue
  for each row execute function public.pin_word_review_queue_v191();

-- 手动覆盖只接受之前读到的服务端时间；空 expected 仅允许首次设置。
-- 冲突返回当前状态，供客户端保留本地输入、刷新后明确解决。
create or replace function public.set_word_state_v191(
  p_word_id uuid, p_state text, p_expected_updated_at timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  current_state public.word_learning_states%rowtype;
  state_exists boolean;
begin
  if actor is null then
    raise exception using errcode = '42501', message = 'authentication_required';
  end if;
  if p_state is null or p_state not in ('unknown', 'fuzzy', 'known', 'mastered') then
    raise exception using errcode = '22023', message = 'invalid_manual_state';
  end if;
  -- 同一词的首次设置与修改串行；同时避免与词删除竞态。
  perform w.id from public.words w where w.id = p_word_id and w.user_id = actor for update;
  if not found then
    raise exception using errcode = '42501', message = 'word_not_owned';
  end if;
  select s.* into current_state from public.word_learning_states s
    where s.user_id = actor and s.word_id = p_word_id for update;
  state_exists := found;
  if (state_exists and current_state.updated_at is distinct from p_expected_updated_at)
    or (not state_exists and p_expected_updated_at is not null) then
    return pg_catalog.jsonb_build_object('ok', false, 'conflict', true,
      'state', case when state_exists then pg_catalog.to_jsonb(current_state) else null end);
  end if;
  insert into public.word_learning_states (user_id, word_id, manual_state, updated_at)
    values (actor, p_word_id, p_state,
      greatest(pg_catalog.clock_timestamp(), coalesce(current_state.updated_at + interval '1 microsecond', '-infinity'::timestamptz)))
    on conflict (user_id, word_id) do update
      set manual_state = excluded.manual_state, updated_at = excluded.updated_at
    returning * into current_state;
  return pg_catalog.jsonb_build_object('ok', true, 'state', pg_catalog.to_jsonb(current_state));
end;
$$;

-- 全历史每词最近证据，避免稳定旧掌握度被 30 天窗口误清空。
-- 分页按当前拥有的词 UUID；历史日统计可传本地日结束转换后的 p_before。
create or replace function public.recent_word_attempts_v191(
  p_limit integer default 20, p_word_offset integer default 0,
  p_word_limit integer default 500, p_before timestamptz default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  page_result jsonb;
begin
  if auth.uid() is null then
    raise exception using errcode = '42501', message = 'authentication_required';
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 100
    or p_word_offset is null or p_word_offset < 0 or p_word_offset > 1000000
    or p_word_limit is null or p_word_limit < 1 or p_word_limit > 500 then
    raise exception using errcode = '22023', message = 'invalid_attempt_page';
  end if;
  with owned_words as materialized (
      select w.id from public.words w where w.user_id = auth.uid()
      order by w.id limit (p_word_limit + 1) offset p_word_offset
    ), page_words as (
      select w.id from owned_words w order by w.id limit p_word_limit
    ), ranked as (
      select a.id, pg_catalog.row_number() over (
        partition by a.word_id order by a.created_at desc, a.id desc
      ) as evidence_rank
      from public.word_test_attempts a join page_words w on w.id = a.word_id
      where a.user_id = auth.uid() and (p_before is null or a.created_at < p_before)
    ), evidence as (
      select a.* from public.word_test_attempts a join ranked r on r.id = a.id
        where r.evidence_rank <= p_limit
    )
    select pg_catalog.jsonb_build_object(
      'rows', coalesce((select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(e)
        order by e.word_id, e.created_at desc, e.id desc) from evidence e), '[]'::jsonb),
      'has_more', (select pg_catalog.count(*) > p_word_limit from owned_words),
      'next_word_offset', case when (select pg_catalog.count(*) > p_word_limit from owned_words)
        then p_word_offset + p_word_limit else null end
    ) into page_result;
  return page_result;
end;
$$;

-- 私有纯函数：严格校验整周 JSON，排序归一化；相邻区间允许、重叠拒绝。
create or replace function public.canonical_school_slots_v191(p_slots jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  slot jsonb;
  canonical jsonb;
begin
  if p_slots is null or pg_catalog.jsonb_typeof(p_slots) is distinct from 'array' then
    raise exception using errcode = '22023', message = 'schedule_requires_complete_week_array';
  end if;
  if pg_catalog.jsonb_array_length(p_slots) > 98 then
    raise exception using errcode = '22023', message = 'too_many_school_intervals';
  end if;
  for slot in select value from pg_catalog.jsonb_array_elements(p_slots) loop
    if pg_catalog.jsonb_typeof(slot) is distinct from 'object'
      or slot - array['weekday', 'start_time', 'end_time']::text[] <> '{}'::jsonb
      or pg_catalog.jsonb_typeof(slot -> 'weekday') is distinct from 'number'
      or (slot ->> 'weekday') !~ '^[1-7]$'
      or pg_catalog.jsonb_typeof(slot -> 'start_time') is distinct from 'string'
      or pg_catalog.jsonb_typeof(slot -> 'end_time') is distinct from 'string'
      or (slot ->> 'start_time') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
      or (slot ->> 'end_time') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
      or (slot ->> 'start_time') >= (slot ->> 'end_time') then
      raise exception using errcode = '22023', message = 'invalid_school_interval';
    end if;
  end loop;
  if exists (
    select 1 from pg_catalog.jsonb_array_elements(p_slots) s
      group by s.value ->> 'weekday' having pg_catalog.count(*) > 14
  ) then
    raise exception using errcode = '22023', message = 'too_many_school_intervals_per_day';
  end if;
  if exists (
    select 1 from (
      select s.value ->> 'start_time' as starts,
        pg_catalog.lag(s.value ->> 'end_time') over (
          partition by s.value ->> 'weekday'
          order by s.value ->> 'start_time', s.value ->> 'end_time'
        ) as previous_end
      from pg_catalog.jsonb_array_elements(p_slots) s
    ) intervals where intervals.starts < intervals.previous_end
  ) then
    raise exception using errcode = '22023', message = 'overlapping_school_intervals';
  end if;
  select coalesce(pg_catalog.jsonb_agg(s.value order by
    (s.value ->> 'weekday')::integer, s.value ->> 'start_time', s.value ->> 'end_time'), '[]'::jsonb)
    into canonical from pg_catalog.jsonb_array_elements(p_slots) s;
  return canonical;
end;
$$;

-- 唯一学校时间写入口。锁定用户，比较完整基线后一次替换整周；失败不删旧数据。
create or replace function public.replace_school_schedule_v191(p_slots jsonb, p_expected jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  wanted jsonb;
  expected jsonb;
  current_slots jsonb;
begin
  if actor is null then
    raise exception using errcode = '42501', message = 'authentication_required';
  end if;
  wanted := public.canonical_school_slots_v191(p_slots);
  expected := public.canonical_school_slots_v191(p_expected);
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('school_schedule_v191:' || actor::text, 0)
  );
  perform s.id from public.school_schedule s where s.user_id = actor for update;
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'weekday', s.weekday, 'start_time', pg_catalog.left(s.start_time::text, 5),
    'end_time', pg_catalog.left(s.end_time::text, 5))
    order by s.weekday, s.start_time, s.end_time), '[]'::jsonb)
    into current_slots from public.school_schedule s where s.user_id = actor;
  if current_slots is distinct from expected then
    return pg_catalog.jsonb_build_object('ok', false, 'conflict', true, 'slots', current_slots);
  end if;
  delete from public.school_schedule where user_id = actor;
  insert into public.school_schedule (user_id, weekday, start_time, end_time, created_at, updated_at)
    select actor, (s.value ->> 'weekday')::integer, (s.value ->> 'start_time')::time,
      (s.value ->> 'end_time')::time, pg_catalog.clock_timestamp(), pg_catalog.clock_timestamp()
    from pg_catalog.jsonb_array_elements(wanted) s;
  return pg_catalog.jsonb_build_object('ok', true, 'slots', wanted);
end;
$$;

-- 触发器/归一化函数不能直接调用；公开 RPC 仅 authenticated 可执行。
revoke all on function public.pin_word_test_attempt_v191() from public, anon, authenticated;
revoke all on function public.pin_word_review_queue_v191() from public, anon, authenticated;
revoke all on function public.canonical_school_slots_v191(jsonb) from public, anon, authenticated;
revoke all on function public.set_word_state_v191(uuid, text, timestamptz) from public, anon, authenticated;
revoke all on function public.recent_word_attempts_v191(integer, integer, integer, timestamptz) from public, anon, authenticated;
revoke all on function public.replace_school_schedule_v191(jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.set_word_state_v191(uuid, text, timestamptz) to authenticated;
grant execute on function public.recent_word_attempts_v191(integer, integer, integer, timestamptz) to authenticated;
grant execute on function public.replace_school_schedule_v191(jsonb, jsonb) to authenticated;

commit;
