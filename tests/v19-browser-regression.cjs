// v1.9 browser acceptance checks. Supabase is fully mocked; no production data
// or credentials are contacted. Trigger mocks exercise UI contracts only and
// do not replace validation of the separately provided SQL migration.
// MATHJAX_ASSET_DIR=/tmp/study-mathjax node tests/v19-browser-regression.cjs
const assert = require('node:assert/strict');
const {existsSync, readFileSync, mkdirSync, mkdtempSync, rmSync} = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const {chromium} = require('playwright');

const root = path.resolve(__dirname, '..');
const mathDir = process.env.MATHJAX_ASSET_DIR || '/tmp/study-mathjax';
const screenshotDir = process.env.SCREENSHOT_DIR || path.join(os.tmpdir(), 'study-v19-browser');
const fixedTime = '2026-10-11T00:30:00.000Z'; // October 10 in Los Angeles.
const localToday = '2026-10-10';
const concepts = ['反对称矩阵性质 $A^T=-A$', '伴随矩阵性质 $AA^*=|A|E$', '乘积矩阵求逆'];
const legacyTag = '逆矩阵与转置的关系 错误方式 ||| 将 $A^TA=|A|E$ 处理……\r\n正确方式 ||| 应先检查转置与伴随的定义。\r\n错误位置说明 ||| 第一行 <b>保留原文</b>。';
const longFormula = Array.from({length: 48}, (_, index) => `x_{${index + 1}}`).join(' + ');
const longBody = `先核对运算条件，逐步比较转置与伴随，保留中文“标点”、α₂ 与 ∑。\n${'本步骤应检查定义域、符号和运算顺序，再逐行核对等价关系。'.repeat(18)}\n$${longFormula}$\n$$${longFormula}$$`;
const mimeTypes = {'.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json'};

