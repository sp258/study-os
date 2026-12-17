'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {spawnSync} = require('node:child_process');
const sql = fs.readFileSync(path.join(__dirname, '../supabase_migration_v1.9.1.sql'), 'utf8');
const executable = sql.replace(/--[^\n]*/g, '');
const tables = ['word_test_attempts', 'word_learning_states', 'word_review_queue', 'school_schedule'];

function functionBody(name) {
  const start = executable.indexOf(`create or replace function public.${name}(`);
  assert.notEqual(start, -1, `Missing ${name}`);
  const end = executable.indexOf('$$;', start);
  assert.notEqual(end, -1, `Missing function terminator for ${name}`);
  return executable.slice(start, end + 3);
}

test('1.9.1 is an atomic additive migration without fabricated old evidence', () => {
  assert.match(executable, /^\s*begin;/i);
  assert.match(executable, /commit;\s*$/i);
  assert.match(executable, /pg_catalog\.to_regclass\('public\.words'\)/);
  for (const table of tables) assert.ok(executable.includes(`create table if not exists public.${table}`));
  assert.doesNotMatch(executable, /\b(?:drop\s+table|truncate)\b/i);
  assert.doesNotMatch(executable, /(?:alter\s+table|insert\s+into|update|delete\s+from)\s+(?:public\.(?:words|mistakes|variant_attempts|learning_activity|daily_checkins)|auth\.|storage\.)/i);
  assert.doesNotMatch(executable, /\b(?:word|meaning|automatic_state|auto_state|completed)\s+(?:text|boolean)/i);
});

