// Prepared browser acceptance checks for the v1.9 math shortcuts/repair preview.
// Writing or syntax-checking this file does not launch a browser. Run explicitly
// on a machine with Playwright, Chromium and local MathJax 3 assets:
// MATHJAX_ASSET_DIR=/tmp/study-mathjax node tests/math-input-browser-regression.cjs
// All Supabase requests are mocked; production records are never contacted.
const assert = require('node:assert/strict');
const {existsSync, readFileSync, mkdirSync, mkdtempSync, rmSync} = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const {chromium} = require('playwright');

const root = path.resolve(__dirname, '..');
const mathDir = process.env.MATHJAX_ASSET_DIR || '/tmp/study-mathjax';
const shots = process.env.SCREENSHOT_DIR || path.join(os.tmpdir(), 'study-v19-math-input');
const harness = readFileSync(path.join(__dirname, 'v19-browser-regression.cjs'), 'utf8');
const start = harness.indexOf('function mockSupabase('), end = harness.indexOf('\nasync function main()', start);
assert.ok(start >= 0 && end > start, 'The existing mock factory must be available');
const mockSource = harness.slice(start, end);
const targets = ['wrongMethod', 'correctMethod', 'errorNote', 'mNote', 'variantAnswer'];
const groups = {basic: 13, structure: 6, calculus: 3, matrix: 2};
const basicSymbols = '=+−×÷±≠<>≤≥→∞';
const fixture = {
  fixedTime: '2026-10-11T00:30:00.000Z', localToday: '2026-10-10',
  concepts: ['反对称矩阵性质 $A^T=-A$', '伴随矩阵性质 $AA^*=|A|E$', '乘积矩阵求逆'],
  legacyTag: '逆矩阵与转置的关系\r\n正确方式 ||| 应先核对 $A^T=-A$，原文 � 保留。\r\n错误位置说明 ||| 第一行 � 旁，保留 □ 与 α₂。'
};
const mime = {'.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json'};