function mockSupabase({fixedTime, localToday, imageUrl, concepts, legacyTag}) {
  const RealDate = Date;
  window.Date = class extends RealDate {
    constructor(...args) { super(...(args.length ? args : [fixedTime])); }
    static now() { return new RealDate(fixedTime).valueOf(); }
  };
  const clone = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
  const user = {id: 'user-1', email: 'student@example.test'};
  const tables = {
    study_sessions: [
      {id: 'session-local', user_id: user.id, subject: '高数', minutes: 75, task: '矩阵', created_at: '2026-10-11T00:10:00.000Z'},
      {id: 'session-earlier', user_id: user.id, subject: '英语', minutes: 25, task: '单词', created_at: '2026-10-10T18:00:00.000Z'},
      {id: 'session-previous', user_id: user.id, subject: '高数', minutes: 400, created_at: '2026-10-10T04:00:00.000Z'}
    ],
    words: [
      {id: 'word-1', user_id: user.id, word: 'matrix', meaning: '矩阵', created_at: '2026-10-11T00:15:00.000Z', next_review: '2000-01-01', stage: 2, reviews: 3},
      {id: 'word-old', user_id: user.id, word: 'alpha', meaning: 'α：第一个；$x^2$', created_at: '2026-10-01T18:00:00.000Z', next_review: '2000-01-01', stage: 1, reviews: 2}
    ],
    mistakes: [{id: 'mistake-1', user_id: user.id, subject: '线性代数', tags: [...concepts, legacyTag], reason: '符号错误', note: '备注 <b>& α</b>', image_path: 'user-1/original.png', next_review: '2000-01-01', created_at: '2026-10-11T00:05:00.000Z', stage: 2, reviews: 3, wrong_method: '已有错误说明 $x^2$', correct_method: '已有正确说明 $A^T=-A$', error_note: '已有位置：第二行', marker_x: null, marker_y: null}],
    variant_attempts: [{id: 'variant-1', user_id: user.id, source_mistake_id: 'mistake-1', level: 2, question: '求 $\\int_0^1 x\\,dx$', answer: '$\\frac{1}{2}$', result: null, created_at: '2026-10-01T18:00:00.000Z'}],
    daily_checkins: [
      {id: 'checkin-8', user_id: user.id, checkin_date: '2026-10-08', summary: '第八天总结', mood: 'great', created_at: '2026-10-09T00:00:00.000Z', updated_at: '2026-10-09T00:00:00.000Z'},
      {id: 'checkin-9', user_id: user.id, checkin_date: '2026-10-09', summary: '第九天总结', mood: 'okay', created_at: '2026-10-10T00:00:00.000Z', updated_at: '2026-10-10T00:00:00.000Z'}
    ],
    learning_activity: [
      ...['word_review', 'word_review', 'mistake_review', 'variant_completed', 'variant_completed'].map((kind, index) => ({id: 'activity-' + index, user_id: user.id, kind, result: ['correct', 'wrong', 'assisted', 'correct', 'assisted'][index], occurred_at: '2026-10-11T00:00:00.000Z'})),
      {id: 'activity-previous', user_id: user.id, kind: 'word_review', result: 'correct', occurred_at: '2026-10-10T04:00:00.000Z'},
      {id: 'activity-other-user', user_id: 'other-user', kind: 'word_review', result: 'correct', occurred_at: '2026-10-11T00:00:00.000Z'}
    ]
  };
  const writes = [], requests = [], storageWrites = [], archives = {}, events = [];
  const state = {tables, writes, requests, storageWrites, archives, events, user, failNext: null, failStorage: null, pause: null, localToday};
  window.__mock = state;
  const parseArray = value => {
    if (Array.isArray(value) || value == null || typeof value !== 'string' || !value.startsWith('{')) return value;
    const result = [], source = value.slice(1, -1);
    let item = '', quoted = false, escaped = false;
    for (const char of source) {
      if (escaped) { item += char; escaped = false; }
      else if (char === '\\') escaped = true;
      else if (char === '"') quoted = !quoted;
      else if (char === ',' && !quoted) { result.push(item); item = ''; }
      else item += char;
    }
    if (source) result.push(item);
    return result;
  };
  const matches = (row, filters) => filters.every(([method, key, value]) => {
    if (method === 'eq' || method === 'is') return JSON.stringify(row[key] ?? null) === JSON.stringify(parseArray(value) ?? null);
    if (method === 'gte') return row[key] >= value;
    if (method === 'lte') return row[key] <= value;
    if (method === 'gt') return row[key] > value;
    if (method === 'lt') return row[key] < value;
    if (method === 'in') return value.includes(row[key]);
    if (method === 'neq') return row[key] !== value;
    throw new Error('Unsupported mock filter: ' + method);
  });
  const maybePause = async (table, operation) => {
    const pause = state.pause;
    if (pause && pause.table === table && pause.operation === operation) {
      pause.started = true;
      await new Promise(resolve => { pause.release = resolve; });
      if (state.pause === pause) state.pause = null;
    }
  };
  // Mirrors the migration's event contract for UI tests only. The SQL itself
  // is validated separately; the browser never inserts learning_activity.
  const applyTrigger = (table, previous, row) => {
    const kinds = {words: 'word_review', mistakes: 'mistake_review'};
    if (kinds[table] && Number(row.reviews || 0) > Number(previous.reviews || 0)) {
      const grades = {know: 'correct', good: 'correct', fuzzy: 'assisted', hard: 'assisted', no: 'wrong', again: 'wrong', bad: 'wrong'};
      tables.learning_activity.push({id: 'trigger-' + tables.learning_activity.length, user_id: row.user_id, source_id: row.id, kind: kinds[table], result: grades[row.last_grade] || null, occurred_at: fixedTime});
    }
    if (table === 'variant_attempts' && row.result !== previous.result) {
      const existing = tables.learning_activity.find(event => event.source_id === row.id && event.kind === 'variant_completed');
      if (row.result == null) tables.learning_activity = tables.learning_activity.filter(event => event !== existing);
      else if (previous.result == null && !existing) tables.learning_activity.push({id: 'trigger-' + tables.learning_activity.length, user_id: row.user_id, source_id: row.id, kind: 'variant_completed', result: row.result, occurred_at: fixedTime});
      else if (existing) existing.result = row.result;
    }
  };
  const client = {
    auth: {
      getSession: async () => ({data: {session: {user}}, error: null}),
      onAuthStateChange() {},
      signInWithPassword: async () => ({error: null}),
      signUp: async () => ({error: null}),
      signOut: async () => ({error: null})
    },
    storage: {from: bucket => ({
      createSignedUrl: async () => ({data: {signedUrl: imageUrl}, error: null}),
      upload: async (filePath, file, options) => {
        storageWrites.push({operation: 'upload', bucket, path: filePath, options});
        events.push({table: 'storage', operation: 'upload', path: filePath});
        await maybePause('storage', 'upload');
        if (state.failStorage === 'upload') { state.failStorage = null; return {data: null, error: {message: 'Mock archive upload failed'}}; }
        archives[bucket + '/' + filePath] = typeof file === 'string' ? file : await file.text();
        return {data: {path: filePath}, error: null};
      },
      list: async (prefix, options) => {
        storageWrites.push({operation: 'list', bucket, prefix, options});
        if (state.failStorage === 'list') { state.failStorage = null; return {data: null, error: {message: 'Mock archive list failed'}}; }
        const start = bucket + '/' + prefix.replace(/\/$/, '') + '/';
        return {data: Object.keys(archives).filter(key => key.startsWith(start)).map(key => ({name: key.slice(start.length), created_at: fixedTime, metadata: {size: archives[key].length}})), error: null};
      },
      download: async filePath => {
        storageWrites.push({operation: 'download', bucket, path: filePath});
        if (state.failStorage === 'download') { state.failStorage = null; return {data: null, error: {message: 'Mock archive download failed'}}; }
        const text = archives[bucket + '/' + filePath];
        return text === undefined ? {data: null, error: {message: 'Archive missing'}} : {data: new Blob([text], {type: 'application/json'}), error: null};
      },
      remove: async paths => { storageWrites.push({operation: 'remove', bucket, paths}); for (const filePath of paths) delete archives[bucket + '/' + filePath]; return {error: null}; }
    })},
    from(table) {
      let operation = 'select', payload, filters = [], single = false, executed, options, ordering = [], limit = Infinity, range;
      const execute = () => {
        if (executed) return executed;
        executed = (async () => {
          const request = {table, operation, payload: clone(payload), filters: clone(filters), options: clone(options)};
          requests.push(request);
          events.push(request);
          if (operation !== 'select') writes.push(request);
          await maybePause(table, operation);
          if (state.failNext?.table === table && state.failNext.operation === operation) { const error = {message: state.failNext.message || 'Mock write failed'}; state.failNext = null; return {data: null, error}; }
          if (!tables[table]) return {data: null, error: {code: '42P01', message: 'Mock table absent: ' + table}};
          let data;
          if (operation === 'insert' || operation === 'upsert') {
            data = [];
            const keys = String(options?.onConflict || '').split(',').map(key => key.trim()).filter(Boolean);
            for (const item of Array.isArray(payload) ? payload : [payload]) {
              const existing = operation === 'upsert' && keys.length ? tables[table].find(row => keys.every(key => row[key] === item[key])) : null;
              if (existing) { Object.assign(existing, clone(item), {updated_at: fixedTime}); data.push(existing); }
              else { const row = {id: `inserted-${table}-${tables[table].length}`, created_at: fixedTime, updated_at: fixedTime, ...clone(item)}; tables[table].push(row); data.push(row); }
            }
          } else {
            data = tables[table].filter(row => matches(row, filters));
            if (operation === 'update') for (const row of data) { const previous = clone(row); Object.assign(row, clone(payload), {updated_at: fixedTime}); applyTrigger(table, previous, row); }
            if (operation === 'delete') tables[table] = tables[table].filter(row => !data.includes(row));
          }
          for (const [key, ascending] of ordering.toReversed()) data = data.toSorted((a, b) => String(a[key]).localeCompare(String(b[key])) * (ascending ? 1 : -1));
          if (range) data = data.slice(range[0], range[1] + 1);
          data = data.slice(0, limit);
          return {data: clone(single ? data[0] || null : data), error: null};
        })();
        return executed;
      };
      const builder = {
        select() { return builder; },
        insert(value) { operation = 'insert'; payload = value; return builder; },
        update(value) { operation = 'update'; payload = value; return builder; },
        upsert(value, config) { operation = 'upsert'; payload = value; options = config; return builder; },
        delete() { operation = 'delete'; return builder; },
        order(key, config) { ordering.push([key, config?.ascending !== false]); return builder; },
        limit(value) { limit = value; return builder; },
        range(start, end) { range = [start, end]; return builder; },
        single() { single = true; return builder; },
        maybeSingle() { single = true; return builder; },
        then(resolve, reject) { return execute().then(resolve, reject); }
      };
      for (const method of ['eq', 'is', 'gte', 'lte', 'gt', 'lt', 'in', 'neq']) builder[method] = (key, value) => { filters.push([method, key, value]); return builder; };
      return builder;
    }
  };
  window.STUDY_OS_CONFIG = {url:"https://fixture.supabase.co",key:"sb_publishable_mockclientonly"};
  window.supabase = {createClient: () => client};
}

