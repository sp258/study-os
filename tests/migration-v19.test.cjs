'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {spawnSync} = require('node:child_process');
const sql = fs.readFileSync(path.join(__dirname, '../supabase_migration_v1.9.sql'), 'utf8');
const executable = sql.replace(/--[^\n]*/g, '');

test('1.9 migration is an atomic additive migration, with explicit prerequisites', () => {
  assert.match(executable, /^\s*begin;/i);
  assert.match(executable, /commit;\s*$/i);
  for (const table of ['words', 'mistakes', 'variant_attempts']) {
    assert.ok(executable.includes(`pg_catalog.to_regclass('public.${table}')`));
  }
  assert.doesNotMatch(executable, /(?:drop\s+table|truncate|alter\s+table\s+public\.(?:words|mistakes|variant_attempts)\s+(?:add|drop|alter)\s+column)/i);
  assert.doesNotMatch(executable, /(?:insert\s+into|update|delete\s+from)\s+(?:auth|storage)\./i);
});

test('checkins enforce one owner/date row and a fixed lightweight mood vocabulary', () => {
  assert.match(executable, /constraint\s+daily_checkins_user_date_key\s+unique\s*\(user_id,\s*checkin_date\)/i);
  assert.match(executable, /checkin_date\s+date\s+not\s+null/i);
  assert.match(executable, /mood\s+text\s+not\s+null\s+default\s+'none'\s+check\s*\(mood\s+in\s*\('none',\s*'great',\s*'okay',\s*'tired',\s*'slacking'\)\)/i);
  assert.doesNotMatch(executable, /check\s*\([^;]*checkin_date[^;]*(?:current_date|now\s*\()/i);
});

test('both new tables cascade user deletion and enable row level security', () => {
  assert.equal((executable.match(/references\s+auth\.users\(id\)\s+on\s+delete\s+cascade/gi) || []).length, 2);
  for (const table of ['daily_checkins', 'learning_activity']) {
    assert.match(executable, new RegExp(`alter table public\\.${table} enable row level security`, 'i'));
  }
  assert.match(executable, /daily_checkins_owner_all[\s\S]*?for\s+all\s+to\s+authenticated\s+using\s*\(auth\.uid\(\)\s*=\s*user_id\)\s+with\s+check\s*\(auth\.uid\(\)\s*=\s*user_id\)/i);
  assert.match(executable, /learning_activity_owner_select[\s\S]*?for\s+select\s+to\s+authenticated\s+using\s*\(auth\.uid\(\)\s*=\s*user_id\)/i);
});

test('authenticated clients can edit own checkins but can only read activity', () => {
  assert.match(executable, /revoke all on table public\.learning_activity from public,\s*anon,\s*authenticated/i);
  assert.match(executable, /grant select on table public\.learning_activity to authenticated/i);
  assert.doesNotMatch(executable, /grant\s+(?:[^;]*\b(?:insert|update|delete|all)\b[^;]*)\s+on\s+(?:table\s+)?public\.learning_activity/i);
  assert.match(executable, /grant select,\s*insert,\s*update,\s*delete on table public\.daily_checkins to authenticated/i);
});

test('activity uses an owner/time lookup and deduplicates only variant attempts', () => {
  assert.match(executable, /learning_activity_user_occurred_idx[\s\S]*?on public\.learning_activity\s*\(user_id,\s*occurred_at\)/i);
  assert.match(executable, /create unique index if not exists learning_activity_variant_source_uidx[\s\S]*?\(user_id,\s*source_id\)\s*where kind = 'variant_completed'/i);
  assert.doesNotMatch(executable, /source_id\s+uuid\s+[^,;]*references/i);
});

test('activity writer is private SECURITY DEFINER with a fixed empty search path', () => {
  assert.match(executable, /function public\.record_learning_activity_v19\(\)[\s\S]*?security definer\s+set search_path = ''/i);
  assert.match(executable, /revoke all on function public\.record_learning_activity_v19\(\) from public,\s*anon,\s*authenticated/i);
  assert.match(executable, /revoke all on function public\.touch_daily_checkin_v19\(\) from public,\s*anon,\s*authenticated/i);
  assert.match(executable, /tg_table_schema <> 'public' or tg_op <> 'UPDATE'/i);
});

test('event creation follows successful database review updates and handles existing grade names', () => {
  assert.match(executable, /if new\.reviews <= old\.reviews then\s+return new;/i);
  for (const [grade, result] of [['know', 'correct'], ['fuzzy', 'assisted'], ['no', 'wrong'], ['good', 'correct'], ['hard', 'assisted'], ['again', 'wrong'], ['bad', 'wrong']]) {
    assert.ok(executable.includes(`when '${grade}' then '${result}'`));
  }
  for (const table of ['words', 'mistakes']) {
    assert.match(executable, new RegExp(`after update of reviews on public\\.${table}\\s+for each row execute function public\\.record_learning_activity_v19`, 'i'));
  }
  assert.doesNotMatch(executable, /after\s+insert\s+on\s+public\.(?:words|mistakes|variant_attempts)/i);
});

test('variant reevaluation changes one result without inventing completion time or old history', () => {
  const variant = executable.slice(executable.indexOf("elsif tg_table_name = 'variant_attempts'"), executable.indexOf('  return new;', executable.indexOf("elsif tg_table_name = 'variant_attempts'")));
  assert.match(variant, /old\.result is null and new\.result is not null[\s\S]*?insert into public\.learning_activity/i);
  assert.match(variant, /on conflict \(user_id, source_id\) where kind = 'variant_completed' do nothing/i);
  assert.match(variant, /old\.result is not null and new\.result is null[\s\S]*?delete from public\.learning_activity/i);
  assert.match(variant, /old\.result is distinct from new\.result[\s\S]*?update public\.learning_activity set result = new\.result/i);
  assert.doesNotMatch(variant, /set\s+(?:[^;]*,\s*)?occurred_at\s*=/i);
});

test('server updates checkin timestamps and owned triggers/policies are replaced idempotently', () => {
  assert.match(executable, /new\.updated_at := pg_catalog\.now\(\)/i);
  assert.match(executable, /before update on public\.daily_checkins/i);
  for (const name of ['daily_checkins_updated_at_v19', 'words_learning_activity_v19', 'mistakes_learning_activity_v19', 'variants_learning_activity_v19']) {
    assert.ok(executable.includes(`drop trigger if exists ${name}`));
    assert.ok(executable.includes(`create trigger ${name}`));
  }
  assert.equal((executable.match(/create or replace function/gi) || []).length, 2);
});

// Optional native PostgreSQL integration, never a real Supabase URL.
// Set PG_TEST_BIN_DIR to a directory containing initdb/pg_ctl/psql. A temporary
// local Unix-socket-only server and synthetic auth fixtures are removed afterward.
const pgBinDir = process.env.PG_TEST_BIN_DIR;
test('native PostgreSQL: repeat migration, owner RLS, grants, atomic triggers and timestamps', {
  skip: !pgBinDir && 'Native PostgreSQL binaries unavailable; static checks do not verify database execution/RLS'
}, () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'study-v19-pg-'));
  const database = path.join(directory, 'database');
  const socket = path.join(directory, 'socket');
  fs.mkdirSync(socket);
  const tcp = process.env.PG_TEST_LOOPBACK === '1';
  const host = tcp ? '127.0.0.1' : socket;
  const listen = tcp ? "-h 127.0.0.1 -k ''" : `-h '' -k ${socket}`;
  let started = false;
  function run(name, args, input) {
    const r = spawnSync(path.join(pgBinDir, name), args, {encoding: 'utf8', input, timeout: 30000});
    assert.equal(r.error, undefined, `${name}: ${r.error?.message || ''}`);
    assert.equal(r.status, 0, `${name}: ${r.stderr || r.stdout}`);
    return r.stdout;
  }
  function query(input) {
    return run('psql', ['-X', '-v', 'ON_ERROR_STOP=1', '-h', host, '-p', '55439', '-U', 'postgres', '-d', 'postgres', '-At'], input);
  }
  function mustFail(input, pattern) {
    const r = spawnSync(path.join(pgBinDir, 'psql'), ['-X', '-v', 'ON_ERROR_STOP=1', '-h', host, '-p', '55439', '-U', 'postgres', '-d', 'postgres', '-At'], {encoding: 'utf8', input, timeout: 30000});
    assert.notEqual(r.status, 0, 'Expected database to reject this statement');
    assert.match(r.stderr, pattern);
  }
  const userA = '11111111-1111-4111-8111-111111111111';
  const userB = '22222222-2222-4222-8222-222222222222';
  const word = '33333333-3333-4333-8333-333333333333';
  const mistake = '44444444-4444-4444-8444-444444444444';
  const variant = '55555555-5555-4555-8555-555555555555';
  const oldVariant = '66666666-6666-4666-8666-666666666666';
  const asOwner = (id, statement) => `set role authenticated; set request.jwt.claim.sub = '${id}';\n${statement}`;
  try {
    run('initdb', ['-D', database, '--auth=trust', '--no-sync', '-U', 'postgres']);
    run('pg_ctl', ['-D', database, '-l', path.join(directory, 'postgres.log'), '-o', `-F ${listen} -p 55439`, '-w', 'start']);
    started = true;
    mustFail(sql, /请先运行/);
    assert.equal(query("select pg_catalog.to_regclass('public.daily_checkins') is null;").trim(), 't', 'Missing prerequisites leave no partial migration');
    query(`create role anon; create role authenticated;
      create schema auth; create table auth.users(id uuid primary key);
      create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      grant usage on schema auth, public to authenticated, anon;
      grant execute on function auth.uid() to authenticated;
      insert into auth.users values ('${userA}'), ('${userB}');
      create table public.words(id uuid primary key, user_id uuid not null references auth.users on delete cascade, reviews integer not null default 0, last_grade text);
      create table public.mistakes(id uuid primary key, user_id uuid not null references auth.users on delete cascade, reviews integer not null default 0, last_grade text);
      create table public.variant_attempts(id uuid primary key, user_id uuid not null references auth.users on delete cascade, result text check (result is null or result in ('correct','assisted','wrong')));
      alter table public.words enable row level security;
      alter table public.mistakes enable row level security;
      alter table public.variant_attempts enable row level security;
      create policy words_owner_all on public.words for all to authenticated using (auth.uid()=user_id) with check (auth.uid()=user_id);
      create policy mistakes_owner_all on public.mistakes for all to authenticated using (auth.uid()=user_id) with check (auth.uid()=user_id);
      create policy variant_attempts_owner_all on public.variant_attempts for all to authenticated using (auth.uid()=user_id) with check (auth.uid()=user_id);
      grant select,insert,update,delete on public.words,public.mistakes,public.variant_attempts to authenticated;
      insert into public.words values ('${word}','${userA}',0,null);
      insert into public.mistakes values ('${mistake}','${userA}',0,null);
      insert into public.variant_attempts values ('${variant}','${userA}',null), ('${oldVariant}','${userA}','wrong');`);
    query(sql);
    query(sql);
    assert.equal(query('select count(*) from public.learning_activity;').trim(), '0', 'No fabricated history on migration/repeat');
    query(asOwner(userA, `insert into public.daily_checkins(user_id,checkin_date,summary,mood) values ('${userA}','2026-10-11','学习 α','great');`));
    mustFail(asOwner(userA, `insert into public.daily_checkins(user_id,checkin_date) values ('${userA}','2026-10-11');`), /duplicate key/);
    query(asOwner(userA, `insert into public.daily_checkins(user_id,checkin_date,summary) values ('${userA}','2026-10-11','新总结') on conflict(user_id,checkin_date) do update set summary=excluded.summary;`));
    assert.equal(query(asOwner(userA, 'select count(*) from public.daily_checkins;')).trim().split('\n').at(-1), '1');
    assert.equal(query(asOwner(userB, 'select count(*) from public.daily_checkins;')).trim().split('\n').at(-1), '0');
    query(asOwner(userB, `insert into public.daily_checkins(user_id,checkin_date) values ('${userB}','2026-10-11');`));
    assert.equal(query('select count(*) from public.daily_checkins;').trim(), '2', 'Two users may independently check in on the same date');
    assert.equal(query(asOwner(userB, 'select count(*) from public.daily_checkins;')).trim().split('\n').at(-1), '1');
    mustFail(asOwner(userB, `insert into public.daily_checkins(user_id,checkin_date) values ('${userA}','2026-10-12');`), /row-level security/);
    mustFail(asOwner(userA, `update public.daily_checkins set user_id='${userB}';`), /row-level security/);
    const before = query(`select updated_at::text from public.daily_checkins where user_id='${userA}';`).trim();
    query(asOwner(userA, "update public.daily_checkins set summary='历史总结修改',updated_at='2000-01-01';"));
    const after = query(`select updated_at::text from public.daily_checkins where user_id='${userA}';`).trim();
    assert.notEqual(after, before);
    assert.ok(after.startsWith('20') && !after.startsWith('2000'), 'Timestamp overwritten by server trigger');
    for (const [table, id, grades] of [['words',word,['know','fuzzy','no']],['mistakes',mistake,['good','hard','again']]]) {
      for (const grade of grades) query(asOwner(userA, `update public.${table} set reviews=reviews+1,last_grade='${grade}' where id='${id}';`));
    }
    assert.equal(query('select count(*) from public.learning_activity;').trim(), '6');
    query(asOwner(userA, `update public.words set reviews=reviews,last_grade='know' where id='${word}';`));
    query(asOwner(userB, `update public.words set reviews=reviews+1,last_grade='know' where id='${word}';`));
    assert.equal(query('select count(*) from public.learning_activity;').trim(), '6');
    mustFail(asOwner(userA, `update public.words set reviews=reviews+1,user_id='${userB}' where id='${word}';`), /row-level security/);
    assert.equal(query('select count(*) from public.learning_activity;').trim(), '6', 'Failed action adds no event');
    query(asOwner(userA, `update public.variant_attempts set result='correct' where id='${variant}';`));
    const eventTime = query(`select occurred_at::text from public.learning_activity where source_id='${variant}';`).trim();
    query(asOwner(userA, `update public.variant_attempts set result='correct' where id='${variant}';`));
    query(asOwner(userA, `update public.variant_attempts set result='assisted' where id='${variant}';`));
    assert.equal(query('select count(*) from public.learning_activity;').trim(), '7');
    assert.equal(query(`select result from public.learning_activity where source_id='${variant}';`).trim(), 'assisted');
    assert.equal(query(`select occurred_at::text from public.learning_activity where source_id='${variant}';`).trim(), eventTime);
    query(asOwner(userA, `update public.variant_attempts set result='correct' where id='${oldVariant}';`));
    assert.equal(query('select count(*) from public.learning_activity;').trim(), '7', 'Old already-rated variant does not fabricate history');
    assert.equal(query(asOwner(userB, 'select count(*) from public.learning_activity;')).trim().split('\n').at(-1), '0');
    for (const statement of [
      `insert into public.learning_activity(user_id,source_id,kind) values ('${userA}','${word}','word_review');`,
      "update public.learning_activity set result='wrong';",
      'delete from public.learning_activity;',
      'select public.record_learning_activity_v19();'
    ]) mustFail(asOwner(userA, statement), /permission denied/);
    mustFail("set role anon; select count(*) from public.daily_checkins;", /permission denied/);
    query(asOwner(userA, `update public.variant_attempts set result=null where id='${variant}';`));
    assert.equal(query('select count(*) from public.learning_activity;').trim(), '6');
    query(`delete from auth.users where id='${userA}';`);
    assert.equal(query('select count(*) from public.daily_checkins;').trim(), '1');
    assert.equal(query(`select count(*) from public.daily_checkins where user_id='${userA}';`).trim(), '0');
    assert.equal(query('select count(*) from public.learning_activity;').trim(), '0');
  } finally {
    if (started) spawnSync(path.join(pgBinDir, 'pg_ctl'), ['-D', database, '-m', 'immediate', '-w', 'stop'], {encoding:'utf8', timeout:30000});
    fs.rmSync(directory, {recursive:true, force:true});
  }
});
