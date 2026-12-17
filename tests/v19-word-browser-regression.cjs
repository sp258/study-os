// Optional real-browser checks for v1.9 word management and global UI.
// Supabase is fully mocked. No production database or storage is contacted.
// Reuses the first v1.9 harness's mock contract, not its previous test results.
// MATHJAX_ASSET_DIR=/tmp/study-mathjax node tests/v19-word-browser-regression.cjs
const assert = require('node:assert/strict');
const {existsSync, readFileSync, mkdirSync, mkdtempSync, rmSync} = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const {chromium} = require('playwright');

const root = path.resolve(__dirname, '..');
const mathDir = process.env.MATHJAX_ASSET_DIR || '/tmp/study-mathjax';
const screenshotDir = process.env.SCREENSHOT_DIR || path.join(os.tmpdir(), 'study-v19-word-browser');
const baseHarness = readFileSync(path.join(__dirname, 'v19-browser-regression.cjs'), 'utf8');
const mockStart = baseHarness.indexOf('function mockSupabase('), mockEnd = baseHarness.indexOf('\nasync function main()', mockStart);
assert.ok(mockStart >= 0 && mockEnd > mockStart, 'Shared mock factory must be present');
const baseMockSource = baseHarness.slice(mockStart, mockEnd);
const fixedTime = '2026-10-11T00:30:00.000Z', localToday = '2026-10-10';
const concepts = ['反对称矩阵性质 $A^T=-A$', '伴随矩阵性质 $AA^*=|A|E$', '乘积矩阵求逆'];
const legacyTag = '逆矩阵与转置的关系 错误方式 ||| 将 $A^TA=|A|E$ 处理……\n正确方式 ||| 应先检查定义。\n错误位置说明 ||| 第一行。';
const longFormula = Array.from({length: 40}, (_, index) => `x_{${index + 1}}`).join(' + ');
const tallFormula = '\\frac{\\sqrt{\\frac{1+x_i^2}{1-y_j^{-2}}}}{\\sum_{k=1}^{n}z_k^3}';
const longMeaning = `很长的中文释义，保留 α₂、∑、∫ 与中文“标点”，公式应独立安全显示。\n${'先核对条件，逐行比较符号与推导，保持阅读节奏。'.repeat(20)}\n嵌套高分式 $${tallFormula}$\n$${longFormula}$\n$$${longFormula}$$\n<script>window.__pwned=1</script>`;
const mime = {'.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json'};

function extendMock({longMeaning}) {
  const state = window.__mock, originalFactory = window.supabase.createClient;
  const client = originalFactory();
  const owner = state.user.id;
  state.tables.words = [
    ...Array.from({length: 123}, (_, index) => ({id: 'word-' + index, user_id: owner, word: index === 0 ? 'antidisestablishmentarianism'.repeat(4) : 'term-' + String(index).padStart(3, '0'), meaning: index === 0 ? longMeaning : `第 ${index} 个单词的释义 ${index % 2 ? '线性代数' : '英语'}`, created_at: `2026-10-${String(index % 9 + 1).padStart(2, '0')}T18:00:00.000Z`, next_review: index < 70 ? '2026-10-09' : '2026-10-15', stage: index % 3 === 0 ? 0 : index % 6, reviews: index % 3 === 0 ? 0 : 2, last_grade: index % 3 === 0 ? null : 'know'})),
    {id: 'word-special', user_id: owner, word: 'matrix', meaning: '矩阵 $A^{-1}$ 与 $A^T$', created_at: '2026-10-11T00:10:00.000Z', next_review: '2026-10-10', stage: 2, reviews: 3, last_grade: 'fuzzy'},
    {id: 'word-duplicate', user_id: owner, word: 'ALPHA', meaning: '希腊字母 α', created_at: '2026-10-11T00:09:00.000Z', next_review: null, stage: 0, reviews: 0, last_grade: null}
  ];
  state.failWordId = null;
  state.commitThenError = null;
  const originalFrom = client.from.bind(client);
  client.from = table => {
    const builder = originalFrom(table);
    let operation = 'select', filters = [], payload;
    let proxy;
    proxy = new Proxy(builder, {
      get(target, key) {
        if (key === 'then') return (resolve, reject) => {
          if (table === 'words' && operation !== 'select' && filters.some(([field, value]) => field === 'id' && value === state.failWordId)) {
            const failedId = state.failWordId;state.failWordId = null;
            state.writes.push({table, operation, payload, filters: filters.map(([field, value]) => ['eq', field, value]), mockFailedId: failedId});
            return Promise.resolve({data: null, error: {message: 'Mock partial word failure'}}).then(resolve, reject);
          }
          if (table === 'words' && operation === state.commitThenError?.operation) {
            state.commitThenError = null;
            return target.then(result => result.error ? result : {data: null, error: {message: 'Mock response lost after successful commit'}}).then(resolve, reject);
          }
          return target.then(resolve, reject);
        };
        const value = Reflect.get(target, key);
        if (typeof value !== 'function') return value;
        return (...args) => {
          if (['insert', 'update', 'delete', 'upsert'].includes(key)) {operation = key;payload = args[0];}
          if (key === 'eq') filters.push(args);
          const result = value.apply(target, args);
          return result === target ? proxy : result;
        };
      }
    });
    return proxy;
  };
  client.auth.onAuthStateChange = callback => { state.authCallback = callback; return {data: {subscription: {unsubscribe() {}}}}; };
  state.switchAccount = async id => {
    state.user.id = id;state.user.email = id + '@example.test';
    return state.authCallback?.('SIGNED_IN', {user: {id, email: state.user.email}});
  };
  window.supabase.createClient = () => client;
}

