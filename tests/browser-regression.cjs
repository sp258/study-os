// Optional browser checks: requires Playwright and a local MathJax 3 es5 directory.
// MATHJAX_ASSET_DIR=/path/to/mathjax/es5 node tests/browser-regression.cjs
// All Supabase calls are mocked. No production credentials or records are used.
const assert = require('node:assert/strict');
const {existsSync, readFileSync, mkdirSync, mkdtempSync, rmSync} = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const {chromium} = require('playwright');

const root = path.resolve(__dirname, '..');
const mathDir = process.env.MATHJAX_ASSET_DIR || '/tmp/study-mathjax';
const screenshotDir = process.env.SCREENSHOT_DIR || path.join(os.tmpdir(), 'study-os-screenshots');
const mimeTypes = {'.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json'};
const original = ' \u00a0α β θ ∑ ∫ ≤ ≥ ≠ ∞ x₂ x² 𝛼 𝑥 🧮 e\u0301 中文“标点” <script>window.__pwned=1</script> & <b>字面文本</b> &lt; &amp; &#945;\r\n$\\alpha_i + x^2$\r\n$$\r\n\\frac{1}{2} \\leq x\r\n$$\r\n\\\\(双反斜线原文\\\\)\r\n\t ';
// Short concepts belong in chips. Stress formulas and analysis belong in bodies.
const visualFormula = Array.from({length: 48}, (_, index) => `x_{${index + 1}}`).join(' + ');
const visualTallFormula = '\\frac{\\sqrt{\\frac{1+x_i^2}{1-y_j^{-2}}}}{\\sum_{k=1}^{n} z_k^3}+\\sqrt[3]{\\frac{a^2+b^2}{c_1^4}}';
const visualParagraph = '先核对每一步变形的条件，再比较符号、定义域与运算顺序。保留中文标点，观察等价关系是否成立，并把容易混淆的步骤写清楚。';
const conceptTags = ['反对称矩阵性质 $A^T=-A$', '伴随矩阵性质 $AA^*=|A|E$', '乘积矩阵求逆', '转置性质', '矩阵求逆', '反对称矩阵', '伴随矩阵'];
const legacyTag = '逆矩阵与转置的关系 错误方式 ||| 将 $A^TA=|A|E$ 处理……\n正确方式 ||| 应逐步核对定义与等式。\n错误位置说明 ||| 原图第二行 <b>保留字面原文</b>。';
const visualTags = [...conceptTags, legacyTag, `这段旧版知识点实际上是一段说明：${visualParagraph.repeat(3)}`, `$${visualFormula}$`];
const visualBody = `错误出现在第二步：把局部规则直接应用到了整个式子。\n${visualParagraph.repeat(12)}\n高分式与上下标 $${visualTallFormula}$\n行内长公式 $${visualFormula}$\n独立长公式：\n$$${visualFormula}$$\n字面文本 <b>保留原文</b> & 中文“标点”。`;
const visualCorrect = `先列出条件，再逐行检查推导。\n${visualParagraph.repeat(12)}\n$${visualFormula}$\n$$${visualFormula}$$`;
const visualLocation = `原图第二行的符号变形需要重新检查。\n${visualParagraph.repeat(12)}\n$${visualFormula}$\n$$${visualFormula}$$`;

function contrastRatio(foreground, background) {
  const luminance = color => {
    const channels = color.match(/[\d.]+/g).slice(0, 3).map(value => {
      const channel = Number(value) / 255;
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    });
    return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
  };
  const values = [luminance(foreground), luminance(background)].sort((a, b) => a - b);
  return (values[1] + 0.05) / (values[0] + 0.05);
}

function mockSupabase({original, imageUrl}) {
  const clone = value => JSON.parse(JSON.stringify(value));
  const user = {id: 'user-1', email: 'student@example.test'};
  const tables = {
    study_sessions: [], daily_checkins: [], learning_activity: [],
    words: [{id: 'word-1', user_id: user.id, word: 'alpha', meaning: 'α：第一个；$x^2$', next_review: '2000-01-01', stage: 2, reviews: 3}],
    mistakes: [{id: 'mistake-1', user_id: user.id, subject: '高数', tags: ['极限', '$\\alpha_i$'], reason: '符号错误', note: '备注 <b>& α</b>', image_path: 'user-1/original.png', next_review: '2000-01-01', stage: 2, reviews: 3, wrong_method: original, correct_method: '$x^2$ 正确步骤\n$$\\int_0^1 x\\,dx$$', error_note: '第二行 α₂ \n$e^{-x}$'}],
    variant_attempts: [{id: 'variant-1', user_id: user.id, source_mistake_id: 'mistake-1', level: 2, question: '求 $\\int_0^1 x\\,dx$\n保留 <tag> & 中文', answer: '$\\frac{1}{2}$', result: null}]
  };
  const writes = [], storageWrites = [];
  window.__mock = {tables, writes, storageWrites, user};
  const client = {
    auth: {
      getSession: async () => ({data: {session: {user}}}),
      onAuthStateChange() {},
      signInWithPassword: async () => ({error: null}),
      signUp: async () => ({error: null}),
      signOut: async () => ({error: null})
    },
    storage: {from: bucket => ({
      createSignedUrl: async () => ({data: {signedUrl: imageUrl}, error: null}),
      upload: async (filePath, file, options) => {
        storageWrites.push({bucket, path: filePath, file: {size: file.size, type: file.type}, options});
        return {data: {path: filePath}, error: null};
      },
      remove: async paths => { storageWrites.push({bucket, paths}); return {error: null}; }
    })},
    from(table) {
      let operation = 'select', payload, filters = [], single = false, executed, bounds;
      const execute = () => {
        if (executed) return executed;
        executed = (async () => {
          let data;
          if (operation !== 'select') writes.push({table, operation, payload: clone(payload), filters: clone(filters)});
          if (operation === 'insert') {
            data = (Array.isArray(payload) ? payload : [payload]).map((item, i) => ({id: `inserted-${table}-${tables[table].length + i}`, created_at: new Date().toISOString(), ...clone(item)}));
            tables[table].push(...data);
          } else {
            data = tables[table].filter(row => filters.every(([key, value]) => row[key] === value));
            if (operation === 'update') for (const row of data) Object.assign(row, clone(payload));
          }
          return {data: clone(single ? data[0] || null : data), error: null};
        })();
        return executed;
      };
      const builder = {
        select() { return builder; },
        insert(value) { operation = 'insert'; payload = value; return builder; },
        update(value) { operation = 'update'; payload = value; return builder; },
        eq(key, value) { filters.push([key, value]); return builder; },
        order() { return builder; },
        range(start, end) { bounds = [start, end]; return builder; },
        single() { single = true; return builder; },
        then(resolve, reject) { return execute().then(resolve, reject); }
      };
      return builder;
    }
  };
  window.STUDY_OS_CONFIG = {url:"https://fixture.supabase.co",key:"sb_publishable_mockclientonly"};
  window.supabase = {createClient: () => client};
}