async function main() {
  assert.ok(existsSync(path.join(mathDir, 'tex-svg.js')), 'Provide local MathJax 3 assets with MATHJAX_ASSET_DIR');
  mkdirSync(shots, {recursive: true});
  const errors = [], missingAssets = [], checkpoints = [], screenshots = [];
  const server = http.createServer((request, response) => {
    const url = new URL(request.url, 'http://localhost');
    if (url.pathname === '/mock-image.svg') {
      response.writeHead(200, {'Content-Type': 'image/svg+xml'});
      response.end('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="200"><rect width="640" height="200" fill="#edf7fa"/><text x="30" y="80" font-size="30">Aᵀ = −A</text></svg>');return;
    }
    const file = path.resolve(root, '.' + decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname));
    if (!file.startsWith(root + path.sep) || !existsSync(file)) {response.writeHead(404);response.end();return;}
    response.writeHead(200, {'Content-Type': mime[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store'});response.end(readFileSync(file));
  });
  await new Promise((resolve, reject) => {server.once('error', reject);server.listen(0, '127.0.0.1', resolve);});
  const url = `http://127.0.0.1:${server.address().port}`, profile = mkdtempSync('/tmp/study-math-input-profile-');
  let context;
  try {
    context = await chromium.launchPersistentContext(profile, {headless: true, executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', args: ['--no-sandbox', '--disable-dev-shm-usage'], viewport: {width: 375, height: 844}, timezoneId: 'America/Los_Angeles', isMobile: true, hasTouch: true, serviceWorkers: 'block'});
    await context.addInitScript({content: `(${mockSource})(${JSON.stringify({...fixture, imageUrl: url + '/mock-image.svg'})});`});
    await context.route('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.1', route => route.fulfill({status: 200, contentType: 'text/javascript', body: '/* fully mocked Supabase */'}));
    await context.route('https://cdn.jsdelivr.net/npm/mathjax@3.2.2/es5/**', async route => {
      const relative = new URL(route.request().url()).pathname.split('/es5/')[1], file = path.resolve(mathDir, relative);
      if (!file.startsWith(path.resolve(mathDir) + path.sep) || !existsSync(file)) {missingAssets.push(relative);await route.fulfill({status: 404, body: ''});return;}
      await route.fulfill({status: 200, contentType: mime[path.extname(file)] || 'application/octet-stream', body: readFileSync(file)});
    });
    await context.route('**/*.supabase.co/**', route => {errors.push('Unexpected production Supabase request');return route.abort();});
    const page = await context.newPage();page.on('pageerror', error => errors.push(error.message));
    await page.goto(url);await page.locator('#mainApp').waitFor({state: 'visible'});
    await page.evaluate(() => openDetail('mistake-1'));await page.evaluate(() => mathQueue);
    const savedRows = await page.evaluate(() => JSON.stringify(window.__mock.tables));
    const toolbar = id => page.locator(`.math-toolbar[data-math-for="${id}"]`);
    const rawValue = id => page.evaluate(id => getRawEditor(id), id);
    const setSelection = async (id, raw, begin, finish = begin) => page.evaluate(({id, raw, begin, finish}) => {
      setRawEditor(id, raw);const editor = document.getElementById(id);editor.focus({preventScroll: true});editor.setSelectionRange(begin, finish);editor.dispatchEvent(new Event('select', {bubbles: true}));
    }, {id, raw, begin, finish});
    const insert = async (id, group, key, raw, begin, finish = begin) => {
      await toolbar(id).locator('.math-group').selectOption(group);
      await setSelection(id, raw, begin, finish);
      await toolbar(id).locator(`[data-math-key="${key}"]`).click();
      assert.equal(await page.evaluate(() => document.activeElement.id), id, 'insertion restores textarea focus');
    };
    const openContext = async id => {
      if (id === 'mNote') await page.evaluate(() => openMistake());
      else if (id === 'variantAnswer') await page.locator('#newVariant').click();
      else await page.evaluate(() => go('mistakeDetail'));
    };
    const closeContext = async id => {
      if (id === 'mNote') await page.locator('#closeMistake').click();
      else if (id === 'variantAnswer') await page.locator('#closeVariant').click();
    };

    for (const id of targets) {
      await openContext(id);
      let count = 0;
      for (const [group, expected] of Object.entries(groups)) {
        await toolbar(id).locator('.math-group').selectOption(group);
        assert.equal(await toolbar(id).locator('.math-tool').count(), expected);
        if (group === 'basic') assert.equal((await toolbar(id).locator('.math-tool').allTextContents()).join(''), basicSymbols);
        count += expected;
      }
      assert.equal(count, 24, 'the four groups expose all 24 controls without rendering every group at once');
      await toolbar(id).locator('.math-group').selectOption('basic');
      await closeContext(id);
    }
    await page.evaluate(() => MathInput.init());
    assert.equal(await page.locator('.math-toolbar').count(), 5, 'reinitialization does not duplicate toolbars');
    checkpoints.push('五个输入区的四组 24 控件正确，重复初始化不重复工具栏');

    const mixed = '  前😀后 $α^2$\r\n 尾部  ';
    await insert('wrongMethod', 'basic', 'leq', mixed, mixed.indexOf('后'));
    assert.equal(await rawValue('wrongMethod'), '  前😀≤后 $α^2$\r\n 尾部  ');
    await insert('correctMethod', 'structure', 'frac', '前\r\nα😀\r\n后', 2, 5);
    const fraction = '前\r\n$\\frac{α😀}{}$\r\n后';
    assert.equal(await rawValue('correctMethod'), fraction);
    assert.equal(await page.locator('#correctMethod').evaluate(node => node.selectionStart), fraction.replace(/\r\n/g, '\n').indexOf('{}') + 1);
    await insert('wrongMethod', 'structure', 'sup', 'x 2 中文', 2, 3);
    assert.equal(await rawValue('wrongMethod'), 'x $^{2}$ 中文');
    await insert('errorNote', 'structure', 'sqrt', '根号 α 之后', 3, 4);
    assert.equal(await rawValue('errorNote'), '根号 $\\sqrt{α}$ 之后');
    await openContext('variantAnswer');
    await insert('variantAnswer', 'matrix', 'pmatrix', '矩阵：', 3);
    assert.equal(await rawValue('variantAnswer'), '矩阵：$\\begin{pmatrix}\na & b \\\\\nc & d\n\\end{pmatrix}$');
    assert.equal(await page.locator('#variantAnswer').evaluate(node => node.value.slice(node.selectionStart, node.selectionEnd)), 'a');
    await page.locator('#variantAnswerPreview mjx-container').waitFor();await closeContext('variantAnswer');
    await openContext('mNote');await insert('mNote', 'basic', 'infinity', '备注中间', 2);
    assert.equal(await rawValue('mNote'), '备注∞中间');await closeContext('mNote');
    await toolbar('correctMethod').locator('.math-group').selectOption('basic');
    await setSelection('correctMethod', '左右', 1);
    await toolbar('correctMethod').locator('[data-math-key="equals"]').focus();
    await page.keyboard.press('Enter');
    assert.equal(await rawValue('correctMethod'), '左=右');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'correctMethod', 'keyboard activation preserves the remembered caret and returns focus');
    checkpoints.push('符号/分式/上标/根号/矩阵在光标和选区插入，保留中文 Unicode、CRLF、首尾空白并恢复焦点');

    for (const [open, close] of [['$', '$'], ['$$', '$$'], ['\\(', '\\)'], ['\\[', '\\]']]) {
      await insert('errorNote', 'structure', 'sqrt', `前${open}α${close}后`, 1 + open.length, 2 + open.length);
      assert.equal(await rawValue('errorNote'), `前${open}\\sqrt{α}${close}后`);
      await page.waitForFunction(() => document.querySelector('#errorNotePreview mjx-container'));
    }
    const boundary = '文 $A$ 后';await insert('wrongMethod', 'structure', 'frac', boundary, 0, 4);
    assert.equal(await rawValue('wrongMethod'), boundary, 'cross-delimiter selections must be rejected without altering text');
    assert.ok((await page.locator('#wrongMethod + .math-input-hint').textContent()).includes('分隔符'));
    checkpoints.push('四种 LaTeX 分隔符内插入不嵌套，跨公式选区安全拒绝且原文完整');

    await openContext('mNote');
    await page.evaluate(() => {
      MathInput.clear('mNote');window.__previewCalls = [];
      const original = renderSafeMath;
      window.__restorePreview = () => {window.renderSafeMath = original;};
      window.renderSafeMath = (target, text) => {if (target.id === 'mNotePreview') window.__previewCalls.push(text);return original(target, text);};
      for (const text of ['第一稿 $x$', '最新中文 α₂ <img src=x onerror="window.__pwned=1"> $x^2$']) {
        setRawEditor('mNote', text);document.getElementById('mNote').dispatchEvent(new Event('input', {bubbles: true}));
      }
    });
    await page.waitForFunction(() => window.__previewCalls.length === 1);await page.evaluate(() => mathQueue);
    assert.deepEqual(await page.evaluate(() => window.__previewCalls), ['最新中文 α₂ <img src=x onerror="window.__pwned=1"> $x^2$']);
    assert.equal(await page.locator('#mNotePreview img').count(), 0);assert.equal(await page.evaluate(() => window.__pwned), undefined);
    await page.evaluate(() => window.__restorePreview());
    const incomplete = '尚未写完： $\\frac{1}{\n中文原文';
    await page.locator('#mNote').fill(incomplete);
    await page.waitForFunction(raw => document.getElementById('mNotePreview').textContent === raw, incomplete);
    assert.equal(await rawValue('mNote'), incomplete);
    const failedPreview = 'MathJax 暂不可用时保留 $x^2$ 与 <b>字面文本</b>';
    await page.evaluate(raw => {
      const original = MathJax.typesetPromise;
      MathJax.typesetPromise = async () => {MathJax.typesetPromise = original;throw new Error('Controlled preview failure');};
      setRawEditor('mNote', raw);document.getElementById('mNote').dispatchEvent(new Event('input', {bubbles: true}));
    }, failedPreview);
    await page.waitForFunction(raw => document.getElementById('mNotePreview').textContent === raw, failedPreview);
    assert.equal(await page.locator('#mNotePreview b').count(), 0);assert.equal(await rawValue('mNote'), failedPreview);
    await page.evaluate(() => {
      document.getElementById('mNote').dispatchEvent(new Event('input', {bubbles: true}));
      MathInput.clear('mNote');
    });
    await page.evaluate(() => mathQueue);await page.waitForTimeout(250);
    assert.equal(await page.locator('#mNotePreview').textContent(), '', 'clearing record-specific work cancels delayed previews instead of repainting an old formula');
    assert.equal(await rawValue('mNote'), failedPreview, 'clearing preview work does not rewrite the editor source');
    await closeContext('mNote');
    checkpoints.push('快速输入合并预览，未完成公式或 MathJax 排版失败仍保留安全原文，不执行 HTML');

    for (const size of [{width: 320, height: 844}, {width: 375, height: 844}, {width: 430, height: 932}, {width: 768, height: 1024}, {width: 1024, height: 1366}, {width: 844, height: 390}, {width: 1024, height: 768}]) {
      await page.setViewportSize(size);
      for (const id of targets) {
        await openContext(id);await toolbar(id).locator('.math-group').selectOption('basic');
        const layout = await toolbar(id).evaluate(node => {
          const rect = node.getBoundingClientRect(), tools = node.querySelector('.math-tools'), old = tools.scrollLeft;
          tools.scrollLeft = tools.scrollWidth;const reachable = tools.scrollLeft > 0;tools.scrollLeft = old;
          return {left: rect.left, right: rect.right, viewport: innerWidth, pageWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth, position: getComputedStyle(node).position, overflow: getComputedStyle(tools).overflowX, toolsOverflow: tools.scrollWidth > tools.clientWidth + 1, reachable, buttons: [...node.querySelectorAll('button')].map(button => ({height: button.getBoundingClientRect().height, width: button.getBoundingClientRect().width}))};
        });
        assert.ok(layout.left >= -1 && layout.right <= layout.viewport + 1 && layout.pageWidth <= layout.clientWidth + 1, `${id}/${size.width}px toolbar must stay within its card`);
        assert.ok(!['fixed', 'sticky'].includes(layout.position), 'toolbars remain in normal document flow above the editor');
        assert.equal(layout.overflow, 'auto');assert.ok(!layout.toolsOverflow || layout.reachable);
        if (size.width <= 430) assert.ok(layout.toolsOverflow && layout.reachable, 'mobile symbol rail must scroll locally');
        assert.ok(layout.buttons.every(button => button.height >= 44 && button.width >= 44));
        await closeContext(id);
      }
      await page.evaluate(() => document.querySelector('[data-math-for="wrongMethod"]').scrollIntoView({block: 'center'}));
      const file = path.join(shots, `math-toolbar-${size.width}x${size.height}.png`);await page.screenshot({path: file});screenshots.push(file);
      checkpoints.push(`${size.width}×${size.height} 五工具栏局部横向滚动、44px 触控及页面无溢出，工具栏不固定遮挡正文`);
    }
    await page.setViewportSize({width: 320, height: 844});
    const large = await page.addStyleTag({content: '.math-tool{font-size:20px}.math-group{font-size:17.5px}textarea{font-size:20px}'});
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1), 'large text toolbar must not overflow at 320px');
    await large.evaluate(node => node.remove());await page.emulateMedia({reducedMotion: 'reduce'});
    assert.ok((await page.locator('.math-tool').evaluateAll(nodes => nodes.map(node => getComputedStyle(node).transitionDuration))).every(value => value === '0s'));
    checkpoints.push('320px 大字号与减少动态偏好下工具栏布局保持正常');

    assert.equal(await page.evaluate(() => JSON.stringify(window.__mock.tables)), savedRows, 'math editing never writes database records');
    await page.evaluate(async () => {
      const row = window.__mock.tables.mistakes[0];row.wrong_method = '';row.correct_method = null;row.error_note = null;
      await loadAll();await openDetail('mistake-1');
    });
    const beforeRepair = await page.evaluate(() => ({rows: JSON.stringify(window.__mock.tables), writes: window.__mock.writes.length, uploads: window.__mock.storageWrites.filter(write => write.operation === 'upload').length}));
    await page.locator('#repairLegacyData').click();await page.evaluate(() => mathQueue);
    assert.equal(await page.locator('#repairDamageNotice').isVisible(), true);
    assert.equal(await page.locator('#repairDamageAck').isChecked(), false);
    assert.ok((await page.locator('#repairKeptTags').textContent()).includes('逆矩阵与转置的关系'));
    assert.ok((await page.locator('#repairFields').textContent()).includes('原文 � 保留'));
    await page.locator('#repairConfirm').click();
    await page.waitForFunction(() => document.getElementById('repairMessage').textContent.includes('人工确认'));
    await page.locator('#repairDamageAck').check();
    const afterAck = await page.evaluate(() => ({rows: JSON.stringify(window.__mock.tables), writes: window.__mock.writes.length, uploads: window.__mock.storageWrites.filter(write => write.operation === 'upload').length}));
    assert.deepEqual(afterAck, beforeRepair, 'preview, rejected unacknowledged confirmation and acknowledgment alone must not write/upload');
    await page.locator('#repairChoice-correct_method').selectOption('manual');
    assert.equal(await page.locator('#repairDamageAck').isChecked(), false, 'changing repair choices invalidates the previous acknowledgment');
    await page.locator('#repairClose').click();
    checkpoints.push('可靠旧标签解析保留 �/□/Unicode，损坏警告与人工确认先展示；未确认保存/勾选本身不写数据，修改选择需重新确认');

    assert.deepEqual(errors, [], 'No uncaught page errors or real database traffic');assert.deepEqual(missingAssets, [], 'All local MathJax assets available');
    console.log(JSON.stringify({passed: checkpoints.length, checkpoints, screenshots}, null, 2));
  } finally {
    if (context) await context.close();await new Promise(resolve => server.close(resolve));rmSync(profile, {recursive: true, force: true});
  }
}

main().catch(error => {console.error(error);process.exitCode = 1;});