function contrastRatio(first, second) {
  const luminance = color => {
    const channels = color.match(/[\d.]+/g).slice(0, 3).map(value => { const component = Number(value) / 255; return component <= .04045 ? component / 12.92 : ((component + .055) / 1.055) ** 2.4; });
    return channels[0] * .2126 + channels[1] * .7152 + channels[2] * .0722;
  };
  const sorted = [luminance(first), luminance(second)].sort((a, b) => a - b);
  return (sorted[1] + .05) / (sorted[0] + .05);
}

async function main() {
  assert.ok(existsSync(path.join(mathDir, 'tex-svg.js')), 'Local MathJax assets required');
  mkdirSync(screenshotDir, {recursive: true});
  const errors = [], warnings = [], checkpoints = [], screenshots = [];
  const server = http.createServer((request, response) => {
    const url = new URL(request.url, 'http://localhost');
    if (url.pathname === '/mock-image.svg') {response.writeHead(200, {'Content-Type': 'image/svg+xml'});response.end('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="240"><rect width="640" height="240" fill="#edf7fa"/><text x="30" y="80" font-size="30">Aᵀ = −A</text></svg>');return;}
    const file = path.resolve(root, '.' + decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname));
    if (!file.startsWith(root + path.sep) || !existsSync(file)) {response.writeHead(404);response.end();return;}
    response.writeHead(200, {'Content-Type': mime[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store'});response.end(readFileSync(file));
  });
  await new Promise((resolve, reject) => {server.once('error', reject);server.listen(0, '127.0.0.1', resolve);});
  const url = `http://127.0.0.1:${server.address().port}`, profile = mkdtempSync('/tmp/study-v19-word-profile-');
  let context;
  try {
    context = await chromium.launchPersistentContext(profile, {headless: true, executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', args: ['--no-sandbox', '--disable-dev-shm-usage'], viewport: {width: 375, height: 844}, timezoneId: 'America/Los_Angeles', isMobile: true, hasTouch: true, serviceWorkers: 'block'});
    const config = {fixedTime, localToday, imageUrl: url + '/mock-image.svg', concepts, legacyTag};
    await context.addInitScript({content: `(${baseMockSource})(${JSON.stringify(config)});(${extendMock.toString()})(${JSON.stringify({longMeaning})});`});
    await context.route('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.1', route => route.fulfill({status: 200, contentType: 'text/javascript', body: '/* mocked Supabase */'}));
    await context.route('https://cdn.jsdelivr.net/npm/mathjax@3.2.2/es5/**', async route => {
      const relative = new URL(route.request().url()).pathname.split('/es5/')[1], file = path.resolve(mathDir, relative);
      if (!file.startsWith(path.resolve(mathDir) + path.sep) || !existsSync(file)) {warnings.push(relative);await route.fulfill({status: 404, body: ''});return;}
      await route.fulfill({status: 200, contentType: mime[path.extname(file)] || 'application/octet-stream', body: readFileSync(file)});
    });
    await context.route('**/*.supabase.co/**', route => {errors.push('Unexpected production Supabase request');return route.abort();});
    const newPage = async () => {const page = await context.newPage();page.on('pageerror', error => errors.push(error.message));await page.goto(url);await page.locator('#mainApp').waitFor({state: 'visible'});await page.locator('[data-go="words"]').last().click();await page.locator('#wordFilter').selectOption('all');await page.locator('#wordList [data-word-edit]').first().waitFor();return page;};
    const page = await newPage();
    const rowIds = () => page.locator('#wordList [data-word-select]').evaluateAll(nodes => nodes.map(node => node.dataset.wordSelect));
    const wordById = id => page.evaluate(id => window.__mock.tables.words.find(row => row.id === id), id);
    const openEdit = async id => {await page.locator('#wordSearch').fill(id === 'word-special' ? 'matrix' : '');await page.locator('[data-word-edit="' + id + '"]').click();await page.locator('#wordEditModal').waitFor({state: 'visible'});};

    const collectFiltered = async () => {
      const ids = [];
      while (true) {ids.push(...await rowIds());if (await page.locator('#wordNextPage').isDisabled()) break;await page.locator('#wordNextPage').click();}
      while (!await page.locator('#wordPreviousPage').isDisabled()) await page.locator('#wordPreviousPage').click();
      return ids;
    };
    const initial = await page.evaluate(() => window.__mock.tables.words);
    assert.equal((await rowIds()).length, 20);
    assert.ok((await page.locator('#wordPageLabel').textContent()).includes('1'));
    for (const [filter, expected] of [
      ['all', initial], ['due', initial.filter(row => row.next_review && row.next_review <= localToday)],
      ['new', initial.filter(row => Number(row.reviews || 0) === 0)],
      ['unknown', initial.filter(row => !['fuzzy','know'].includes(row.last_grade))],
      ['fuzzy', initial.filter(row => row.last_grade==='fuzzy' || (row.last_grade==='know' && Number(row.reviews)<3))],
      ['known', initial.filter(row => row.last_grade==='know' && Number(row.reviews)>=3)],
      ['mastered', []]
    ]) {
      await page.locator('#wordFilter').selectOption(filter);
      const actual = await collectFiltered();
      assert.equal(new Set(actual).size, actual.length, 'no duplicate words across pages');
      assert.deepEqual(actual.toSorted(), expected.map(row => row.id).toSorted(), filter + ' filter must cover the complete owner library, including rows after the old 100-row limit');
    }
    await page.locator('#wordFilter').selectOption('all');
    await page.locator('#wordSearch').fill('  MaTRIX  ');
    assert.deepEqual(await rowIds(), ['word-special']);
    await page.locator('#wordSearch').fill('线性代数');
    const meaningSearch = await collectFiltered();
    assert.deepEqual(meaningSearch.toSorted(), initial.filter(row => row.meaning.includes('线性代数')).map(row => row.id).toSorted());
    await page.locator('#wordSearch').fill('does-not-exist');
    assert.equal((await rowIds()).length, 0);
    assert.ok((await page.locator('#wordList').textContent()).trim());
    await page.locator('#wordSearch').fill('');
    await page.locator('#wordSort').selectOption('alpha');
    const alpha = await collectFiltered();
    const expectedAlpha = initial.toSorted((a, b) => a.word.trim().toLowerCase().localeCompare(b.word.trim().toLowerCase()) || a.id.localeCompare(b.id)).map(row => row.id);
    assert.deepEqual(alpha, expectedAlpha);
    assert.equal(await page.evaluate(() => window.__mock.writes.length), 0);
    assert.equal(await page.evaluate(() => hasUnsavedChanges()), false, 'search/filter/pagination must not leave a permanent PWA edit flag');
    assert.ok(initial.some(row => row.stage === 5 && row.reviews > 0), 'fixture includes genuinely mastered words at the current final review stage');
    checkpoints.push('125 条词库搜索英文/中文、全部、到期、新词及四档掌握程度筛选、排序及分页覆盖旧 100 条上限，普通输入不制造未保存状态');

    const beforeEdit = await wordById('word-special');
    await openEdit('word-special');
    assert.equal(await page.locator('#wordEditWord').inputValue(), beforeEdit.word);
    assert.equal(await page.locator('#wordEditMeaning').inputValue(), beforeEdit.meaning);
    const editedWord = 'Matrix-edit', editedMeaning = '矩阵：$A^T=-A$\n保留 <script>window.__pwned=2</script> α₂';
    await page.locator('#wordEditWord').fill('  ' + editedWord + '  ');
    await page.locator('#wordEditMeaning').fill('  ' + editedMeaning + '  ');
    await page.locator('#wordEditSave').click();
    await page.waitForFunction(word => window.__mock.tables.words.find(row => row.id === 'word-special').word === word, editedWord);
    await page.locator('#wordEditModal').waitFor({state: 'hidden'});
    const afterEdit = await wordById('word-special');
    assert.equal(afterEdit.meaning, editedMeaning);
    for (const field of ['stage', 'reviews', 'next_review', 'last_grade', 'created_at']) assert.equal(afterEdit[field], beforeEdit[field], 'editing vocabulary must preserve review fields');
    await page.locator('#wordSearch').fill(editedWord);
    await page.evaluate(() => mathQueue);
    assert.equal(await page.locator('#wordList mjx-container').count(), 1);
    assert.equal(await page.locator('#wordList script').count(), 0);
    assert.equal(await page.evaluate(() => window.__pwned), undefined);
    assert.ok((await page.locator('#wordList').textContent()).includes('<script>window.__pwned=2</script>'));
    checkpoints.push('编辑英文/释义遵循 trim，复习字段不变，保存后 MathJax 动态排版且 HTML 字样不执行');

    await page.locator('[data-word-edit="word-special"]').click();
    await page.locator('#wordEditWord').fill(' alpha ');
    const writesBeforeDuplicate = await page.evaluate(() => window.__mock.writes.filter(write => write.table === 'words' && write.operation === 'update').length);
    await page.locator('#wordEditSave').click();
    await page.waitForFunction(() => document.getElementById('wordEditMessage').textContent.trim());
    assert.equal(await page.locator('#wordEditModal').isVisible(), true);
    assert.equal((await wordById('word-special')).word, editedWord);
    assert.equal(await page.evaluate(() => window.__mock.writes.filter(write => write.table === 'words' && write.operation === 'update').length), writesBeforeDuplicate);
    await page.locator('#wordEditWord').fill('matrix-failed');
    await page.evaluate(() => {window.__mock.failNext = {table: 'words', operation: 'update'};});
    await page.locator('#wordEditSave').click();
    await page.waitForFunction(() => window.__mock.failNext === null);
    assert.equal(await page.locator('#wordEditWord').inputValue(), 'matrix-failed');
    assert.equal((await wordById('word-special')).word, editedWord);
    assert.equal(await page.evaluate(() => hasUnsavedChanges()), true);
    await page.evaluate(() => loadAll());
    assert.equal(await page.locator('#wordEditWord').inputValue(), 'matrix-failed');
    await page.locator('#wordEditCancel').click();
    assert.equal(await page.evaluate(() => hasUnsavedChanges()), false);
    checkpoints.push('重名编辑无写入；保存失败与云同步保留编辑草稿，主动取消后解除 PWA 编辑保护');

    await page.locator('#wordSearch').fill(editedWord);
    await page.locator('[data-word-delete="word-special"]').click();
    await page.locator('#wordActionModal').waitFor({state: 'visible'});
    const countBeforeDelete = await page.evaluate(() => window.__mock.tables.words.length);
    assert.equal(await page.evaluate(() => window.__mock.tables.words.length), countBeforeDelete, 'deletion preview never deletes');
    await page.locator('#wordActionCancel').click();
    assert.ok(await wordById('word-special'));
    await page.locator('[data-word-reset="word-special"]').click();
    const activityBeforeReset = await page.evaluate(() => window.__mock.tables.learning_activity.length);
    await page.locator('#wordActionConfirm').click();
    await page.locator('#wordActionModal').waitFor({state: 'hidden'});
    const reset = await wordById('word-special');
    assert.equal(reset.stage, 0);assert.equal(reset.reviews, 0);assert.equal(reset.last_grade, null);assert.equal(reset.next_review, localToday);
    assert.equal(await page.evaluate(() => window.__mock.tables.learning_activity.length), activityBeforeReset, 'resetting schedule must not count as a completed review');
    await page.locator('[data-word-delete="word-special"]').click();
    await page.locator('#wordActionConfirm').click();
    await page.locator('#wordActionModal').waitFor({state: 'hidden'});
    assert.equal(await wordById('word-special'), undefined);
    const ownerMutations = await page.evaluate(() => window.__mock.writes.filter(write => write.table === 'words' && ['update', 'delete'].includes(write.operation)));
    assert.ok(ownerMutations.every(write => write.filters.some(([, key, value]) => key === 'user_id' && value === 'user-1')));
    checkpoints.push('单词删除/重置先明确确认，取消不删；重置复习计划不制造打卡复习记录，写入均带 owner 约束');

    await page.locator('#wordSearch').fill('');
    await page.locator('#wordSort').selectOption('newest');
    const selectedFirst = (await rowIds()).filter(id => id !== 'word-duplicate').slice(0, 2);
    for (const id of selectedFirst) await page.locator('[data-word-select="' + id + '"]').check();
    await page.locator('#wordNextPage').click();
    const selectedSecond = (await rowIds())[0];
    await page.locator('[data-word-select="' + selectedSecond + '"]').check();
    await page.locator('#wordBatchDelete').click();
    await page.locator('#wordActionModal').waitFor({state: 'visible'});
    assert.equal(await page.locator('#wordActionPreview').locator('.word-action-item').count(), 3);
    await page.locator('#wordActionCancel').click();
    for (const id of [...selectedFirst, selectedSecond]) assert.ok(await wordById(id));
    await page.evaluate(id => {window.__mock.failWordId = id;}, selectedSecond);
    await page.locator('#wordBatchDelete').click();
    await page.locator('#wordActionConfirm').click();
    await page.waitForFunction(() => window.__mock.failWordId === null);
    await page.waitForFunction(ids => ids.every(id => !window.__mock.tables.words.some(row => row.id === id)), selectedFirst);
    assert.ok(await wordById(selectedSecond), 'failed member remains in the library');
    assert.ok((await page.locator('#wordActionMessage').textContent()).trim() || (await page.locator('#wordManageMessage').textContent()).trim(), 'partial failure must be visible');
    if (await page.locator('#wordActionModal').isVisible()) await page.locator('#wordActionCancel').click();
    await page.locator('#wordClearSelection').click();
    checkpoints.push('跨页批量选择与明确预览支持取消；部分删除失败只保留失败项，反馈可见，未选择单词不受影响');

    const untouchedBeforeReset = await wordById('word-0');
    const pageToReset = await rowIds();
    await page.locator('#wordSelectPage').click();
    assert.ok((await page.locator('#wordSelectedCount').textContent()).includes(String(pageToReset.length)));
    await page.locator('#wordSearch').fill('term-020');
    await page.locator('#wordBatchReset').click();
    assert.equal(await page.locator('#wordActionConfirm').isDisabled(), false, 'canceling a blocked partial batch must not leave a new confirmation disabled');
    assert.equal(await page.locator('#wordActionPreview .word-action-item').count(), pageToReset.length, 'filtering after explicit selection must not silently expand or shrink the batch');
    const beforeBatchResetActivity = await page.evaluate(() => window.__mock.tables.learning_activity.length);
    await page.locator('#wordActionConfirm').click();
    await page.locator('#wordActionModal').waitFor({state: 'hidden'});
    for (const id of pageToReset) {const word = await wordById(id);assert.equal(word.reviews, 0);assert.equal(word.stage, 0);assert.equal(word.next_review, localToday);}
    assert.deepEqual(await wordById('word-0'), untouchedBeforeReset);
    assert.equal(await page.evaluate(() => window.__mock.tables.learning_activity.length), beforeBatchResetActivity);
    await page.locator('#wordSearch').fill('');
    checkpoints.push('明确选择本页才批量重置，切换搜索不扩展目标，未选择数据与既有学习事件保持不变');

    await page.locator('#bulkWords').fill('alpha ||| 不应覆盖旧释义\nnovelword ||| 新单词释义');
    const alphaBeforeImport = await wordById('word-duplicate');
    await page.locator('#parseWords').click();
    await page.locator('#saveParsedWords').click();
    await page.waitForFunction(() => window.__mock.tables.words.some(row => row.word === 'novelword'));
    assert.deepEqual(await wordById('word-duplicate'), alphaBeforeImport);
    assert.equal(await page.evaluate(() => window.__mock.tables.words.filter(row => row.word.toLowerCase() === 'alpha').length), 1);
    assert.equal(await page.evaluate(() => window.__mock.tables.words.filter(row => row.word === 'novelword').length), 1);
    checkpoints.push('AI 单词批量导入继续可用，大小写重名跳过且不覆盖原释义');

    const uncertainPage = await newPage();
    await uncertainPage.locator('#wordSearch').fill('matrix');
    await uncertainPage.locator('[data-word-delete="word-special"]').click();
    await uncertainPage.evaluate(() => {window.__mock.commitThenError = {operation: 'delete'};});
    await uncertainPage.locator('#wordActionConfirm').click();
    await uncertainPage.waitForFunction(() => !window.__mock.tables.words.some(row => row.id === 'word-special'));
    await uncertainPage.waitForFunction(() => /未确认|无法确认|核对|可能/.test(document.getElementById('wordActionMessage').textContent));
    assert.equal(await uncertainPage.locator('#wordActionModal').isVisible(), true);
    assert.equal(await uncertainPage.locator('#wordActionConfirm').isDisabled(), true, 'uncertain committed mutations require a fresh preview before any retry');
    assert.ok(!(await uncertainPage.locator('#wordActionMessage').textContent()).includes('未完成的内容仍保留'), 'a lost mutation response must not promise that the database still contains the record');
    await uncertainPage.locator('#wordActionCancel').click();
    await uncertainPage.evaluate(() => loadAll());
    await uncertainPage.locator('#wordSearch').fill('ALPHA');
    await uncertainPage.locator('[data-word-reset="word-duplicate"]').click();
    assert.equal(await uncertainPage.locator('#wordActionConfirm').isDisabled(), false, 'a fresh action must recover from a blocked uncertain response');
    await uncertainPage.locator('#wordActionCancel').click();
    await uncertainPage.close();
    checkpoints.push('数据库已提交但响应丢失时仅报告未确认并要求核对，不虚称原数据保留；取消后新预览恢复可确认');

    const asyncPage = await newPage();
    await asyncPage.locator('#wordSearch').fill('matrix');
    await asyncPage.locator('[data-word-edit="word-special"]').click();
    await asyncPage.locator('#wordEditWord').fill('matrix-submitted');
    await asyncPage.evaluate(() => {window.__mock.pause = {table: 'words', operation: 'update'};});
    await asyncPage.locator('#wordEditSave').click();
    await asyncPage.waitForFunction(() => window.__mock.pause?.started);
    assert.equal(await asyncPage.locator('#wordEditSave').isDisabled(), true);
    await asyncPage.locator('#wordEditWord').fill('matrix-new-draft');
    await asyncPage.locator('#wordEditMeaning').fill('请求期间继续写的新释义 α₂');
    await asyncPage.evaluate(() => window.__mock.pause.release());
    await asyncPage.waitForFunction(() => !window.__mock.pause && !document.getElementById('wordEditSave').disabled);
    assert.equal(await asyncPage.evaluate(() => window.__mock.tables.words.find(row => row.id === 'word-special').word), 'matrix-submitted');
    assert.equal(await asyncPage.locator('#wordEditWord').inputValue(), 'matrix-new-draft');
    assert.equal(await asyncPage.locator('#wordEditMeaning').inputValue(), '请求期间继续写的新释义 α₂');
    assert.equal(await asyncPage.evaluate(() => hasUnsavedChanges()), true);
    await asyncPage.evaluate(() => loadAll());
    assert.equal(await asyncPage.locator('#wordEditWord').inputValue(), 'matrix-new-draft');
    await asyncPage.locator('#wordEditCancel').click();
    assert.equal(await asyncPage.evaluate(() => hasUnsavedChanges()), false);
    await asyncPage.locator('#wordSearch').fill('matrix-submitted');
    await asyncPage.locator('[data-word-edit="word-special"]').click();
    await asyncPage.locator('#wordEditWord').fill('old-account-request');
    await asyncPage.evaluate(() => {window.__mock.pause = {table: 'words', operation: 'update'};});
    await asyncPage.locator('#wordEditSave').click();
    await asyncPage.waitForFunction(() => window.__mock.pause?.started);
    await asyncPage.evaluate(async () => {
      window.__mock.tables.words.push({id: 'word-user-2', user_id: 'user-2', word: 'newaccount', meaning: '新账号词库', created_at: new Date().toISOString(), next_review: '2026-10-15', stage: 0, reviews: 0});
      await window.__mock.switchAccount('user-2');
    });
    await asyncPage.waitForFunction(() => document.getElementById('userEmail').textContent.includes('user-2'));
    await asyncPage.evaluate(() => window.__mock.pause.release());
    await asyncPage.waitForFunction(() => !window.__mock.pause);
    await asyncPage.locator('[data-go="words"]').last().click();
    assert.equal(await asyncPage.locator('#wordEditModal').isVisible(), false);
    assert.deepEqual(await asyncPage.locator('#wordList [data-word-select]').evaluateAll(nodes => nodes.map(node => node.dataset.wordSelect)), ['word-user-2']);
    assert.ok(!(await asyncPage.locator('#wordList').textContent()).includes('old-account-request'));
    assert.equal(await asyncPage.evaluate(() => hasUnsavedChanges()), false);
    await asyncPage.close();
    checkpoints.push('保存中新增单词编辑保持 dirty 且云同步不覆盖；切换账号后的迟返回不回写新账号界面');

    const updatePage = await context.newPage();
    updatePage.on('pageerror', error => errors.push(error.message));
    await updatePage.addInitScript(() => {
      const worker = new EventTarget();worker.controller = {};worker.register = async () => ({update: async () => {}});
      Object.defineProperty(navigator, 'serviceWorker', {configurable: true, value: worker});
      window.__emitWorkerUpdate = () => worker.dispatchEvent(new Event('controllerchange'));
    });
    let navigations = 0;
    updatePage.on('framenavigated', frame => {if (!frame.parentFrame()) navigations++;});
    await updatePage.goto(url);await updatePage.locator('#mainApp').waitFor({state: 'visible'});
    await updatePage.locator('[data-go="words"]').last().click();
    await updatePage.locator('#wordFilter').selectOption('all');
    await updatePage.locator('#wordSearch').fill('matrix');
    await updatePage.locator('[data-word-edit="word-special"]').click();
    await updatePage.locator('#wordEditWord').fill('matrix-pwa-draft');
    const beforeUpdate = navigations;
    await updatePage.evaluate(() => window.__emitWorkerUpdate());await updatePage.waitForTimeout(250);
    assert.equal(navigations, beforeUpdate);
    assert.equal(await updatePage.locator('#wordEditWord').inputValue(), 'matrix-pwa-draft');
    const refreshed = updatePage.waitForEvent('framenavigated', {predicate: frame => !frame.parentFrame()});
    await updatePage.locator('#wordEditSave').click();await refreshed;
    await updatePage.locator('#mainApp').waitFor({state: 'visible'});
    assert.ok(navigations > beforeUpdate);
    await updatePage.close();
    checkpoints.push('待更新 PWA 保留未保存单词编辑，保存完成后解除保护并自动刷新');

    const visualPage = await newPage();
    await visualPage.setViewportSize({width: 375, height: 390});
    await visualPage.evaluate(() => WordManager.openEdit('word-0'));
    assert.equal(await visualPage.locator('#wordEditModal .sheet').evaluate(node => node.scrollTop), 0);
    await visualPage.locator('#wordEditCancel').focus();
    await visualPage.keyboard.press('Shift+Tab');
    assert.equal(await visualPage.evaluate(() => document.activeElement.id), 'wordEditSave');
    await visualPage.keyboard.press('Tab');
    assert.equal(await visualPage.evaluate(() => document.activeElement.id), 'wordEditCancel');
    await visualPage.locator('#wordEditModal .sheet').evaluate(node => {node.scrollTop = node.scrollHeight;});
    assert.ok(await visualPage.locator('#wordEditModal .sheet').evaluate(node => node.scrollTop > 0), 'short-landscape edit dialog genuinely scrolls');
    await visualPage.keyboard.press('Escape');
    assert.equal(await visualPage.locator('#wordEditModal').isVisible(), false);
    await visualPage.evaluate(() => WordManager.openEdit('word-0'));
    assert.equal(await visualPage.locator('#wordEditModal .sheet').evaluate(node => node.scrollTop), 0, 'reopening an edit dialog resets its previous scroll position');
    await visualPage.keyboard.press('Escape');
    await visualPage.evaluate(() => WordManager.requestDelete(['word-0']));
    assert.equal(await visualPage.locator('#wordActionModal .sheet').evaluate(node => node.scrollTop), 0);
    await visualPage.locator('#wordActionCancel').focus();
    await visualPage.keyboard.press('Shift+Tab');
    assert.equal(await visualPage.evaluate(() => document.activeElement.id), 'wordActionConfirm');
    await visualPage.keyboard.press('Tab');
    assert.equal(await visualPage.evaluate(() => document.activeElement.id), 'wordActionCancel');
    await visualPage.locator('#wordActionModal .sheet').evaluate(node => {node.scrollTop = node.scrollHeight;});
    assert.ok(await visualPage.locator('#wordActionModal .sheet').evaluate(node => node.scrollTop > 0), 'short-landscape confirmation dialog genuinely scrolls');
    await visualPage.keyboard.press('Escape');
    assert.equal(await visualPage.locator('#wordActionModal').isVisible(), false);
    await visualPage.evaluate(() => WordManager.requestDelete(['word-0']));
    assert.equal(await visualPage.locator('#wordActionModal .sheet').evaluate(node => node.scrollTop), 0, 'reopening a confirmation dialog resets its previous scroll position');
    await visualPage.keyboard.press('Escape');
    checkpoints.push('单词编辑/操作弹窗循环键盘焦点、ESC 取消及横屏复用滚动复位正常');
    const views = [{width: 320, height: 844}, {width: 375, height: 844}, {width: 430, height: 932}, {width: 768, height: 1024}, {width: 1024, height: 1366}, {width: 844, height: 390}, {width: 1024, height: 768}];
    const capture = async (name, size, {fullPage = false} = {}) => {const file = path.join(screenshotDir, `${name}-${size.width}x${size.height}.png`);await visualPage.screenshot({path: file, fullPage});screenshots.push(file);};
    const noOverflow = async label => {
      const result = await visualPage.evaluate(() => ({width: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth}));
      assert.ok(result.scroll <= result.width + 1, label + ' page overflows: ' + JSON.stringify(result));
    };
    const noBottomOverlap = async selector => {
      await visualPage.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
      const result = await visualPage.evaluate(selector => ({card: [...document.querySelectorAll(selector)].at(-1).getBoundingClientRect().bottom, nav: document.getElementById('bottomNav').getBoundingClientRect().top}), selector);
      assert.ok(result.card <= result.nav + 1, selector + ' last card behind navigation: ' + JSON.stringify(result));
    };
    for (const size of views) {
      await visualPage.setViewportSize(size);
      await visualPage.evaluate(() => {go('home');scrollTo(0, 0);});
      await noOverflow('home ' + size.width);
      const controls = await visualPage.evaluate(() => {
        const ids = ['saveCheckin', 'timerStart', 'timerPause', 'timerReset'];
        return [...ids.map(id => document.getElementById(id)), ...document.querySelectorAll('#bottomNav button')].map(node => ({id: node.id || node.dataset.go, height: node.getBoundingClientRect().height}));
      });
      assert.ok(controls.every(control => control.height >= 44), 'global primary controls and bottom navigation require 44px touch targets');
      await capture('home-v19-word', size, {fullPage: true});
      await noBottomOverlap('#home > .card');

      await visualPage.locator('[data-go="words"]').last().click();
      await visualPage.locator('#wordFilter').selectOption('all');
      await visualPage.locator('#wordSort').selectOption('alpha');
      await visualPage.locator('#wordSearch').fill('');
      await visualPage.evaluate(() => {
        const long = cache.words.find(row => row.id === 'word-0');
        cache.words = [long, ...cache.words.filter(row => row.id !== 'word-0')];
        renderWords();document.querySelector('.word-legacy-review').open = true;document.querySelector('#wordReview details').open = true;
      });
      await visualPage.evaluate(() => mathQueue);
      await noOverflow('words ' + size.width);
      const reviewMath = await visualPage.evaluate(() => {
        const rect = node => {const r = node.getBoundingClientRect();return {left: r.left, right: r.right, top: r.top, bottom: r.bottom};};
        const root = document.getElementById('wordReview'), card = root.closest('.card');
        const tall = MathJax.startup.document.getMathItemsWithin(root).find(item => item.math.includes('y_j^{-2}'));
        return {root: rect(root), card: rect(card), count: root.querySelectorAll('mjx-container').length, scrollable: [...root.querySelectorAll('mjx-container')].every(node => ['auto', 'scroll'].includes(getComputedStyle(node).overflowX)), tall: tall ? {container: rect(tall.typesetRoot), svg: rect(tall.typesetRoot.querySelector('svg'))} : null};
      });
      assert.equal(reviewMath.count, 3, 'today review must dynamically typeset tall/long inline and display formulas');
      assert.ok(reviewMath.scrollable && reviewMath.root.left >= reviewMath.card.left - 1 && reviewMath.root.right <= reviewMath.card.right + 1);
      assert.ok(reviewMath.tall && reviewMath.tall.svg.bottom - reviewMath.tall.svg.top > 32, 'today review fixture exercises a genuinely tall nested fraction');
      assert.ok(reviewMath.tall.svg.top >= reviewMath.tall.container.top - 2 && reviewMath.tall.svg.bottom <= reviewMath.tall.container.bottom + 2, 'today review high fractions must not be vertically clipped');
      assert.equal(await visualPage.locator('#wordReview script').count(), 0);
      const wordLayout = await visualPage.evaluate(() => {
        const root = document.getElementById('wordList'), bounds = root.getBoundingClientRect();
        const rows = [...root.querySelectorAll('.word-library-row')];
        const long = rows.find(row => row.textContent.includes('antidisestablishmentarianism'));
        const rect = node => {const r = node.getBoundingClientRect();return {left: r.left, right: r.right, height: r.height};};
        const meaning = long.querySelector('.word-library-meaning');
        const formulaNodes = [...meaning.querySelectorAll('mjx-container')];
        return {bounds: rect(root), rows: rows.map(rect), meaningSize: parseFloat(getComputedStyle(meaning).fontSize), termSize: parseFloat(getComputedStyle(long.querySelector('.word-library-term')).fontSize), color: getComputedStyle(meaning).color, formulaCount: formulaNodes.length, formulasLocal: formulaNodes.every(node => ['auto', 'scroll'].includes(getComputedStyle(node).overflowX)), touch: [...root.querySelectorAll('button')].map(node => node.getBoundingClientRect().height)};
      });
      assert.ok(wordLayout.rows.every(row => row.left >= wordLayout.bounds.left - 1 && row.right <= wordLayout.bounds.right + 1));
      assert.ok(wordLayout.meaningSize >= 16 && wordLayout.termSize >= 18);
      assert.equal(wordLayout.formulaCount, 3);
      assert.ok(wordLayout.formulasLocal, 'long word-meaning formulas require local scrolling');
      assert.ok(wordLayout.touch.every(height => height >= 44));
      assert.ok(contrastRatio(wordLayout.color, 'rgb(255, 255, 255)') >= 4.5, 'word meaning text must retain accessible contrast on its white card');
      assert.equal(await visualPage.evaluate(() => window.__pwned), undefined);
      await visualPage.evaluate(() => scrollTo(0, document.getElementById('wordReview').closest('.card').getBoundingClientRect().top + scrollY - 12));
      await capture('word-review-v19', size);
      await visualPage.evaluate(() => scrollTo(0, document.querySelector('.word-library-card').getBoundingClientRect().top + scrollY - 12));
      await capture('words-v19', size);
      await noBottomOverlap('#words > .card');

      await visualPage.evaluate(() => WordManager.openEdit('word-0'));
      const editLayout = await visualPage.locator('#wordEditModal .sheet').evaluate(node => ({left: node.getBoundingClientRect().left, right: node.getBoundingClientRect().right, viewport: innerWidth, client: node.clientWidth, scroll: node.scrollWidth, textareaSize: parseFloat(getComputedStyle(document.getElementById('wordEditMeaning')).fontSize)}));
      assert.ok(editLayout.left >= -1 && editLayout.right <= editLayout.viewport + 1 && editLayout.scroll <= editLayout.client + 1 && editLayout.textareaSize >= 16, 'word editor must fit every device width');
      assert.equal(await visualPage.locator('#wordEditMeaning').inputValue(), longMeaning);
      await capture('word-edit-v19', size);
      await visualPage.locator('#wordEditCancel').click();
      await visualPage.evaluate(() => WordManager.requestDelete(['word-0', 'word-duplicate']));
      await visualPage.evaluate(() => mathQueue);
      const actionLayout = await visualPage.locator('#wordActionModal .sheet').evaluate(node => ({left: node.getBoundingClientRect().left, right: node.getBoundingClientRect().right, viewport: innerWidth, client: node.clientWidth, scroll: node.scrollWidth}));
      assert.ok(actionLayout.left >= -1 && actionLayout.right <= actionLayout.viewport + 1 && actionLayout.scroll <= actionLayout.client + 1, 'confirmation preview long source must stay within its sheet');
      assert.equal(await visualPage.locator('#wordActionPreview mjx-container').count(), 3);
      assert.equal(await visualPage.locator('#wordActionPreview script').count(), 0);
      await capture('word-action-v19', size);
      await visualPage.locator('#wordActionCancel').click();

      await visualPage.evaluate(async body => {Object.assign(window.__mock.tables.mistakes[0], {wrong_method: body, correct_method: body, error_note: body});await loadAll();await openDetail('mistake-1');await mathQueue;}, longMeaning);
      await noOverflow('detail ' + size.width);
      assert.equal(await visualPage.locator('#detailTags .tag').count(), 3);
      assert.equal(await visualPage.locator('#detailTags mjx-container').count(), 2);
      assert.equal(await visualPage.locator('#wrongMethodPreview mjx-container').count(), 3);
      await visualPage.evaluate(() => scrollTo(0, document.getElementById('detailTagsHeading').getBoundingClientRect().top + scrollY - 18));
      await capture('detail-v19-word', size);
      await noBottomOverlap('#mistakeDetail .card');
      checkpoints.push(`${size.width}×${size.height} 首页/词库/今日复习/单词弹窗/错题详情统一视觉，长公式局部滚动且高分式完整，44px触控与底部导航通过`);
    }
    await visualPage.setViewportSize({width: 320, height: 844});
    await visualPage.locator('[data-go="words"]').last().click();
    await visualPage.locator('#wordSearch').fill('antidisestablishmentarianism');
    const large = await visualPage.addStyleTag({content: '.word-library-term{font-size:26.25px}.word-library-meaning{font-size:20px}.word-library-actions button{font-size:16.25px}input,select,textarea{font-size:20px}'});
    await noOverflow('large-text words at 320px');
    await visualPage.evaluate(() => scrollTo(0, document.querySelector('.word-library-card').getBoundingClientRect().top + scrollY - 12));
    await capture('words-v19-large-text', {width: 320, height: 844});
    await large.evaluate(node => node.remove());
    await visualPage.emulateMedia({reducedMotion: 'reduce'});
    const motion = await visualPage.locator('#words button,#bottomNav button').evaluateAll(nodes => nodes.map(node => ({transition: getComputedStyle(node).transitionDuration, animation: getComputedStyle(node).animationName})));
    assert.ok(motion.every(item => item.transition === '0s' && item.animation === 'none'));
    await visualPage.emulateMedia({reducedMotion: 'no-preference'});
    checkpoints.push('320px 大字号词库仍可读且不溢出，全局交互尊重 prefers-reduced-motion');
    await visualPage.close();

    assert.deepEqual(errors, [], 'No uncaught errors or production requests');
    assert.deepEqual(warnings, [], 'All real MathJax assets available');
    console.log(JSON.stringify({passed: checkpoints.length, checkpoints, screenshots}, null, 2));
  } finally {
    if (context) await context.close();
    await new Promise(resolve => server.close(resolve));rmSync(profile, {recursive: true, force: true});
  }
}

main().catch(error => {console.error(error);process.exitCode = 1;});