async function main() {
  assert.ok(existsSync(path.join(mathDir, 'tex-svg.js')), 'Local MathJax assets required: ' + mathDir);
  mkdirSync(screenshotDir, {recursive: true});
  const errors = [], warnings = [], checkpoints = [], screenshots = [];
  const server = http.createServer((request, response) => {
    const url = new URL(request.url, 'http://localhost');
    if (url.pathname === '/mock-image.svg') {
      response.writeHead(200, {'Content-Type': 'image/svg+xml'});
      response.end('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="240"><rect width="640" height="240" fill="#eef1ff"/><text x="30" y="80" font-size="30">Aᵀ = −A</text></svg>');
      return;
    }
    if (url.pathname === '/pwa-setup.html') { response.writeHead(200, {'Content-Type': 'text/html'}); response.end('<!doctype html><title>PWA setup</title>'); return; }
    const file = path.resolve(root, '.' + decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname));
    if (!file.startsWith(root + path.sep) || !existsSync(file)) { response.writeHead(404); response.end(); return; }
    response.writeHead(200, {'Content-Type': mimeTypes[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store'});
    response.end(readFileSync(file));
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const url = `http://127.0.0.1:${server.address().port}`;
  const routes = async context => {
    await context.route('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.1', route => route.fulfill({status: 200, contentType: 'text/javascript', body: '/* fully mocked Supabase */'}));
    await context.route('https://cdn.jsdelivr.net/npm/mathjax@3.2.2/es5/**', async route => {
      const relative = new URL(route.request().url()).pathname.split('/es5/')[1];
      const file = path.resolve(mathDir, relative);
      if (!file.startsWith(path.resolve(mathDir) + path.sep) || !existsSync(file)) { warnings.push(relative); await route.fulfill({status: 404, body: ''}); return; }
      await route.fulfill({status: 200, contentType: mimeTypes[path.extname(file)] || 'application/octet-stream', body: readFileSync(file)});
    });
    await context.route('**/*.supabase.co/**', route => { errors.push('Unexpected real Supabase request: ' + route.request().url()); return route.abort(); });
  };
  const profile = mkdtempSync('/tmp/study-v19-profile-');
  let browser, pwa;
  try {
    browser = await chromium.launchPersistentContext(profile, {headless: true, executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', args: ['--no-sandbox', '--disable-dev-shm-usage'], viewport: {width: 375, height: 844}, timezoneId: 'America/Los_Angeles', isMobile: true, hasTouch: true, serviceWorkers: 'block'});
    await browser.addInitScript(mockSupabase, {fixedTime, localToday, imageUrl: url + '/mock-image.svg', concepts, legacyTag});
    await routes(browser);
    const page = await browser.newPage();
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(url);
    await page.locator('#mainApp').waitFor({state: 'visible'});
    await page.waitForFunction(() => document.getElementById('checkinMetrics')?.textContent);

    const metrics = await page.evaluate(() => StudyCheckins.metricsForDate(StudyCheckins.localDate()));
    assert.equal(await page.evaluate(() => StudyCheckins.localDate()), localToday);
    assert.equal(await page.evaluate(() => today()), localToday, 'app review/home date follows local date too');
    assert.deepEqual(metrics, {minutes: 100, newWords: 1, reviewedWords: 2, newMistakes: 1, reviewedMistakes: 1, variants: 2, correct: 2, assisted: 2, wrong: 1});
    assert.ok((await page.locator('#checkinMetrics').textContent()).includes('1h 40min'));
    assert.equal(await page.locator('#todayMinutes').textContent(), '100');
    assert.equal(await page.locator('#checkinStreak').textContent(), '连续打卡 2 天');
    assert.ok((await page.locator('#checkinMonthCount').textContent()).includes('打卡 2 天'));
    assert.equal(await page.locator('#checkinCalendar [data-checkin-date="2026-10-10"]').getAttribute('aria-label'), '2026-10-10 今天 未打卡');
    assert.equal(await page.locator('#checkinCalendar [data-checkin-date="2026-10-11"]').isDisabled(), true);
    assert.equal(await page.evaluate(() => window.__mock.writes.length), 0, 'home loads do not write redundant statistics');
    checkpoints.push('本地日期跨 UTC 日界：今日计时、新增/复习单词、错题、变式及结果实时统计正确，加载不写重复记录');

    const summary = '  今天完成矩阵一章，复习单词 50 个。α₂ <b>原样保存</b>\n 保留尾空白  ';
    await page.locator('#checkinSummary').fill(summary);
    await page.locator('#checkinMood').selectOption('great');
    assert.equal(await page.evaluate(() => hasUnsavedChanges()), true);
    await page.locator('#saveCheckin').click();
    await page.waitForFunction(() => window.__mock.tables.daily_checkins.some(row => row.checkin_date === '2026-10-10'));
    const first = await page.evaluate(() => window.__mock.tables.daily_checkins.find(row => row.checkin_date === '2026-10-10'));
    assert.equal(first.summary, summary);
    assert.equal(first.mood, 'great');
    assert.equal(await page.evaluate(() => hasUnsavedChanges()), false);
    assert.equal(await page.locator('#checkinStreak').textContent(), '连续打卡 3 天');
    assert.ok((await page.locator('#checkinMonthCount').textContent()).includes('打卡 3 天'));
    assert.ok((await page.locator('#saveCheckin').textContent()).includes('更新今日打卡'));
    const revised = summary + '\n补充：复盘错题。';
    await page.locator('#checkinSummary').fill(revised);
    await page.locator('#saveCheckin').click();
    await page.waitForFunction(raw => window.__mock.tables.daily_checkins.find(row => row.checkin_date === '2026-10-10').summary === raw, revised);
    assert.equal(await page.evaluate(() => window.__mock.tables.daily_checkins.filter(row => row.checkin_date === '2026-10-10').length), 1);
    assert.equal(await page.evaluate(() => window.__mock.tables.daily_checkins.find(row => row.checkin_date === '2026-10-10').id), first.id);
    const checkinWrites = await page.evaluate(() => window.__mock.writes.filter(write => write.table === 'daily_checkins'));
    assert.ok(checkinWrites.every(write => write.operation === 'upsert' && write.options.onConflict === 'user_id,checkin_date'));
    assert.ok(checkinWrites.every(write => Object.keys(write.payload).sort().join(',') === 'checkin_date,mood,summary,user_id'), 'automatic counters stay live rather than duplicated snapshots');
    checkpoints.push('今日总结/状态无损保存，同日 upsert 更新唯一打卡；连续/本月打卡与日历立即更新');

    await page.locator('[data-checkin-date="2026-10-08"]').click();
    assert.equal(await page.locator('#checkinHistorySummary').inputValue(), '第八天总结');
    assert.equal(await page.locator('#checkinHistoryMood').inputValue(), 'great');
    await page.locator('#checkinHistorySummary').fill('修改历史总结 <script>window.__pwned=1</script> α₂');
    await page.locator('#checkinHistoryMood').selectOption('tired');
    await page.locator('#saveHistoryCheckin').click();
    await page.waitForFunction(() => window.__mock.tables.daily_checkins.find(row => row.checkin_date === '2026-10-08').mood === 'tired');
    assert.equal(await page.evaluate(() => window.__mock.tables.daily_checkins.filter(row => row.checkin_date === '2026-10-08').length), 1);
    assert.equal(await page.evaluate(() => window.__pwned), undefined);
    const writesBeforePast = await page.evaluate(() => window.__mock.writes.length);
    await page.locator('[data-checkin-date="2026-10-07"]').click();
    assert.equal(await page.locator('#checkinHistorySummary').isDisabled(), false);
    assert.equal(await page.locator('#saveHistoryCheckin').isDisabled(), false);
    assert.equal(await page.evaluate(() => window.__mock.writes.length), writesBeforePast, 'selecting an unchecked historical date must not create a check-in');
    assert.ok((await page.locator('#saveHistoryCheckin').textContent()).includes('补存'));
    await page.locator('#checkinPreviousMonth').click();
    assert.ok((await page.locator('#checkinMonthLabel').textContent()).includes('09'));
    assert.ok((await page.locator('#checkinMonthLabel').textContent()).includes('已打卡 0 天'));
    assert.ok((await page.locator('#checkinMonthCount').textContent()).includes('打卡 3 天'), 'home current-month total must not change when browsing a different month');
    await page.locator('#checkinToday').click();
    assert.ok((await page.locator('#checkinSelectedDate').textContent()).includes('2026-10-10 · 今天'));
    checkpoints.push('日历今天/已打卡/未打卡/未来状态正确；历史总结可更新，历史补存需明确点击，浏览月份不改变本月总数');

    const failed = '保存失败后必须保留的今日总结';
    await page.evaluate(() => { window.__mock.failNext = {table: 'daily_checkins', operation: 'upsert'}; });
    await page.locator('#checkinSummary').fill(failed);
    await page.locator('#saveCheckin').click();
    await page.waitForFunction(() => document.getElementById('checkinMessage').textContent.includes('打卡保存失败'));
    assert.equal(await page.locator('#checkinSummary').inputValue(), failed);
    assert.equal(await page.evaluate(() => StudyCheckins.hasUnsavedChanges()), true);
    assert.equal(await page.evaluate(() => window.__mock.tables.daily_checkins.find(row => row.checkin_date === '2026-10-10').summary), revised);
    await page.evaluate(() => loadAll());
    assert.equal(await page.locator('#checkinSummary').inputValue(), failed, 'cloud refresh must not overwrite a dirty local summary');

    await page.evaluate(() => { window.__mock.pause = {table: 'daily_checkins', operation: 'upsert'}; });
    await page.locator('#saveCheckin').click();
    await page.waitForFunction(() => window.__mock.pause?.started);
    assert.equal(await page.locator('#saveCheckin').isDisabled(), true);
    const during = '请求进行期间继续写的新总结 α₂';
    await page.locator('#checkinSummary').fill(during);
    await page.evaluate(() => window.__mock.pause.release());
    await page.waitForFunction(() => !window.__mock.pause && !document.getElementById('saveCheckin').disabled);
    assert.equal(await page.locator('#checkinSummary').inputValue(), during);
    assert.equal(await page.locator('#checkinHistorySummary').inputValue(), during);
    assert.equal(await page.evaluate(() => window.__mock.tables.daily_checkins.find(row => row.checkin_date === '2026-10-10').summary), failed);
    assert.equal(await page.evaluate(() => hasUnsavedChanges()), true);
    await page.evaluate(raw => { window.__mock.tables.daily_checkins.find(row => row.checkin_date === '2026-10-10').summary = raw; }, during);
    await page.evaluate(() => loadAll());
    assert.equal(await page.locator('#checkinSummary').inputValue(), during);
    assert.equal(await page.evaluate(() => hasUnsavedChanges()), false, 'matching data saved on another device acknowledges the draft');
    checkpoints.push('失败与异步保存期间新增的总结保留；普通云同步不覆盖草稿，相同已同步内容恢复无未保存修改');

    await page.evaluate(() => openDetail('mistake-1'));
    await page.evaluate(() => mathQueue);
    assert.equal(await page.locator('#detailTags .tag').count(), concepts.length);
    assert.equal(await page.locator('#detailTags mjx-container').count(), 2);
    assert.equal(await page.locator('#repairLegacyData').isVisible(), true);
    const beforePreview = await page.evaluate(() => ({writes: window.__mock.writes.length, storage: window.__mock.storageWrites.length, row: JSON.stringify(window.__mock.tables.mistakes[0])}));
    await page.locator('#repairLegacyData').click();
    await page.locator('#repairModal').waitFor({state: 'visible'});
    await page.evaluate(() => mathQueue);
    assert.equal(await page.locator('#repairModal .sheet').evaluate(node => node.scrollTop), 0, 'a repair preview opens at its knowledge/original-data overview');
    assert.equal(await page.locator('#repairKeptTags .repair-preview-item').count(), 4);
    assert.ok((await page.locator('#repairKeptTags').textContent()).includes('逆矩阵与转置的关系'));
    assert.ok((await page.locator('#repairRemovedTags').textContent()).includes('错误方式 ||| 将'));
    assert.equal(await page.locator('#repairRemovedTags b').count(), 0, 'preview original markup remains literal text');
    for (const field of ['wrong_method', 'correct_method', 'error_note']) assert.equal(await page.locator('#repairChoice-' + field).inputValue(), 'keep', 'existing analysis must be kept by default');
    const afterPreview = await page.evaluate(() => ({writes: window.__mock.writes.length, storage: window.__mock.storageWrites.length, row: JSON.stringify(window.__mock.tables.mistakes[0])}));
    assert.deepEqual(afterPreview, beforePreview, 'opening a repair preview must issue no storage or database writes');
    assert.equal(await page.evaluate(() => hasUnsavedChanges()), true, 'open confirmation preview blocks update refresh');
    await page.locator('#repairChoice-correct_method').selectOption('extracted');
    await page.locator('#repairChoice-error_note').selectOption('manual');
    const merged = '已有位置：第二行\n\n手动核对：第一行 <b>保留原文</b>。 $A^T=-A$';
    await page.locator('#repairManual-error_note').fill(merged);
    await page.locator('#repairConfirm').click();
    await page.locator('#repairModal').waitFor({state: 'hidden'});
    await page.waitForFunction(() => window.__mock.tables.mistakes[0].tags.length === 4);
    const repaired = await page.evaluate(() => window.__mock.tables.mistakes[0]);
    assert.deepEqual(repaired.tags, [...concepts, '逆矩阵与转置的关系']);
    assert.equal(repaired.wrong_method, '已有错误说明 $x^2$');
    assert.equal(repaired.correct_method, '应先检查转置与伴随的定义。');
    assert.equal(repaired.error_note, merged);
    assert.equal(await page.locator('#repairLegacyData').isVisible(), false);
    assert.equal(await page.locator('#detailTagNotice').isVisible(), false);
    assert.equal(await page.locator('#detailTags .tag').count(), 4);
    const archive = await page.evaluate(() => JSON.parse(Object.values(window.__mock.archives)[0]));
    assert.deepEqual(archive.original.tags, [...concepts, legacyTag]);
    assert.equal(archive.original.wrong_method, '已有错误说明 $x^2$');
    const repairEvents = await page.evaluate(() => window.__mock.events);
    const uploadIndex = repairEvents.findIndex(event => event.table === 'storage' && event.operation === 'upload');
    const updateIndex = repairEvents.findIndex(event => event.table === 'mistakes' && event.operation === 'update');
    assert.ok(uploadIndex >= 0 && updateIndex > uploadIndex, 'successful original-data archive must precede the repair update');
    await page.locator('#detailRawData summary').click();
    await page.locator('#loadRepairArchives').click();
    await page.locator('#repairArchives details summary').first().click();
    await page.waitForFunction(() => document.querySelector('#repairArchives pre')?.textContent.includes('修复前原文备份'));
    const rawArchive = await page.locator('#repairArchives pre').textContent();
    assert.equal(JSON.parse(rawArchive).original.tags.at(-1), legacyTag);
    assert.equal(await page.locator('#repairArchives pre b').count(), 0);
    checkpoints.push('旧数据先预览且默认保留现有正文；三种冲突选择均生效，备份成功后 CAS 写入，异常 tag 真正删除，原文可从高级档案读取');

    const resetLegacy = async () => {
      await page.evaluate(({tags, legacy}) => {
        Object.assign(window.__mock.tables.mistakes[0], {tags: [...tags, legacy], wrong_method: '已有错误说明 $x^2$', correct_method: '已有正确说明 $A^T=-A$', error_note: '已有位置：第二行'});
      }, {tags: concepts, legacy: legacyTag});
      await page.evaluate(async () => { await loadAll(); await openDetail('mistake-1'); });
      await page.locator('#repairLegacyData').click();
    };
    await resetLegacy();
    const beforeStorageFail = await page.evaluate(() => ({updates: window.__mock.writes.filter(write => write.table === 'mistakes' && write.operation === 'update').length, row: JSON.stringify(window.__mock.tables.mistakes[0])}));
    await page.evaluate(() => { window.__mock.failStorage = 'upload'; });
    await page.locator('#repairConfirm').click();
    await page.waitForFunction(() => document.getElementById('repairMessage').textContent.includes('备份失败'));
    const afterStorageFail = await page.evaluate(() => ({updates: window.__mock.writes.filter(write => write.table === 'mistakes' && write.operation === 'update').length, row: JSON.stringify(window.__mock.tables.mistakes[0])}));
    assert.deepEqual(afterStorageFail, beforeStorageFail, 'failed archive upload must prevent any repair update');
    await page.locator('#repairClose').click();
    await resetLegacy();
    await page.evaluate(() => { window.__mock.pause = {table: 'storage', operation: 'upload'}; });
    const archivesBeforeRace = await page.evaluate(() => Object.keys(window.__mock.archives).length);
    await page.locator('#repairConfirm').click();
    await page.waitForFunction(() => window.__mock.pause?.started);
    await page.evaluate(() => { window.__mock.tables.mistakes[0].wrong_method = '另一设备已更新错误说明'; window.__mock.pause.release(); });
    await page.waitForFunction(() => document.getElementById('repairMessage').textContent.includes('其他设备改变'));
    assert.equal(await page.evaluate(() => window.__mock.tables.mistakes[0].wrong_method), '另一设备已更新错误说明');
    assert.deepEqual(await page.evaluate(() => window.__mock.tables.mistakes[0].tags), [...concepts, legacyTag]);
    assert.equal(await page.evaluate(() => Object.keys(window.__mock.archives).length), archivesBeforeRace, 'known CAS no-write must clean only its own new archive');
    const casWrite = await page.evaluate(() => window.__mock.writes.filter(write => write.table === 'mistakes' && write.operation === 'update').at(-1));
    assert.ok(casWrite.filters.some(([, key, value]) => key === 'tags' && typeof value === 'string' && value.startsWith('{')));
    assert.ok(['wrong_method', 'correct_method', 'error_note', 'user_id'].every(key => casWrite.filters.some(([, field]) => field === key)));
    await page.locator('#repairClose').click();
    checkpoints.push('Storage 备份失败不写数据库，上传期间其它设备更新触发 CAS 冲突，无覆盖且清理仅本次档案');

    await page.evaluate(({tags, body}) => { window.__mock.tables.mistakes[0].tags = [...tags, body]; }, {tags: concepts, body: '一整段无法可靠归属的旧分析。'.repeat(18)});
    await page.evaluate(async () => { await loadAll(); await openDetail('mistake-1'); });
    assert.equal(await page.locator('#repairLegacyData').isVisible(), false, 'unreliable old analysis must not offer a guessed repair');
    assert.ok((await page.locator('#repairAvailability').textContent()).includes('无法可靠解析'));
    assert.equal(await page.locator('#detailTags .tag').count(), 3);
    checkpoints.push('无法可靠解析的异常旧正文保持原样隔离，正常知识点与公式完全不受影响');

    await page.evaluate(async () => {
      await gradeWord('word-1', 'know');
      await gradeMistake('mistake-1', 'hard');
      await gradeVariant('variant-1', 'correct');
      await loadAll();
    });
    const afterGrades = await page.evaluate(() => StudyCheckins.metricsForDate(StudyCheckins.localDate()));
    assert.equal(afterGrades.reviewedWords, 3);
    assert.equal(afterGrades.reviewedMistakes, 2);
    assert.equal(afterGrades.variants, 3);
    const firstVariantEvent = await page.evaluate(() => ({...window.__mock.tables.learning_activity.find(row => row.source_id === 'variant-1')}));
    await page.evaluate(async () => { await gradeVariant('variant-1', 'assisted'); await loadAll(); });
    const correctedVariant = await page.evaluate(() => StudyCheckins.metricsForDate(StudyCheckins.localDate()));
    assert.equal(correctedVariant.variants, 3, 'changing one completed variant result must not double-count completion');
    assert.equal(correctedVariant.correct, afterGrades.correct - 1);
    assert.equal(correctedVariant.assisted, afterGrades.assisted + 1);
    assert.equal(await page.evaluate(() => window.__mock.tables.learning_activity.find(row => row.source_id === 'variant-1').occurred_at), firstVariantEvent.occurred_at);
    assert.equal(await page.evaluate(() => window.__mock.writes.filter(write => write.table === 'learning_activity').length), 0, 'the client must not duplicate trigger-generated activity');
    checkpoints.push('既有单词/错题复习和变式完成触发今日汇总；变式更正结果更新原次记录而不重复完成数（mock 合约验收）');

    await page.evaluate(() => go('home'));
    await page.locator('[data-checkin-date="2026-10-07"]').click();
    await page.locator('#checkinHistorySummary').fill('主动补存历史学习总结');
    await page.locator('#saveHistoryCheckin').click();
    await page.waitForFunction(() => window.__mock.tables.daily_checkins.some(row => row.checkin_date === '2026-10-07'));
    assert.equal(await page.evaluate(() => window.__mock.tables.daily_checkins.filter(row => row.checkin_date === '2026-10-07').length), 1);
    await page.locator('#checkinToday').click();
    assert.equal(await page.evaluate(() => hasUnsavedChanges()), false);
    checkpoints.push('未打卡历史日期可明确补存总结，同日仍唯一，保存后草稿恢复已同步');

    const viewportCases = [{width: 320, height: 844}, {width: 375, height: 844}, {width: 430, height: 932}, {width: 768, height: 1024}, {width: 1024, height: 1366}, {width: 844, height: 390}, {width: 1024, height: 768}];
    for (const size of viewportCases) {
      await page.setViewportSize(size);
      await page.evaluate(() => { go('home'); scrollTo(0, 0); });
      const homeLayout = await page.evaluate(() => {
        const calendar = document.getElementById('checkinCalendar'), bounds = calendar.getBoundingClientRect();
        const buttons = [...calendar.children].map(button => { const rect = button.getBoundingClientRect(); return {left: rect.left, right: rect.right, width: rect.width}; });
        return {width: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth, calendarWidth: bounds.width, calendarLeft: bounds.left, calendarRight: bounds.right, buttons, columns: getComputedStyle(calendar).gridTemplateColumns.split(' ').length, summarySize: parseFloat(getComputedStyle(document.getElementById('checkinSummary')).fontSize)};
      });
      assert.ok(homeLayout.scroll <= homeLayout.width + 1, `${size.width}px home page overflows: ${JSON.stringify(homeLayout)}`);
      assert.equal(homeLayout.columns, 7);
      assert.equal(homeLayout.buttons.length, 42);
      assert.ok(homeLayout.buttons.every(button => button.width > 22 && button.left >= homeLayout.calendarLeft - 1 && button.right <= homeLayout.calendarRight + 1), 'all calendar dates must fit seven columns');
      assert.ok(homeLayout.summarySize >= 16);
      await page.waitForFunction(() => !document.getElementById('toast').classList.contains('show'));
      const homeShot = path.join(screenshotDir, `home-v19-${size.width}x${size.height}.png`);
      await page.screenshot({path: homeShot, fullPage: true});screenshots.push(homeShot);
      await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
      const homeBottom = await page.evaluate(() => ({card: [...document.querySelectorAll('#home > .card')].at(-1).getBoundingClientRect().bottom, nav: document.getElementById('bottomNav').getBoundingClientRect().top}));
      assert.ok(homeBottom.card <= homeBottom.nav + 1, 'home bottom navigation must not cover the last card');

      await page.evaluate(({tags, legacy, body}) => { Object.assign(window.__mock.tables.mistakes[0], {tags: [...tags, legacy], wrong_method: body, correct_method: body, error_note: body}); }, {tags: concepts, legacy: legacyTag, body: longBody});
      await page.evaluate(async () => { await loadAll(); await openDetail('mistake-1'); await mathQueue; });
      assert.equal(await page.locator('#detailTags mjx-container').count(), 2);
      assert.equal(await page.locator('#wrongMethodPreview mjx-container').count(), 2);
      const detailLayout = await page.evaluate(() => ({width: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth, tagsFit: [...document.querySelectorAll('#detailTags .tag')].every(node => node.getBoundingClientRect().right <= document.getElementById('detailTags').getBoundingClientRect().right + 1)}));
      assert.ok(detailLayout.scroll <= detailLayout.width + 1 && detailLayout.tagsFit, `${size.width}px detail page or MathJax tags overflow`);
      await page.locator('#repairLegacyData').click();
      await page.evaluate(() => mathQueue);
      assert.equal(await page.locator('#repairModal .sheet').evaluate(node => node.scrollTop), 0, 'reopening the same modal after scrolling must reset to the preview overview');
      const repairLayout = await page.evaluate(() => {
        const sheet = document.querySelector('#repairModal .sheet'), bounds = sheet.getBoundingClientRect();
        return {sheetWidth: bounds.width, left: bounds.left, right: bounds.right, viewport: innerWidth, scroll: sheet.scrollWidth, client: sheet.clientWidth, fieldSize: parseFloat(getComputedStyle(document.querySelector('#repairFields select')).fontSize)};
      });
      assert.ok(repairLayout.left >= -1 && repairLayout.right <= repairLayout.viewport + 1 && repairLayout.scroll <= repairLayout.client + 1, `${size.width}px repair modal overflows: ${JSON.stringify(repairLayout)}`);
      assert.ok(repairLayout.fieldSize >= 16);
      const repairShot = path.join(screenshotDir, `repair-v19-${size.width}x${size.height}.png`);
      await page.locator('#repairModal .sheet').evaluate(node => { node.scrollTop = 0; });
      await page.screenshot({path: repairShot});screenshots.push(repairShot);
      await page.locator('#repairModal .sheet').evaluate(node => { node.scrollTop = node.scrollHeight; });
      assert.ok(await page.locator('#repairModal .sheet').evaluate(node => node.scrollTop > 0), 'fixture exercises a genuinely scrolled long repair preview');
      await page.locator('#repairClose').click();
      checkpoints.push(`${size.width}×${size.height} 今日指标/七列日历/修复预览/长中文与 MathJax 无页面溢出，底部导航不遮挡`);
    }
    await page.setViewportSize({width: 320, height: 844});
    await page.evaluate(() => go('home'));
    const largeText = await page.addStyleTag({content: '.checkin-summary,.checkin-card select,.checkin-history-card select{font-size:20px}.checkin-day{font-size:17px}.checkin-metric-value{font-size:25px}.checkin-metric-label{font-size:16px}'});
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1), 'large text home at 320px must not overflow');
    const largeShot = path.join(screenshotDir, 'home-v19-large-text-320.png');
    await page.screenshot({path: largeShot, fullPage: true});screenshots.push(largeShot);
    await largeText.evaluate(node => node.remove());
    await page.emulateMedia({reducedMotion: 'reduce'});
    assert.ok((await page.locator('.checkin-day').evaluateAll(nodes => nodes.map(node => getComputedStyle(node).transitionDuration))).every(duration => duration === '0s'));
    await page.emulateMedia({reducedMotion: 'no-preference'});
    checkpoints.push('320px 大字号与减少动态偏好下，打卡表单/日历保持可读，无多余动效');

    const updatePage = await browser.newPage();
    updatePage.on('pageerror', error => errors.push(error.message));
    await updatePage.addInitScript(() => {
      const worker = new EventTarget();
      worker.controller = {};
      worker.register = async () => ({update: async () => {}});
      Object.defineProperty(navigator, 'serviceWorker', {configurable: true, value: worker});
      window.__emitWorkerUpdate = () => worker.dispatchEvent(new Event('controllerchange'));
    });
    let updateNavigations = 0;
    updatePage.on('framenavigated', frame => { if (!frame.parentFrame()) updateNavigations++; });
    await updatePage.goto(url);
    await updatePage.locator('#saveCheckin').waitFor({state: 'visible'});
    await updatePage.waitForFunction(() => !document.getElementById('saveCheckin').disabled);
    await updatePage.locator('#checkinSummary').fill('新版本就绪前未保存的打卡草稿');
    const baselineNavigations = updateNavigations;
    await updatePage.evaluate(() => window.__emitWorkerUpdate());
    await updatePage.waitForTimeout(250);
    assert.equal(updateNavigations, baselineNavigations, 'worker update must not reload an unsaved check-in summary');
    assert.equal(await updatePage.locator('#checkinSummary').inputValue(), '新版本就绪前未保存的打卡草稿');
    const refreshed = updatePage.waitForEvent('framenavigated', {predicate: frame => !frame.parentFrame()});
    await updatePage.locator('#saveCheckin').click();
    await refreshed;
    await updatePage.locator('#mainApp').waitFor({state: 'visible'});
    assert.ok(updateNavigations > baselineNavigations, 'saving the submitted check-in must release the pending update refresh');
    await updatePage.evaluate(() => openDetail('mistake-1'));
    await updatePage.locator('#repairLegacyData').click();
    const beforeRepairUpdate = updateNavigations;
    await updatePage.evaluate(() => window.__emitWorkerUpdate());
    await updatePage.waitForTimeout(250);
    assert.equal(updateNavigations, beforeRepairUpdate, 'open repair confirmation must also block update refresh');
    const afterClose = updatePage.waitForEvent('framenavigated', {predicate: frame => !frame.parentFrame()});
    await updatePage.locator('#repairClose').click();
    await afterClose;
    await updatePage.close();
    checkpoints.push('PWA controllerchange 草稿保护：未保存打卡与待确认修复阻止刷新，保存/关闭确认后恢复自动更新');

    pwa = await browser.browser().newContext({viewport: {width: 375, height: 844}, timezoneId: 'America/Los_Angeles', isMobile: true, hasTouch: true, serviceWorkers: 'allow'});
    await pwa.addInitScript(mockSupabase, {fixedTime, localToday, imageUrl: url + '/mock-image.svg', concepts, legacyTag});
    await routes(pwa);
    const pwaPage = await pwa.newPage();
    pwaPage.on('pageerror', error => errors.push(error.message));
    await pwaPage.goto(url + '/pwa-setup.html');
    await pwaPage.evaluate(async () => {
      await (await caches.open('study-os-v3-alpha-1-8-2')).put('./index.html', new Response('old version'));
      await (await caches.open('study-os-v3-alpha-1-9')).put('./index.html', new Response('first phase'));
      await (await caches.open('unrelated-v19-check')).put('./keep.txt', new Response('preserve'));
    });
    await pwaPage.goto(url);
    await pwaPage.locator('#mainApp').waitFor({state: 'visible'});
    await pwaPage.evaluate(() => navigator.serviceWorker.ready);
    await pwaPage.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
    const cacheSuffix = readFileSync(path.join(root, 'sw.js'), 'utf8').match(/const CACHE = `\$\{CACHE_PREFIX\}([^`]+)`/)[1];
    const shell = await pwaPage.evaluate(async name => ({keys: await caches.keys(), urls: (await (await caches.open(name)).keys()).map(entry => entry.url), updateViaCache: (await navigator.serviceWorker.getRegistration()).updateViaCache}), 'study-os-' + cacheSuffix);
    assert.ok(!shell.keys.includes('study-os-v3-alpha-1-8-2'));
    assert.ok(!shell.keys.includes('study-os-v3-alpha-1-9'));
    assert.ok(shell.keys.includes('unrelated-v19-check'));
    for (const script of ['/app.js', '/checkins.js', '/repairs.js', '/words.js']) assert.ok(shell.urls.some(entry => new URL(entry).pathname === script), script + ' must be in the offline shell');
    assert.ok(shell.urls.every(entry => new URL(entry).origin === url && !/supabase|mock-image|cdn\.jsdelivr/.test(entry)));
    assert.equal(shell.updateViaCache, 'none');
    await pwa.setOffline(true);
    await pwaPage.reload();
    await pwaPage.locator('#mainApp').waitFor({state: 'visible'});
    assert.ok((await pwaPage.locator('body').textContent()).includes('v3 Alpha 1.9'));
    assert.equal(await pwaPage.evaluate(() => typeof StudyCheckins.saveDate), 'function');
    assert.equal(await pwaPage.evaluate(() => typeof LegacyRepair.buildPlan), 'function');
    assert.equal(await pwaPage.evaluate(() => typeof WordManager.render), 'function');
    assert.equal(await pwaPage.evaluate(() => window.__mock.writes.length), 0);
    await pwa.setOffline(false);
    checkpoints.push('真实 PWA 当前 1.9 缓存包含两新增模块、清理 1.8.2 旧壳、保留其它缓存，离线加载新版成功');

    assert.deepEqual(errors, [], 'No uncaught errors or real Supabase traffic');
    assert.deepEqual(warnings, [], 'All real MathJax assets available');
    console.log(JSON.stringify({passed: checkpoints.length, checkpoints, screenshots}, null, 2));
  } finally {
    if (pwa) await pwa.close();
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
    rmSync(profile, {recursive: true, force: true});
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