test('new data has owner/user and word deletion semantics, fixed vocabularies and indexes', () => {
  assert.equal((executable.match(/references\s+auth\.users\(id\)\s+on\s+delete\s+cascade/gi) || []).length, 4);
  assert.equal((executable.match(/word_id\s+uuid\s+not\s+null\s+references\s+public\.words\(id\)\s+on\s+delete\s+cascade/gi) || []).length, 3);
  assert.match(executable, /confused_word_id uuid references public\.words\(id\) on delete set null/i);
  assert.match(executable, /test_type in \('en_to_zh', 'zh_to_en', 'choice'\)/);
  assert.match(executable, /manual_state in \('unknown', 'fuzzy', 'known', 'mastered'\)/);
  assert.match(executable, /response_ms integer not null check \(response_ms between 0 and 3600000\)/);
  assert.match(executable, /test_type = 'choice' and not correct and confused_word_id <> word_id/);
  assert.match(executable, /primary key \(user_id, word_id\)/);
  assert.match(executable, /unique \(user_id, word_id, review_date\)/);
  assert.match(executable, /review_date date not null/);
  assert.doesNotMatch(executable, /check\s*\([^;]*review_date[^;]*(?:current_date|now\s*\()/i);
  for (const index of ['word_test_attempts_owner_word_time_idx', 'word_test_attempts_owner_time_idx', 'word_test_attempts_word_idx', 'word_test_attempts_confused_word_idx', 'word_learning_states_word_idx', 'word_review_queue_owner_date_idx', 'word_review_queue_word_idx', 'school_schedule_owner_day_time_idx']) {
    assert.ok(executable.includes(`create index if not exists ${index}`));
  }
  assert.match(executable, /on public\.word_test_attempts \(user_id, word_id, created_at desc, id desc\)/);
});

test('RLS checks both the requesting owner and referenced word ownership', () => {
  for (const table of tables) assert.ok(executable.includes(`alter table public.${table} enable row level security`));
  for (const table of ['word_test_attempts', 'word_learning_states', 'word_review_queue']) {
    assert.match(executable, new RegExp(`create policy ${table}_owner_select_v191[\\s\\S]*?for select to authenticated[\\s\\S]*?auth\\.uid\\(\\) = user_id and exists[\\s\\S]*?w\\.id = word_id and w\\.user_id = auth\\.uid\\(\\)`, 'i'));
  }
  assert.match(executable, /word_test_attempts_owner_insert_v191[\s\S]*?with check[\s\S]*?w\.id = confused_word_id and w\.user_id = auth\.uid\(\)/);
  assert.match(executable, /school_schedule_owner_select_v191[\s\S]*?for select to authenticated using \(auth\.uid\(\) = user_id\)/);
  assert.doesNotMatch(executable, /create policy[^;]*\bto\s+(?:public|anon)\b/i);
});

test('attempts are immutable, queue is manual, and state/school updates require RPCs', () => {
  assert.match(executable, /revoke all on table public\.word_test_attempts, public\.word_learning_states,\s*public\.word_review_queue, public\.school_schedule from public, anon, authenticated/);
  assert.match(executable, /grant select, insert on table public\.word_test_attempts to authenticated/);
  assert.match(executable, /grant select on table public\.word_learning_states, public\.school_schedule to authenticated/);
  assert.match(executable, /grant select, insert, delete on table public\.word_review_queue to authenticated/);
  assert.doesNotMatch(executable, /grant[^;]*\b(?:update|all)\b[^;]*on\s+(?:table\s+)?public\.(?:word_test_attempts|word_learning_states|word_review_queue|school_schedule)/i);
  assert.doesNotMatch(executable, /grant[^;]*\bdelete\b[^;]*on\s+(?:table\s+)?public\.word_test_attempts/i);
  for (const name of ['pin_word_test_attempt_v191', 'pin_word_review_queue_v191']) {
    const body = functionBody(name);
    assert.match(body, /new\.created_at := pg_catalog\.clock_timestamp\(\)/);
    assert.match(body, /new\.user_id is distinct from auth\.uid\(\)/);
    assert.match(body, /w\.id = new\.word_id and w\.user_id = auth\.uid\(\)/);
    assert.ok(executable.includes(`revoke all on function public.${name}() from public, anon, authenticated`));
  }
  assert.match(functionBody('pin_word_test_attempt_v191'), /w\.id = new\.confused_word_id and w\.user_id = auth\.uid\(\)/);
  assert.match(executable, /before insert on public\.word_test_attempts/);
  assert.match(executable, /before insert on public\.word_review_queue/);
});

test('manual state CAS serializes first insert, checks captured version and returns conflicts', () => {
  const body = functionBody('set_word_state_v191');
  assert.match(body, /p_expected_updated_at timestamptz default null/);
  assert.match(body, /w\.id = p_word_id and w\.user_id = actor for update/);
  assert.match(body, /s\.user_id = actor and s\.word_id = p_word_id for update/);
  assert.match(body, /state_exists and current_state\.updated_at is distinct from p_expected_updated_at/);
  assert.match(body, /not state_exists and p_expected_updated_at is not null/);
  assert.match(body, /'ok', false, 'conflict', true/);
  assert.match(body, /'state', case when state_exists then pg_catalog\.to_jsonb\(current_state\) else null end/);
  assert.match(body, /current_state\.updated_at \+ interval '1 microsecond'/);
  assert.match(body, /'ok', true, 'state', pg_catalog\.to_jsonb\(current_state\)/);
});

test('recent evidence is per owner word, includes old history, and pages across untested words', () => {
  const body = functionBody('recent_word_attempts_v191');
  assert.match(body, /p_limit integer default 20/);
  assert.match(body, /p_word_offset integer default 0/);
  assert.match(body, /p_word_limit integer default 500, p_before timestamptz default null/);
  assert.match(body, /partition by a\.word_id order by a\.created_at desc, a\.id desc/);
  assert.match(body, /w\.user_id = auth\.uid\(\)/);
  assert.match(body, /a\.user_id = auth\.uid\(\)/);
  assert.match(body, /a\.created_at < p_before/);
  assert.match(body, /r\.evidence_rank <= p_limit/);
  assert.match(body, /limit \(p_word_limit \+ 1\) offset p_word_offset/);
  for (const key of ['rows', 'has_more', 'next_word_offset']) assert.ok(body.includes(`'${key}'`));
  assert.doesNotMatch(body, /(?:30\s+days|now\(|current_date)/i);
});

test('school replacement validates complete week before changing data and uses owner CAS lock', () => {
  const helper = functionBody('canonical_school_slots_v191');
  assert.match(helper, /jsonb_typeof\(p_slots\) is distinct from 'array'/);
  assert.match(helper, /jsonb_array_length\(p_slots\) > 98/);
  assert.match(helper, /having pg_catalog\.count\(\*\) > 14/);
  assert.match(helper, /\^\[1-7\]\$/);
  assert.match(helper, /slot ->> 'start_time'\) >= \(slot ->> 'end_time'/);
  assert.match(helper, /intervals\.starts < intervals\.previous_end/);
  const body = functionBody('replace_school_schedule_v191');
  assert.match(body, /actor uuid := auth\.uid\(\)/);
  assert.match(body, /pg_catalog\.pg_advisory_xact_lock/);
  assert.match(body, /'school_schedule_v191:' \|\| actor::text/);
  assert.match(body, /where s\.user_id = actor for update/);
  assert.match(body, /current_slots is distinct from expected/);
  assert.match(body, /'ok', false, 'conflict', true, 'slots', current_slots/);
  assert.match(body, /delete from public\.school_schedule where user_id = actor/);
  assert.ok(body.indexOf('canonical_school_slots_v191(p_slots)') < body.indexOf('delete from public.school_schedule'));
  assert.ok(body.indexOf('current_slots is distinct from expected') < body.indexOf('delete from public.school_schedule'));
  assert.match(body, /'ok', true, 'slots', wanted/);
});

test('SECURITY DEFINER functions have empty search paths and only authenticated RPC grants', () => {
  for (const name of ['pin_word_test_attempt_v191', 'pin_word_review_queue_v191', 'set_word_state_v191', 'recent_word_attempts_v191', 'replace_school_schedule_v191']) {
    assert.match(functionBody(name), /security definer\s+set search_path = ''/i);
  }
  assert.ok(executable.includes('revoke all on function public.canonical_school_slots_v191(jsonb) from public, anon, authenticated'));
  for (const signature of ['set_word_state_v191(uuid, text, timestamptz)', 'recent_word_attempts_v191(integer, integer, integer, timestamptz)', 'replace_school_schedule_v191(jsonb, jsonb)']) {
    assert.ok(executable.includes(`revoke all on function public.${signature} from public, anon, authenticated`));
    assert.ok(executable.includes(`grant execute on function public.${signature} to authenticated`));
  }
  assert.equal((executable.match(/grant execute/gi) || []).length, 3);
});

// Optional native test uses only a disposable local Unix-socket PostgreSQL.
// Never set a real Supabase URL. No binaries are installed or downloaded here.
const pgBinDir = process.env.PG_TEST_BIN_DIR_V191 || process.env.PG_TEST_BIN_DIR;
test('native PostgreSQL: repeat migration, actual RLS/grants, CAS, queue and atomic school replacement', {
  skip: !pgBinDir && 'Native PostgreSQL binaries unavailable; static checks do not verify SQL execution or actual RLS'
}, () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'study-v191-pg-'));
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
  const queryArgs = ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-h', host, '-p', '55441', '-U', 'postgres', '-d', 'postgres', '-At'];
  const query = input => run('psql', queryArgs, input).trim();
  function mustFail(input, pattern) {
    const r = spawnSync(path.join(pgBinDir, 'psql'), queryArgs, {encoding: 'utf8', input, timeout: 30000});
    assert.equal(r.error, undefined);
    assert.notEqual(r.status, 0, 'Database must reject the statement');
    assert.match(r.stderr, pattern);
  }
  const userA = '11111111-1111-4111-8111-111111111111';
  const userB = '22222222-2222-4222-8222-222222222222';
  const wordA = '33333333-3333-4333-8333-333333333333';
  const wordA2 = '44444444-4444-4444-8444-444444444444';
  const wordB = '55555555-5555-4555-8555-555555555555';
  const confusedA = '66666666-6666-4666-8666-666666666666';
  const untestedA = '00000000-0000-4000-8000-000000000000';
  const attempt = '77777777-7777-4777-8777-777777777777';
  const asOwner = (id, statement) => `set role authenticated; set request.jwt.claim.sub = '${id}';\n${statement}`;
  const ownerQuery = statement => query(asOwner(userA, statement));
  const ownerJSON = statement => JSON.parse(ownerQuery(statement));
  const literalJSON = value => `'${JSON.stringify(value).replace(/'/g, "''")}'::jsonb`;
  const replaceSchool = (slots, expected, owner = userA) => JSON.parse(query(asOwner(owner,
    `select public.replace_school_schedule_v191(${literalJSON(slots)},${literalJSON(expected)});`)));
  try {
    run('initdb', ['-D', database, '--auth=trust', '--no-sync', '-U', 'postgres']);
    run('pg_ctl', ['-D', database, '-l', path.join(directory, 'postgres.log'), '-o', `-F ${listen} -p 55441`, '-w', 'start']);
    started = true;
    mustFail(sql, /请先运行/);
    assert.equal(query("select pg_catalog.to_regclass('public.word_test_attempts') is null;"), 't');
    query(`create role anon; create role authenticated;
      create schema auth; create table auth.users(id uuid primary key);
      create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      grant usage on schema auth, public to authenticated, anon;
      grant execute on function auth.uid() to authenticated;
      insert into auth.users values ('${userA}'),('${userB}');
      create table public.words(id uuid primary key,user_id uuid not null references auth.users on delete cascade,word text not null,meaning text);
      alter table public.words enable row level security;
      create policy words_owner_all on public.words for all to authenticated using(auth.uid()=user_id) with check(auth.uid()=user_id);
      grant select,insert,update,delete on public.words to authenticated;
      insert into public.words values ('${wordA}','${userA}','alpha','原义 α'),('${wordA2}','${userA}','beta','原义 β'),('${confusedA}','${userA}','confused','混淆'),('${untestedA}','${userA}','untested','未测试'),('${wordB}','${userB}','private','其他用户');
      create table public.learning_activity(id integer primary key);
      insert into public.learning_activity values(191);`);
    query(sql);
    query(sql);
    assert.equal(query('select count(*) from public.word_test_attempts;'), '0');
    assert.equal(query('select id from public.learning_activity;'), '191');
    assert.equal(query(`select meaning from public.words where id='${wordA}';`), '原义 α');
    const insertAttempt = `insert into public.word_test_attempts(id,user_id,word_id,test_type,correct,used_hint,response_ms,hesitated,confused_word_id,created_at)
      values('${attempt}','${userA}','${wordA}','choice',false,true,4000,true,'${confusedA}','2000-01-01')`;
    ownerQuery(`${insertAttempt};`);
    assert.equal(ownerQuery(`select created_at>'2020-01-01' from public.word_test_attempts where id='${attempt}';`), 't', 'Server ignores spoofed event time');
    ownerQuery(`${insertAttempt} on conflict(id) do nothing;`);
    assert.equal(ownerQuery('select count(*) from public.word_test_attempts;'), '1', 'UUID retry does not add evidence');
    assert.equal(query(asOwner(userB, 'select count(*) from public.word_test_attempts;')), '0');
    mustFail(asOwner(userA, `insert into public.word_test_attempts(user_id,word_id,test_type,correct,response_ms) values('${userA}','${wordB}','en_to_zh',true,1000);`), /word_not_owned|row-level security/);
    mustFail(asOwner(userB, `insert into public.word_test_attempts(user_id,word_id,test_type,correct,response_ms) values('${userA}','${wordA}','en_to_zh',true,1000);`), /word_not_owned|row-level security/);
    mustFail(asOwner(userA, `insert into public.word_test_attempts(user_id,word_id,test_type,correct,response_ms,confused_word_id) values('${userA}','${wordA}','choice',false,1000,'${wordB}');`), /confused_word_not_owned|row-level security/);
    for (const [type, correct, milliseconds, confusion] of [['bad',true,1,'null'],['en_to_zh',true,-1,'null'],['choice',true,1,`'${confusedA}'`],['en_to_zh',false,1,`'${confusedA}'`],['choice',false,1,`'${wordA}'`]]) {
      mustFail(asOwner(userA, `insert into public.word_test_attempts(user_id,word_id,test_type,correct,response_ms,confused_word_id) values('${userA}','${wordA}','${type}',${correct},${milliseconds},${confusion});`), /check constraint/);
    }
    for (const statement of ['update public.word_test_attempts set correct=true;', 'delete from public.word_test_attempts;', 'insert into public.word_learning_states(user_id,word_id,manual_state) values(null,null,\'known\');', 'delete from public.school_schedule;', 'select public.pin_word_test_attempt_v191();', "select public.canonical_school_slots_v191('[]');"]) {
      mustFail(asOwner(userA, statement), /permission denied/);
    }
    mustFail('set role anon; select count(*) from public.word_test_attempts;', /permission denied/);
    mustFail("set role anon; select public.replace_school_schedule_v191('[]','[]');", /permission denied/);

    const initial = ownerJSON(`select public.set_word_state_v191('${wordA}','known',null);`);
    assert.equal(initial.ok, true);
    assert.equal(initial.state.manual_state, 'known');
    const conflict = ownerJSON(`select public.set_word_state_v191('${wordA}','unknown',null);`);
    assert.equal(conflict.conflict, true);
    assert.equal(conflict.state.manual_state, 'known');
    const changed = ownerJSON(`select public.set_word_state_v191('${wordA}','mastered','${initial.state.updated_at}');`);
    assert.equal(changed.ok, true);
    assert.notEqual(changed.state.updated_at, initial.state.updated_at);
    assert.equal(ownerJSON(`select public.set_word_state_v191('${wordA}','unknown','${initial.state.updated_at}');`).conflict, true);
    assert.equal(ownerJSON(`select public.set_word_state_v191('${wordA2}','known','2000-01-01');`).state, null);
    assert.equal(query(asOwner(userB, 'select count(*) from public.word_learning_states;')), '0');
    mustFail(asOwner(userB, `select public.set_word_state_v191('${wordA}','known',null);`), /word_not_owned/);

    ownerQuery(`insert into public.word_review_queue(user_id,word_id,review_date,created_at) values('${userA}','${wordA}','2026-10-13','2000-01-01') on conflict(user_id,word_id,review_date) do nothing;`);
    const queueTime = ownerQuery('select created_at::text from public.word_review_queue;');
    ownerQuery(`insert into public.word_review_queue(user_id,word_id,review_date) values('${userA}','${wordA}','2026-10-13') on conflict(user_id,word_id,review_date) do nothing;`);
    assert.equal(ownerQuery('select count(*) from public.word_review_queue;'), '1');
    assert.equal(ownerQuery('select created_at::text from public.word_review_queue;'), queueTime);
    mustFail(asOwner(userA, `insert into public.word_review_queue(user_id,word_id,review_date) values('${userA}','${wordB}','2026-10-13');`), /word_not_owned|row-level security/);
    assert.equal(query(asOwner(userB, 'select count(*) from public.word_review_queue;')), '0');
    ownerQuery(`delete from public.words where id='${confusedA}';`);
    assert.equal(ownerQuery(`select confused_word_id is null from public.word_test_attempts where id='${attempt}';`), 't');

    // Controlled old fixtures verify all-time and per-word limits. This privileged
    // test-only operation does not appear in the migration or production client.
    query(`alter table public.word_test_attempts disable trigger word_test_attempts_pin_v191;
      insert into public.word_test_attempts(user_id,word_id,test_type,correct,response_ms,created_at)
        select '${userA}',w.id,'en_to_zh',true,1000,timestamptz '2020-01-01'+n*interval '1 day'
        from public.words w cross join generate_series(1,25) n where w.id in('${wordA}','${wordA2}');
      alter table public.word_test_attempts enable trigger word_test_attempts_pin_v191;`);
    const emptyPage = ownerJSON('select public.recent_word_attempts_v191(20,0,1);');
    assert.deepEqual(emptyPage.rows, []);
    assert.equal(emptyPage.has_more, true, 'Untested words do not signal the end of pagination');
    assert.equal(emptyPage.next_word_offset, 1);
    const secondPage = ownerJSON('select public.recent_word_attempts_v191(20,1,1);');
    assert.equal(secondPage.rows.length, 20);
    assert.equal(secondPage.rows.every(a => a.word_id === wordA), true);
    const recent = ownerJSON('select public.recent_word_attempts_v191();');
    assert.equal(recent.rows.length, 40, 'Twenty per word, including evidence older than 30 days');
    assert.equal(recent.has_more, false);
    const historical = ownerJSON("select public.recent_word_attempts_v191(20,0,500,'2020-01-10');");
    assert.equal(historical.rows.length, 16);
    assert.equal(JSON.parse(query(asOwner(userB, 'select public.recent_word_attempts_v191();'))).rows.length, 0);

    const slots = [{weekday:1,start_time:'08:00',end_time:'09:00'}, {weekday:1,start_time:'09:00',end_time:'10:00'}, {weekday:7,start_time:'13:30',end_time:'16:00'}];
    assert.deepEqual(replaceSchool([...slots].reverse(), []), {ok:true,slots});
    assert.equal(query(asOwner(userB, 'select count(*) from public.school_schedule;')), '0');
    const otherSlots = [{weekday:2,start_time:'10:00',end_time:'11:00'}];
    assert.deepEqual(replaceSchool(otherSlots, [], userB), {ok:true,slots:otherSlots});
    assert.deepEqual(replaceSchool([], []), {ok:false,conflict:true,slots});
    for (const invalid of [
      [{weekday:1,start_time:'08:00',end_time:'09:30'}, {weekday:1,start_time:'09:00',end_time:'10:00'}],
      [{weekday:0,start_time:'08:00',end_time:'09:00'}],
      [{weekday:1,start_time:'08:00:00',end_time:'09:00'}],
      [{weekday:1,start_time:'09:00',end_time:'08:00'}],
      [{weekday:1,start_time:'08:00',end_time:'09:00',extra:true}],
      Array.from({length:15}, (_,i) => ({weekday:1,start_time:`${String(i).padStart(2,'0')}:00`,end_time:`${String(i).padStart(2,'0')}:30`}))
    ]) {
      mustFail(asOwner(userA, `select public.replace_school_schedule_v191(${literalJSON(invalid)},${literalJSON(slots)});`), /invalid_school_interval|overlapping_school_intervals|too_many_school_intervals_per_day/);
      assert.equal(ownerQuery('select count(*) from public.school_schedule;'), '3', 'Invalid replacement leaves the entire original week intact');
    }
    mustFail(asOwner(userA, `select public.replace_school_schedule_v191('[]',null);`), /schedule_requires_complete_week_array/);
    assert.deepEqual(replaceSchool([], slots), {ok:true,slots:[]});
    assert.equal(query(asOwner(userB, 'select count(*) from public.school_schedule;')), '1', 'Owner replacement preserves the other user');
    ownerQuery(`delete from public.words where id='${wordA}';`);
    assert.equal(ownerQuery(`select count(*) from public.word_test_attempts where word_id='${wordA}';`), '0');
    assert.equal(ownerQuery('select count(*) from public.word_learning_states;'), '0');
    assert.equal(ownerQuery('select count(*) from public.word_review_queue;'), '0');
    query(`delete from auth.users where id='${userB}';`);
    assert.equal(query('select count(*) from public.school_schedule;'), '0');
    assert.equal(query('select id from public.learning_activity;'), '191');
  } finally {
    if (started) spawnSync(path.join(pgBinDir, 'pg_ctl'), ['-D', database, '-m', 'immediate', '-w', 'stop'], {encoding:'utf8', timeout:30000});
    fs.rmSync(directory, {recursive:true, force:true});
  }
});