async function main() {
  assert.ok(existsSync(path.join(mathDir, 'tex-svg.js')), `Set MATHJAX_ASSET_DIR to a local MathJax 3 es5 directory: ${mathDir}`);
  mkdirSync(screenshotDir, {recursive: true});
  const server = http.createServer((request, response) => {
    const url = new URL(request.url, 'http://localhost');
    if (url.pathname === '/mock-image.svg') {
      response.writeHead(200, {'Content-Type': 'image/svg+xml'});
      response.end('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="#eef1ff"/><text x="30" y="80" font-size="30">x² + 1 = 0</text></svg>');
      return;
    }
    if (url.pathname === '/pwa-setup.html') {
      response.writeHead(200, {'Content-Type': 'text/html'});
      response.end('<!doctype html><title>Isolated PWA test setup</title>');
      return;
    }
    const file = path.resolve(root, '.' + decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname));
    if (!file.startsWith(root + path.sep) || !existsSync(file)) { response.writeHead(404); response.end(); return; }
    response.writeHead(200, {'Content-Type': mimeTypes[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store'});
    response.end(readFileSync(file));
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const url = `http://127.0.0.1:${server.address().port}`;
  const errors = [], warnings = [], checkpoints = [];
  let browser, pwaContext;
  const routeExternalLibraries = async context => {
    await context.route('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.1', route => route.fulfill({status: 200, contentType: 'text/javascript', body: '/* mock Supabase installed before page startup */'}));
    await context.route('https://cdn.jsdelivr.net/npm/mathjax@3.2.2/es5/**', async route => {
      const relative = new URL(route.request().url()).pathname.split('/es5/')[1];
      const file = path.resolve(mathDir, relative);
      if (!file.startsWith(path.resolve(mathDir) + path.sep) || !existsSync(file)) {
        warnings.push(`Missing offline MathJax asset: ${relative}`);
        await route.fulfill({status: 404, body: ''});
        return;
      }
      await route.fulfill({status: 200, contentType: mimeTypes[path.extname(file)] || 'application/octet-stream', body: readFileSync(file)});
    });
  };
  const profileDir = mkdtempSync('/tmp/study-browser-profile-');
  try {
    const context = await chromium.launchPersistentContext(profileDir, {headless: true, executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', args: ['--no-sandbox', '--disable-dev-shm-usage'], viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true, serviceWorkers: 'block'});
    browser = context;
    await context.addInitScript(mockSupabase, {original, imageUrl: url + '/mock-image.svg'});
    await routeExternalLibraries(context);
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(url);
    await page.locator('#mainApp').waitFor({state: 'visible'});
    await page.locator('[data-go="mistakes"]').last().click();
    await page.getByRole('button', {name: '打开详情'}).first().click();
    await page.locator('#wrongMethodPreview mjx-container').first().waitFor();
    assert.equal(await page.locator('#wrongMethod').inputValue(), original.replace(/\r\n/g, '\n'));
    assert.equal(await page.locator('#wrongMethodPreview script').count(), 0);
    assert.equal(await page.evaluate(() => window.__pwned), undefined);
    assert.ok((await page.locator('#wrongMethodPreview').textContent()).includes('<script>window.__pwned=1</script>'));
    assert.ok((await page.locator('#wrongMethodPreview').textContent()).includes('&lt; &amp; &#945;'));
    assert.ok(await page.locator('#wrongMethodPreview mjx-container[display="true"]').count() >= 1);
    assert.ok(await page.locator('#detailTags mjx-container').count() >= 1);
    assert.ok(await page.locator('#variantList mjx-container').count() >= 1);
    checkpoints.push('真实 MathJax 排版行内/独立公式，标签与变式公式动态加载，HTML 字样安全展示');

    await page.locator('#saveDetail').click();
    await page.waitForFunction(() => window.__mock.writes.some(write => write.table === 'mistakes'));
    const savedOriginal = await page.evaluate(() => window.__mock.writes.find(write => write.table === 'mistakes').payload.wrong_method);
    assert.equal(savedOriginal, original, 'untouched textarea must preserve source CRLF and all original Unicode');
    checkpoints.push('从 Supabase 载入的 CRLF 原文在未编辑保存时保持完整');

    const body = '  α\u00a0x₂ <b>&文本</b>\n$$\n\\frac{1}{2} \\leq x\n$$\n  保留缩进  ';
    const correct = '先比较 $a < b$\n再算 ∫₀¹，保持中文标点。 ';
    const location = '第二行\n $\\theta_i$ \n\t ';
    await page.locator('#aiBackfillText').fill(`知识点 ||| 极限；  $\\alpha_i$\n错误方式 ||| ${body}\n正确方式 ||| ${correct}\n错误位置说明 ||| ${location}`);
    await page.locator('#applyAIBackfill').click();
    await page.waitForFunction(() => document.getElementById('aiBackfillText').value === '');
    const saved = await page.evaluate(() => window.__mock.tables.mistakes[0]);
    assert.equal(saved.wrong_method, body);
    assert.equal(saved.correct_method, correct);
    assert.equal(saved.error_note, location);
    assert.deepEqual(saved.tags, ['极限', '$\\alpha_i$']);
    assert.equal(await page.locator('#wrongMethod').inputValue(), body);
    await page.waitForFunction(() => document.querySelector('#wrongMethodPreview mjx-container[display="true"]'));
    checkpoints.push('ChatGPT 多行回填和尾空白原样保存，并立即重新排版');

    await page.locator('#wrongMethod').fill('$x^2$');
    await page.waitForFunction(() => document.querySelector('#wrongMethodPreview mjx-container') && !document.querySelector('#wrongMethodPreview mjx-container[display="true"]'));
    const latest = '$$\\int_0^1 x\\,dx$$\nα₂ <img src=x onerror="window.__pwned=2">';
    await page.locator('#wrongMethod').fill(latest);
    await page.waitForFunction(() => document.querySelector('#wrongMethodPreview mjx-container[display="true"]'));
    assert.equal(await page.locator('#wrongMethod').inputValue(), latest);
    assert.equal(await page.locator('#wrongMethodPreview img').count(), 0);
    assert.equal(await page.evaluate(() => window.__pwned), undefined);
    await page.locator('#saveDetail').click();
    await page.waitForFunction(text => window.__mock.tables.mistakes[0].wrong_method === text, latest);
    checkpoints.push('连续编辑动态重新排版，编辑值与数据库原文完整，注入内容不执行');

    await page.locator('#correctMethod').fill('$\\href{javascript:window.__pwned=3}{x}$');
    await page.evaluate(() => mathQueue);
    const unsafeLinks = await page.evaluate(() => [...document.querySelectorAll('#correctMethodPreview a')].filter(link => /^javascript:/i.test(link.getAttribute('href') || link.getAttributeNS('http://www.w3.org/1999/xlink', 'href') || '')).length);
    assert.equal(unsafeLinks, 0, 'MathJax ui/safe must remove javascript URLs');
    assert.equal(await page.evaluate(() => window.__pwned), undefined);
    checkpoints.push('MathJax safe 扩展过滤公式中的 javascript 链接');

    const backfillConcepts = ['反对称矩阵性质 $A^T=-A$', '伴随矩阵性质 $$AA^*=|A|E$$', '乘积矩阵求逆 \\( (AB)^{-1}=B^{-1}A^{-1} \\)', '转置性质 \\[\r\n(AB)^T=B^TA^T\\quad;\\rho\r\n\\]'];
    const conceptBackfill = `知识点 ||| ${backfillConcepts[0]}； ${backfillConcepts[1]}\r\n ${backfillConcepts[2]};\r\n ${backfillConcepts[3]}\r\n错误方式 ||| ${body}\r\n正确方式 ||| ${correct}\r\n错误位置说明 ||| ${location}`;
    await page.evaluate(raw => setRawEditor('aiBackfillText', raw), conceptBackfill);
    await page.locator('#applyAIBackfill').click();
    await page.waitForFunction(() => document.getElementById('aiBackfillText').value === '');
    await page.evaluate(() => mathQueue);
    const classifiedRow = await page.evaluate(() => window.__mock.tables.mistakes[0]);
    assert.deepEqual(classifiedRow.tags, backfillConcepts, 'semicolon/newline splitting must retain all four math delimiter forms intact');
    assert.equal(classifiedRow.wrong_method, body);
    assert.equal(classifiedRow.correct_method, correct);
    assert.equal(classifiedRow.error_note, location);
    assert.equal(await page.locator('#detailTags .tag').count(), 4);
    assert.equal(await page.locator('#detailTags mjx-container').count(), 4, 'newly classified tag formulas must typeset dynamically');
    assert.equal(await page.locator('#detailTagNotice').isVisible(), false);
    checkpoints.push('AI 知识点按分号/换行拆分，四类公式边界和 CRLF 原文完整，分析正文独立保存');

    const inlineWrong = '  将 $A^TA=|A|E$ 直接处理。\r\n需要核对前提。  ';
    const inlineCorrect = '先区分转置与伴随，再逐步计算。  ';
    const inlineLocation = '第二行 $A^T$ 旁的推导。\t ';
    const inlineBackfill = `知识点 ||| ${conceptTags[0]}；${conceptTags[1]} 错误方式 ||| ${inlineWrong}\r\n正确方式 ||| ${inlineCorrect}\r\n错误位置说明 ||| ${inlineLocation}`;
    await page.evaluate(raw => setRawEditor('aiBackfillText', raw), inlineBackfill);
    await page.locator('#applyAIBackfill').click();
    await page.waitForFunction(() => document.getElementById('aiBackfillText').value === '');
    const inlineRow = await page.evaluate(() => window.__mock.tables.mistakes[0]);
    assert.deepEqual(inlineRow.tags, conceptTags.slice(0, 2), 'an inline analysis header must end the knowledge field instead of becoming one giant tag');
    assert.equal(inlineRow.wrong_method, inlineWrong);
    assert.equal(inlineRow.correct_method, inlineCorrect);
    assert.equal(inlineRow.error_note, inlineLocation);
    assert.equal(await page.locator('#wrongMethod').inputValue(), inlineWrong.replace(/\r\n/g, '\n'));
    checkpoints.push('知识点串接错误/正确/位置字段时按明确标题归类，三个正文及其空白/CRLF 无损');

    for (const invalidSource of [
      `知识点 ||| ${visualParagraph.repeat(3)}\n错误方式 ||| 不应覆盖已有分析`,
      '知识点 ||| 极限\n错误方式 ||| 新输入包含 � 字符',
      '知识点 ||| 极限\n错误方式 ||| 新输入含孤立代理项 ' + String.fromCharCode(0xd800)
    ]) {
      const beforeRejected = await page.evaluate(() => ({row: JSON.stringify(window.__mock.tables.mistakes[0]), writes: window.__mock.writes.length, editors: ['wrongMethod', 'correctMethod', 'errorNote'].map(id => getRawEditor(id))}));
      await page.evaluate(raw => setRawEditor('aiBackfillText', raw), invalidSource);
      await page.locator('#applyAIBackfill').click();
      const afterRejected = await page.evaluate(() => ({row: JSON.stringify(window.__mock.tables.mistakes[0]), writes: window.__mock.writes.length, editors: ['wrongMethod', 'correctMethod', 'errorNote'].map(id => getRawEditor(id)), input: getRawEditor('aiBackfillText')}));
      assert.equal(afterRejected.input, invalidSource, 'invalid AI input must remain intact for user correction');
      assert.equal(afterRejected.row, beforeRejected.row, 'an invalid knowledge/body input must not overwrite the database');
      assert.equal(afterRejected.writes, beforeRejected.writes, 'invalid AI input must not issue a database write');
      assert.deepEqual(afterRejected.editors, beforeRejected.editors, 'rejected AI input must leave current analysis editors untouched');
    }
    checkpoints.push('无法归属的长知识点、替代字符或孤立代理项回填原子拒绝，保留输入/现有正文且不写数据库');

    const beforeVisualRows = await page.evaluate(() => JSON.stringify(window.__mock.tables.mistakes));
    await page.evaluate(({tags, wrong, correct, location}) => {
      renderDetailTags(tags);
      setRawEditor('wrongMethod', wrong);
      setRawEditor('correctMethod', correct);
      setRawEditor('errorNote', location);
      setRawEditor('aiBackfillText', `错误方式 ||| ${wrong}\n正确方式 ||| ${correct}\n错误位置说明 ||| ${location}`);
      renderAllMathPreviews();
    }, {tags: visualTags, wrong: visualBody, correct: visualCorrect, location: visualLocation});
    await page.evaluate(async () => { await mathQueue; await document.fonts.ready; });
    assert.equal(await page.locator('#detailTags .tag').count(), conceptTags.length, 'only short concepts may become knowledge chips');
    assert.deepEqual(await page.locator('#detailTags .tag').evaluateAll(nodes => nodes.map(node => {
      const plain = node.cloneNode(true);
      plain.querySelectorAll('mjx-container').forEach(formula => formula.remove());
      return plain.textContent.trim();
    })), ['反对称矩阵性质', '伴随矩阵性质', ...conceptTags.slice(2)], 'chip labels must exclude old analysis bodies');
    assert.equal(await page.locator('#detailTags mjx-container').count(), 2, 'short knowledge formulas must render intact');
    assert.equal(await page.locator('#detailTags mjx-container[display="true"]').count(), 0, 'long formulas must not become full-width knowledge cards');
    assert.equal(await page.locator('#detailTagNotice').isVisible(), true, 'old abnormal tags need a lightweight visible notice');
    assert.equal(await page.locator('#detailTagLegacy').isVisible(), true, 'old source must remain accessible');
    assert.equal(await page.locator('#detailTagLegacy').getAttribute('open'), null, 'legacy source stays collapsed instead of crowding normal concepts');
    await page.locator('#detailTagLegacy summary').click();
    await page.evaluate(() => mathQueue);
    assert.ok((await page.locator('#detailTagLegacyContent').textContent()).includes('错误方式 ||| 将'));
    assert.ok((await page.locator('#detailTagLegacyContent').textContent()).includes('<b>保留字面原文</b>'));
    assert.equal(await page.locator('#detailTagLegacyContent b').count(), 0, 'legacy text uses safe rendering');
    assert.ok(await page.locator('#detailTagLegacyContent mjx-container').count() >= 2, 'preserved legacy source may still display intact math');
    await page.locator('#detailTagLegacy summary').click();
    assert.equal(await page.locator('#wrongMethodPreview mjx-container').count(), 3);
    assert.equal(await page.locator('#correctMethodPreview mjx-container').count(), 2);
    assert.equal(await page.locator('#errorNotePreview mjx-container').count(), 2);
    const renderedTagMath = await page.evaluate(() => MathJax.startup.document.getMathItemsWithin(document.getElementById('detailTags')).map(item => item.math));
    assert.deepEqual(renderedTagMath, ['A^T=-A', 'AA^*=|A|E'], 'typesetting must preserve each complete short formula inside its concept tag');
    assert.equal(await page.locator('#wrongMethod').inputValue(), visualBody);
    assert.equal(await page.locator('#correctMethod').inputValue(), visualCorrect);
    assert.equal(await page.locator('#errorNote').inputValue(), visualLocation);
    assert.equal(await page.locator('#wrongMethodPreview b').count(), 0);
    assert.ok((await page.locator('#wrongMethodPreview').textContent()).includes('<b>保留原文</b>'));

    // Let validation feedback finish before capturing unobstructed UI screenshots.
    await page.waitForFunction(() => !document.getElementById('toast').classList.contains('show'));
    for (const {width, height} of [{width: 320, height: 844}, {width: 375, height: 844}, {width: 430, height: 932}, {width: 768, height: 1024}, {width: 1024, height: 1366}, {width: 844, height: 390}, {width: 1024, height: 768}]) {
      await page.setViewportSize({width, height});
      await page.evaluate(() => scrollTo(0, 0));
      const layout = await page.evaluate(() => {
        const style = id => getComputedStyle(document.getElementById(id));
        const size = id => Number.parseFloat(style(id).fontSize);
        const headingIds = ['detailTagsHeading', 'wrongMethodHeading', 'correctMethodHeading', 'errorNoteHeading', 'aiBackfillHeading', 'variantHeading', 'detailReviewHeading'];
        const rect = node => { const {left, right, top, bottom, width} = node.getBoundingClientRect(); return {left, right, top, bottom, width}; };
        const bounds = rect(document.getElementById('mistakeDetail'));
        const tags = [...document.querySelectorAll('#detailTags .tag')];
        const tagStyles = tags.map(node => {
          const computed = getComputedStyle(node);
          const fillColors = computed.backgroundImage.split(/,\s*linear-gradient/)[0].match(/rgba?\([\d.,\s]+\)/g) || [computed.backgroundColor];
          return {size: Number.parseFloat(computed.fontSize), weight: Number(computed.fontWeight), radius: Number.parseFloat(computed.borderTopLeftRadius), border: Number.parseFloat(computed.borderTopWidth), padding: Number.parseFloat(computed.paddingLeft), color: computed.color, backgrounds: fillColors, grow: computed.flexGrow, ...rect(node)};
        });
        const cards = [...document.querySelectorAll('#mistakeDetail .detail-section')].map(node => ({heading: node.getAttribute('aria-labelledby'), ...rect(node)}));
        const analyses = ['wrongMethod', 'correctMethod', 'errorNote'].map(id => {
          const editor = document.getElementById(id), preview = document.getElementById(id + 'Preview');
          const heading = document.getElementById(id + 'Heading');
          const card = editor.closest('section[aria-labelledby]');
          const wrap = preview.parentElement;
          return {id, ownCard: card?.getAttribute('aria-labelledby') === heading.id, sameCard: card?.contains(preview), bodyHasChip: preview.matches('.tag,.detail-chip,.detail-label') || !!preview.closest('.tag,.detail-chip,.detail-label'), headingBottom: rect(heading).bottom, editorTop: rect(editor).top, previewSize: Number.parseFloat(getComputedStyle(preview).fontSize), previewLineHeight: Number.parseFloat(getComputedStyle(preview).lineHeight), bodyRadius: Number.parseFloat(getComputedStyle(wrap).borderTopLeftRadius), preview: rect(preview), editor: rect(editor), card: rect(card)};
        });
        const locallyScrollable = node => {
          for (let owner = node; owner && owner.id !== 'mistakeDetail'; owner = owner.parentElement) {
            if (['auto', 'scroll'].includes(getComputedStyle(owner).overflowX) && owner.scrollWidth > owner.clientWidth + 1) {
              const previous = owner.scrollLeft;
              owner.scrollLeft = owner.scrollWidth;
              const reachable = owner.scrollLeft > 0;
              owner.scrollLeft = previous;
              return reachable;
            }
          }
          return false;
        };
        const formulaOverflow = ['#wrongMethodPreview', '#correctMethodPreview', '#errorNotePreview'].map(selector => {
          const formulaNodes = [...document.querySelectorAll(selector + ' mjx-container')];
          const longInline = formulaNodes.filter(node => node.getAttribute('display') !== 'true').at(-1);
          const display = formulaNodes.find(node => node.getAttribute('display') === 'true');
          return {selector, inlineScrollable: !!longInline && locallyScrollable(longInline), displayScrollable: !!display && locallyScrollable(display)};
        });
        const tallFormulas = MathJax.startup.document.getMathItemsWithin(document.getElementById('wrongMethodPreview'))
          .filter(item => item.math.includes('y_j^{-2}'))
          .map(item => ({container: rect(item.typesetRoot), svg: rect(item.typesetRoot.querySelector('svg'))}));
        return {scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth, bounds, tagsWidth: rect(document.getElementById('detailTags')).width, textareaSize: size('wrongMethod'), previewSize: size('wrongMethodPreview'), subjectSize: size('detailSubject'), headingSizes: headingIds.map(id => ({id, size: size(id), weight: Number(style(id).fontWeight), color: style(id).color})), gap: Number.parseFloat(style('detailTags').gap), tagStyles, tagRows: new Set(tagStyles.map(tag => Math.round(tag.top))).size, cards, analyses, formulaOverflow, tallFormulas};
      });
      assert.ok(layout.scrollWidth <= layout.clientWidth + 1, `viewport ${width}px overflow: ${JSON.stringify(layout)}`);
      assert.ok(layout.textareaSize >= 16, `viewport ${width}px editor text too small`);
      assert.ok(layout.previewSize >= 16, `viewport ${width}px display text too small`);
      assert.ok(layout.subjectSize >= 16, `viewport ${width}px subject chip too small`);
      assert.ok(layout.headingSizes.every(heading => heading.size >= 20 && heading.weight >= 800), `viewport ${width}px module headings must be prominent: ${JSON.stringify(layout.headingSizes)}`);
      assert.ok(layout.headingSizes[0].size >= 22, `viewport ${width}px knowledge heading must stand out`);
      assert.ok(new Set(layout.headingSizes.slice(0, 4).map(heading => heading.color)).size >= 3, 'knowledge, wrong, correct, and location modules need restrained color cues');
      assert.ok(layout.gap >= 10, `viewport ${width}px tags need spacing`);
      assert.ok(layout.tagStyles.every(tag => tag.size >= 16 && tag.weight >= 650 && tag.padding >= 10 && tag.border >= 1 && tag.radius < 24 && tag.grow === '0'), `viewport ${width}px knowledge tags must stay clear, compact, outlined, and never stretch`);
      assert.ok(layout.tagStyles.every(tag => tag.width < layout.tagsWidth - 4), `viewport ${width}px a normal concept must not fill the whole knowledge card`);
      assert.ok(layout.tagStyles.every(tag => tag.backgrounds.every(background => contrastRatio(tag.color, background) >= 4.5)), `viewport ${width}px knowledge text needs at least 4.5:1 background contrast`);
      if (width <= 430) assert.ok(layout.tagRows >= 3, `viewport ${width}px multiple knowledge tags must wrap into separate rows`);
      for (const node of [...layout.tagStyles, ...layout.cards]) {
        assert.ok(node.left >= layout.bounds.left - 1 && node.right <= layout.bounds.right + 1, `viewport ${width}px tag/card exceeds detail container: ${JSON.stringify(node)}`);
      }
      assert.equal(layout.analyses.filter(analysis => analysis.ownCard).length, 3, 'each long explanation needs its own labelled card');
      for (const analysis of layout.analyses) {
        assert.ok(analysis.sameCard && !analysis.bodyHasChip && analysis.bodyRadius < 24, `${analysis.id} long body must remain a separate card section, not a chip`);
        assert.ok(analysis.headingBottom <= analysis.editorTop, `${analysis.id} title and body must not overlap`);
        assert.ok(analysis.previewSize >= 18 && analysis.previewLineHeight / analysis.previewSize >= 1.75, `${analysis.id} long text needs readable size and line spacing`);
        for (const node of [analysis.preview, analysis.editor]) assert.ok(node.left >= analysis.card.left - 1 && node.right <= analysis.card.right + 1, `viewport ${width}px ${analysis.id} content exceeds its card`);
      }
      assert.ok(layout.formulaOverflow.every(item => item.inlineScrollable && item.displayScrollable), `viewport ${width}px long inline/display formulas need local scrolling: ${JSON.stringify(layout.formulaOverflow)}`);
      assert.equal(layout.tallFormulas.length, 1, 'nested fractions, radicals, and scripts belong in the analysis body');
      for (const formula of layout.tallFormulas) {
        assert.ok(formula.svg.bottom - formula.svg.top > 32, 'fixture must exercise a tall inline formula');
        assert.ok(formula.svg.top >= formula.container.top - 2 && formula.svg.bottom <= formula.container.bottom + 2, `viewport ${width}px tall inline formula is vertically clipped: ${JSON.stringify(formula)}`);
      }
      await page.screenshot({path: path.join(screenshotDir, `detail-v182-${width}x${height}.png`), fullPage: true});
      if (width === 375 || width === 768) {
        await page.evaluate(() => scrollTo(0, document.getElementById('detailTagsHeading').closest('section').getBoundingClientRect().top + scrollY - 16));
        await page.screenshot({path: path.join(screenshotDir, `detail-v182-focused-${width}.png`)});
      }
      await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
      const bottom = await page.evaluate(() => {
        const lastCard = [...document.querySelectorAll('#mistakeDetail .card')].at(-1).getBoundingClientRect();
        const nav = document.getElementById('bottomNav').getBoundingClientRect();
        return {cardBottom: lastCard.bottom, navTop: nav.top};
      });
      assert.ok(bottom.cardBottom <= bottom.navTop + 1, `viewport ${width}x${height} bottom navigation must not hide the final card: ${JSON.stringify(bottom)}`);
      checkpoints.push(`${width}×${height} 紧凑知识点自动换行，旧长标签折叠隔离，独立正文卡片/长公式无页面溢出，底部导航不遮挡`);
    }
    assert.equal(await page.evaluate(() => JSON.stringify(window.__mock.tables.mistakes)), beforeVisualRows, 'display stress checks must not change saved source records');

    await page.setViewportSize({width: 320, height: 844});
    const largeText = await page.addStyleTag({content: '#mistakeDetail .detail-tags .tag{font-size:21.25px}#mistakeDetail .math-preview,#mistakeDetail textarea{font-size:22.5px}#mistakeDetail .detail-section-title{font-size:25px}#mistakeDetail #detailTagsHeading{font-size:27.5px}'});
    const enlarged = await page.evaluate(() => {
      const tags = document.getElementById('detailTags').getBoundingClientRect();
      return {scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth, tagsFit: [...document.querySelectorAll('#detailTags .tag')].every(tag => tag.getBoundingClientRect().right <= tags.right + 1)};
    });
    assert.ok(enlarged.scrollWidth <= enlarged.clientWidth + 1 && enlarged.tagsFit, `125% text at 320px must remain within the layout: ${JSON.stringify(enlarged)}`);
    await page.screenshot({path: path.join(screenshotDir, 'detail-v182-large-text-320.png'), fullPage: true});
    await largeText.evaluate(node => node.remove());
    await page.emulateMedia({reducedMotion: 'reduce'});
    const motion = await page.evaluate(() => ({tagAnimations: [...document.querySelectorAll('#detailTags .tag')].map(node => getComputedStyle(node).animationName), buttonTransitions: [...document.querySelectorAll('#mistakeDetail button')].map(node => getComputedStyle(node).transitionDuration), statusTransition: getComputedStyle(document.getElementById('detailStatus')).transitionDuration}));
    assert.ok(motion.tagAnimations.every(name => name === 'none'), 'reduced motion must disable tag entrance animation');
    assert.ok(motion.buttonTransitions.every(duration => duration === '0s') && motion.statusTransition === '0s', 'reduced motion must disable button/status transitions');
    await page.emulateMedia({reducedMotion: 'no-preference'});
    checkpoints.push('320px 大字号模拟仍无溢出，prefers-reduced-motion 禁用标签与按钮/状态动效');

    const damagedSource = '数据库旧内容：� □，保留 α₂ / θ / ∑ 与 $A^T=-A$。';
    await page.evaluate(raw => { setRawEditor('wrongMethod', raw); renderAllMathPreviews(); }, damagedSource);
    await page.evaluate(() => mathQueue);
    assert.equal(await page.locator('#wrongMethod').inputValue(), damagedSource, 'an old replacement/square character must not be silently rewritten');
    assert.equal(await page.locator('#detailTextNotice').isVisible(), true, 'source corruption needs a lightweight notice');
    assert.ok((await page.locator('#wrongMethodPreview').textContent()).includes('� □，保留 α₂ / θ / ∑'));
    assert.equal(await page.locator('#wrongMethodPreview mjx-container').count(), 1, 'normal Unicode and formulas continue rendering beside an old damaged character');
    assert.equal(await page.evaluate(() => JSON.stringify(window.__mock.tables.mistakes)), beforeVisualRows, 'old corruption display must not modify saved records');
    await page.evaluate(raw => { setRawEditor('wrongMethod', raw); renderAllMathPreviews(); }, visualBody);
    assert.equal(await page.locator('#detailTextNotice').isVisible(), false, 'a normal source must clear the source-corruption hint');
    checkpoints.push('旧 � 字符仅提示，原文编辑框/数据库保持不变，正常 Unicode 与数学公式继续安全渲染');

    await page.evaluate(() => gradeVariant('variant-1', 'correct'));
    await page.evaluate(() => promoteVariant('variant-1'));
    assert.equal(await page.evaluate(() => window.__mock.tables.mistakes.length), 1);
    await page.evaluate(() => gradeVariant('variant-1', 'assisted'));
    await page.evaluate(() => promoteVariant('variant-1'));
    assert.equal(await page.evaluate(() => window.__mock.tables.mistakes.length), 2);
    assert.ok(await page.evaluate(() => window.__mock.tables.variant_attempts[0].promoted_mistake_id));
    await page.locator('[data-go="words"]').last().click();
    await page.locator('.word-legacy-review > summary').click();
    await page.getByRole('button', {name: '认识', exact: true}).click();
    await page.waitForFunction(() => window.__mock.tables.words[0].reviews === 4);
    await page.locator('[data-go="mistakes"]').last().click();
    await page.getByRole('button', {name: '会了', exact: true}).click();
    await page.waitForFunction(() => window.__mock.tables.mistakes.some(row => row.id === 'mistake-1' && row.reviews === 4));
    checkpoints.push('现有导航、单词/错题复习评价和变式准入/关联在真实浏览器中正常');

    await page.evaluate(() => openDetail('mistake-1'));
    const pastedWrong = ' 🧮 α\u00a0x₂\r\n$x^2$\r\n需要替换的位置\r\n$$\r\n\\frac{1}{2} \\leq x\r\n$$\r\n  保留尾部空白  ';
    const pastedCorrect = '先比较 $a < b$\r\n保留 $a\\;b$ 与中文“标点”  ';
    const pastedLocation = '第二行 α₂\r\n$\\theta_i$\r\n\t ';
    const clipboardBackfill = `知识点 ||| 极限；$a\\;b$\r\n错误方式 ||| ${pastedWrong}\r\n正确方式 ||| ${pastedCorrect}\r\n错误位置说明 ||| ${pastedLocation}`;
    const backfillPaste = await page.evaluate(raw => {
      const editor = document.getElementById('aiBackfillText');
      editor.value = '';
      editor.setSelectionRange(0, 0);
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain', raw);
      const event = new ClipboardEvent('paste', {clipboardData, bubbles: true, cancelable: true});
      const defaultAllowed = editor.dispatchEvent(event);
      // Synthetic paste has no browser default action. Reproduce its insertion
      // and input event; the real textarea still performs CRLF normalization.
      editor.value = raw;
      editor.dispatchEvent(new InputEvent('input', {bubbles: true, inputType: 'insertFromPaste', data: raw}));
      return {raw: getRawEditor('aiBackfillText'), visible: editor.value, defaultAllowed, defaultPrevented: event.defaultPrevented};
    }, clipboardBackfill);
    assert.equal(backfillPaste.raw, clipboardBackfill);
    assert.equal(backfillPaste.visible, clipboardBackfill.replace(/\r\n?/g, '\n'));
    assert.equal(backfillPaste.defaultAllowed, true);
    assert.equal(backfillPaste.defaultPrevented, false);
    await page.locator('#applyAIBackfill').click();
    await page.waitForFunction(() => document.getElementById('aiBackfillText').value === '');
    const pastedRow = await page.evaluate(() => window.__mock.tables.mistakes.find(row => row.id === 'mistake-1'));
    assert.equal(pastedRow.wrong_method, pastedWrong);
    assert.equal(pastedRow.correct_method, pastedCorrect);
    assert.equal(pastedRow.error_note, pastedLocation);
    assert.deepEqual(pastedRow.tags, ['极限', '$a\\;b$']);
    checkpoints.push('真实 ClipboardEvent 保留粘贴 CRLF、Unicode 和公式，默认 paste 未取消，回填原样保存');

    const selectedText = '需要替换的位置';
    const replacement = '新的判断 𝛼\r\n$\\beta_i$';
    const expectedReplacement = pastedWrong.replace(selectedText, replacement);
    const selectionPaste = await page.evaluate(({selectedText, replacement}) => {
      const editor = document.getElementById('wrongMethod');
      const visible = editor.value;
      const start = visible.indexOf(selectedText);
      if (start < 0) throw new Error('The selected source text is missing');
      const end = start + selectedText.length;
      editor.setSelectionRange(start, end);
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain', replacement);
      const event = new ClipboardEvent('paste', {clipboardData, bubbles: true, cancelable: true});
      const defaultAllowed = editor.dispatchEvent(event);
      editor.value = visible.slice(0, start) + replacement + visible.slice(end);
      editor.dispatchEvent(new InputEvent('input', {bubbles: true, inputType: 'insertFromPaste', data: replacement}));
      return {raw: getRawEditor('wrongMethod'), visible: editor.value, defaultAllowed, defaultPrevented: event.defaultPrevented};
    }, {selectedText, replacement});
    assert.equal(selectionPaste.raw, expectedReplacement);
    assert.equal(selectionPaste.visible, expectedReplacement.replace(/\r\n?/g, '\n'));
    assert.equal(selectionPaste.defaultAllowed, true);
    assert.equal(selectionPaste.defaultPrevented, false);
    await page.evaluate(() => mathQueue);
    assert.ok(await page.locator('#wrongMethodPreview mjx-container[display="true"]').count() >= 1);
    await page.locator('#saveDetail').click();
    await page.waitForFunction(text => window.__mock.tables.mistakes.find(row => row.id === 'mistake-1').wrong_method === text, expectedReplacement);
    const replacedRow = await page.evaluate(() => window.__mock.tables.mistakes.find(row => row.id === 'mistake-1'));
    assert.equal(replacedRow.wrong_method, expectedReplacement);
    assert.equal(replacedRow.correct_method, pastedCorrect);
    assert.equal(replacedRow.error_note, pastedLocation);
    checkpoints.push('含 CRLF/emoji 原文的部分选区粘贴正确定位，替换后原公式与其他字段保持完整');

    pwaContext = await context.browser().newContext({viewport: {width: 375, height: 844}, isMobile: true, hasTouch: true, serviceWorkers: 'allow'});
    await pwaContext.addInitScript(mockSupabase, {original, imageUrl: url + '/mock-image.svg'});
    await routeExternalLibraries(pwaContext);
    const pwaPage = await pwaContext.newPage();
    pwaPage.on('pageerror', error => errors.push(error.message));
    await pwaPage.goto(url + '/pwa-setup.html');
    await pwaPage.evaluate(async () => {
      const stale = await caches.open('study-os-obsolete-browser-check');
      await stale.put('./index.html', new Response('obsolete app shell'));
      const unrelated = await caches.open('unrelated-browser-check');
      await unrelated.put('./keep.txt', new Response('unrelated cache'));
    });
    await pwaPage.goto(url);
    await pwaPage.locator('#mainApp').waitFor({state: 'visible'});
    await pwaPage.evaluate(() => navigator.serviceWorker.ready);
    await pwaPage.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
    const cacheSuffix = readFileSync(path.join(root, 'sw.js'), 'utf8').match(/const CACHE = `\$\{CACHE_PREFIX\}([^`]+)`/)[1];
    const workerCache = await pwaPage.evaluate(async expectedCache => {
      const keys = await caches.keys();
      const entries = await (await caches.open(expectedCache)).keys();
      const registration = await navigator.serviceWorker.getRegistration();
      return {keys, urls: entries.map(entry => entry.url), script: navigator.serviceWorker.controller.scriptURL, updateViaCache: registration.updateViaCache};
    }, 'study-os-' + cacheSuffix);
    assert.ok(workerCache.keys.includes('study-os-' + cacheSuffix), 'current app shell cache must install');
    assert.ok(!workerCache.keys.includes('study-os-obsolete-browser-check'), 'activation must remove an obsolete own app cache');
    assert.ok(workerCache.keys.includes('unrelated-browser-check'), 'activation must leave other applications caches intact');
    assert.ok(workerCache.urls.some(entry => new URL(entry).pathname === '/index.html'));
    assert.ok(workerCache.urls.every(entry => new URL(entry).origin === url && !/supabase|mock-image|cdn\.jsdelivr/.test(entry)), 'only same-origin static shell may enter the PWA cache');
    assert.equal(workerCache.script, url + '/sw.js');
    assert.equal(workerCache.updateViaCache, 'none', 'worker updates must bypass the HTTP cache');
    await pwaContext.setOffline(true);
    await pwaPage.reload();
    await pwaPage.locator('#mainApp').waitFor({state: 'visible'});
    assert.ok((await pwaPage.locator('body').textContent()).includes('v3 Alpha 1.9'), 'offline shell must contain the current displayed version');
    assert.equal(await pwaPage.evaluate(() => window.__mock.writes.length), 0, 'offline shell check must not write learning records');
    await pwaContext.setOffline(false);
    checkpoints.push('真实 PWA 安装/接管、当前版本缓存、旧缓存清理、无 CDN/API/图片误缓存及离线壳加载通过');

    assert.deepEqual(errors, [], 'uncaught browser errors');
    assert.deepEqual(warnings, [], 'offline MathJax assets must all be present');
    console.log(JSON.stringify({passed: checkpoints.length, checkpoints, screenshots: ['detail-v182-320x844.png', 'detail-v182-375x844.png', 'detail-v182-430x932.png', 'detail-v182-768x1024.png', 'detail-v182-1024x1366.png', 'detail-v182-844x390.png', 'detail-v182-1024x768.png', 'detail-v182-focused-375.png', 'detail-v182-focused-768.png', 'detail-v182-large-text-320.png'].map(file => path.join(screenshotDir, file))}, null, 2));
  } finally {
    if (pwaContext) await pwaContext.close();
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
    rmSync(profileDir, {recursive: true, force: true});
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
