const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const appSource = readFileSync(path.join(root, 'app.js'), 'utf8');
const htmlSource = readFileSync(path.join(root, 'index.html'), 'utf8');
const copy = value => JSON.parse(JSON.stringify(value));

class Element {
  constructor(tagName = 'div', id = '', operations = []) {
    this.tagName = tagName.toUpperCase();
    this.id = id;
    this.operations = operations;
    this.children = [];
    this._value = '';
    this.normalizeTextarea = false;
    this.dataset = {};
    this.style = {};
    this.attributes = {};
    this.listeners = {};
    this.classes = new Set();
    this.classList = {
      add: (...names) => names.forEach(name => this.classes.add(name)),
      remove: (...names) => names.forEach(name => this.classes.delete(name)),
      contains: name => this.classes.has(name),
      toggle: (name, force) => {
        const enabled = force === undefined ? !this.classes.has(name) : force;
        if (enabled) this.classes.add(name); else this.classes.delete(name);
        return enabled;
      }
    };
    this._text = '';
    this._html = '';
  }
  set textContent(value) {
    this._text = String(value ?? '');
    this._html = '';
    this.children = [];
    this.operations.push({type: 'text', id: this.id, text: this._text});
  }
  get textContent() {
    return this._text + this.children.map(child => child.textContent ?? String(child)).join('');
  }
  set value(value) {
    const source = String(value ?? '');
    this._value = this.normalizeTextarea ? source.replace(/\r\n?/g, '\n') : source;
  }
  get value() { return this._value; }
  set innerHTML(value) {
    this._html = String(value);
    this._text = '';
    this.children = [];
    this.operations.push({type: 'html', id: this.id, text: this._html});
  }
  get innerHTML() { return this._html; }
  set className(value) { this.classes = new Set(String(value).split(/\s+/).filter(Boolean)); }
  get className() { return [...this.classes].join(' '); }
  append(...children) {
    for (const child of children) {
      if (child?.tagName === '#FRAGMENT') this.append(...child.children);
      else {
        this.children.push(child);
        if (child && typeof child === 'object') child.parentElement = this;
      }
    }
  }
  appendChild(child) { this.append(child); return child; }
  replaceChildren(...children) { this._text = ''; this._html = ''; this.children = []; this.append(...children); }
  remove() {
    if (this.parentElement) this.parentElement.children = this.parentElement.children.filter(child => child !== this);
  }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  getAttribute(name) { return this.attributes[name] ?? null; }
  removeAttribute(name) { delete this.attributes[name]; }
  addEventListener(name, handler) { (this.listeners[name] ??= []).push(handler); }
  dispatchEvent(event) { for (const handler of this.listeners[event.type] ?? []) handler(event); }
  querySelectorAll(selector) {
    const results = [];
    const matches = node => selector.startsWith('.')
      ? node.classes?.has(selector.slice(1))
      : selector.startsWith('[data-')
        ? Object.hasOwn(node.dataset ?? {}, selector.slice(6, -1).replace(/-([a-z])/g, (_, c) => c.toUpperCase()))
        : node.tagName === selector.toUpperCase();
    const visit = node => {
      for (const child of node.children ?? []) {
        if (matches(child)) results.push(child);
        visit(child);
      }
    };
    visit(this);
    return results;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
  getBoundingClientRect() { return {left: 0, top: 0, right: 200, bottom: 200, width: 200, height: 200}; }
  click() { return this.onclick?.({target: this}); }
  focus() {}
}

function harness({math = true, serviceWorker = false, controlled = true} = {}) {
  const operations = [], elements = new Map(), writes = [], storageWrites = [], pendingTimers = [];
  let reloads = 0;
  for (const match of htmlSource.matchAll(/id="([^"]+)"/g)) {
    const node = new Element('div', match[1], operations);
    if (['wrongMethod', 'correctMethod', 'errorNote'].includes(match[1])) {
      node.tagName = 'TEXTAREA';
      node.normalizeTextarea = true;
    }
    elements.set(match[1], node);
  }
  const get = id => {
    if (!elements.has(id)) elements.set(id, new Element('div', id, operations));
    return elements.get(id);
  };
  const documentListeners = {}, windowListeners = {};
  const document = {
    readyState: 'complete',
    getElementById: get,
    querySelectorAll: () => [],
    createElement: tag => new Element(tag, '', operations),
    createDocumentFragment: () => new Element('#fragment', '', operations),
    createTextNode: text => ({textContent: String(text)}),
    addEventListener: (name, handler) => (documentListeners[name] ??= []).push(handler),
    dispatchEvent: event => (documentListeners[event.type] ?? []).forEach(handler => handler(event))
  };
  const serviceWorkerListeners = {};
  const navigator = {clipboard: {writeText: async text => { context.__clipboard = text; }}};
  if (serviceWorker) navigator.serviceWorker = {
    controller: controlled ? {} : null,
    addEventListener: (name, handler) => (serviceWorkerListeners[name] ??= []).push(handler),
    register: async () => ({update: async () => {}})
  };
  const tables = {study_sessions: [], words: [], mistakes: [], variant_attempts: []};
  const failures = [], pausedRequests = [];
  const sb = {
    auth: {
      // Keep startup auth pending; each test supplies its own authenticated seed.
      getSession: () => new Promise(() => {}),
      onAuthStateChange: () => {},
      signInWithPassword: async () => ({error: null}),
      signUp: async () => ({error: null}),
      signOut: async () => ({error: null})
    },
    storage: {from: bucket => ({
      upload: async (filePath, file, options) => {
        storageWrites.push({operation: 'upload', bucket, path: filePath, file, options});
        return {data: {path: filePath}, error: null};
      },
      remove: async paths => {
        storageWrites.push({operation: 'remove', bucket, paths});
        return {data: null, error: null};
      },
      createSignedUrl: async filePath => ({data: {signedUrl: 'https://example.test/' + filePath}, error: null})
    })},
    from(table) {
      let operation = 'select', payload, filters = [], single = false, executed, bounds;
      const execute = () => {
        if (executed) return executed;
        executed = (async () => {
          if (operation !== 'select') writes.push({table, operation, payload: copy(payload), filters: copy(filters)});
          const pausedIndex = pausedRequests.findIndex(request => request.table === table && request.operation === operation);
          if (pausedIndex >= 0) {
            const paused = pausedRequests.splice(pausedIndex, 1)[0];
            paused.notifyStarted();
            await paused.wait;
          }
          const failureIndex = failures.findIndex(f => f.table === table && f.operation === operation);
          if (failureIndex >= 0) return {data: null, error: failures.splice(failureIndex, 1)[0].error};
          let data;
          if (operation === 'insert') {
            const items = (Array.isArray(payload) ? payload : [payload]).map((item, i) => ({id: `inserted-${table}-${tables[table].length + i}`, created_at: '2026-10-11T00:00:00Z', ...copy(item)}));
            tables[table].push(...items);
            data = items;
          } else {
            data = tables[table].filter(row => filters.every(([key, value]) => row[key] === value));
            if (operation === 'update') for (const row of data) Object.assign(row, copy(payload));
          }
          if (operation === 'select' && bounds) data = data.slice(bounds[0], bounds[1] + 1);
          return {data: single ? copy(data[0] ?? null) : copy(data), error: null};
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
  const mathJax = {
    startup: {promise: Promise.resolve()},
    typesetClear: targets => {
      for (const target of targets) operations.push({type: 'clear', id: target.id, text: target.textContent});
    },
    typesetPromise: async targets => {
      for (const target of targets) operations.push({type: 'typeset', id: target.id, text: target.textContent});
    }
  };
  const context = vm.createContext({
    document,
    console: {error() {}, warn() {}, log() {}},
    navigator,
    location: {reload: () => { reloads++; }},
    crypto: {randomUUID: () => 'generated-uuid'},
    URL: {createObjectURL: () => 'blob:test', revokeObjectURL() {}},
    STUDY_OS_CONFIG: {url:"https://fixture.supabase.co",key:"sb_publishable_mockclientonly"},
    supabase: {createClient: () => sb},
    scrollTo() {},
    setTimeout: (callback, delay) => { pendingTimers.push({callback, delay}); return pendingTimers.length; },
    clearTimeout() {},
    setInterval: () => 1,
    clearInterval() {},
    requestAnimationFrame: callback => { queueMicrotask(callback); return 1; },
    cancelAnimationFrame() {},
    queueMicrotask,
    CustomEvent: class { constructor(type, options = {}) { this.type = type; Object.assign(this, options); } },
    Event: class { constructor(type) { this.type = type; } },
    __clipboard: ''
  });
  context.window = context;
  context.addEventListener = (name, handler) => (windowListeners[name] ??= []).push(handler);
  context.dispatchEvent = event => (windowListeners[event.type] ?? []).forEach(handler => handler(event));
  if (math) context.MathJax = mathJax;
  vm.runInContext(appSource, context, {filename: 'app.js'});
  const run = source => vm.runInContext(source, context);
  const seed = ({words = [], mistakes = [], variants = [], sessions = []} = {}) => {
    tables.words = copy(words);
    tables.mistakes = copy(mistakes);
    tables.variant_attempts = copy(variants);
    tables.study_sessions = copy(sessions);
    context.__seed = {sessions: copy(sessions), words: copy(words), mistakes: copy(mistakes), variants: copy(variants)};
    run("user={id:'user-1',email:'student@example.test'};cache=__seed;currentMistake=cache.mistakes[0]||null");
  };
  seed();
  return {
    context, get, run, seed, tables, writes, storageWrites, operations, mathJax,
    get reloads() { return reloads; },
    emitControllerChange() {
      for (const handler of serviceWorkerListeners.controllerchange ?? []) handler({type: 'controllerchange'});
    },
    input(id, value) {
      const target = get(id);
      target.value = value;
      const event = {type: 'input', target};
      target.dispatchEvent(event);
      document.dispatchEvent(event);
    },
    failNext(table, operation, error = {message: 'mock failure', code: 'TEST'}) { failures.push({table, operation, error}); },
    pauseNext(table, operation) {
      let release, notifyStarted;
      const wait = new Promise(resolve => { release = resolve; });
      const started = new Promise(resolve => { notifyStarted = resolve; });
      pausedRequests.push({table, operation, wait, notifyStarted});
      return {release, started};
    },
    async flush() {
      for (let i = 0; i < 20; i++) await Promise.resolve();
      const immediate = pendingTimers.filter(timer => !timer.delay || timer.delay < 100);
      for (const timer of immediate) {
        pendingTimers.splice(pendingTimers.indexOf(timer), 1);
        timer.callback();
      }
      for (let i = 0; i < 20; i++) await Promise.resolve();
    }
  };
}

const mistake = overrides => ({
  id: 'mistake-1', user_id: 'user-1', subject: '高数', image_path: 'user-1/original.png',
  tags: ['极限'], reason: '符号错误', note: '', next_review: '2000-01-01',
  wrong_method: '原错误方式', correct_method: '原正确方式', error_note: '原错误位置',
  stage: 2, reviews: 3, ...overrides
});
const rawText = ' \u00a0α β θ ∑ ∫ ≤ ≥ ≠ ∞ x₂ x² 𝛼 𝑥 🧮 e\u0301 中文“标点” <b>&文本</b> &lt; &amp; &#945;\n$\\alpha_i + x^2$\n$$\n\\frac{1}{2} \\leq x\n$$\n\\\\(字面双反斜线\\\\)\n\t ';

test('计时尚无未保存进度时暂停，继续已等待的 PWA 更新', () => {
  const h=harness({serviceWorker:true});
  h.get('timerStart').onclick();
  h.emitControllerChange();
  assert.equal(h.reloads,0);
  h.get('timerPause').onclick();
  assert.equal(h.run('hasUnsavedChanges()'),false);
  assert.equal(h.reloads,1);
});

test('错误标记恢复到已保存位置后，继续已等待的 PWA 更新', async () => {
  const h=harness({serviceWorker:true});
  h.seed({mistakes:[mistake({marker_x:.25,marker_y:.5})]});
  await h.run("openDetail('mistake-1')");
  h.get('imageWrap').onclick({clientX:75,clientY:150});
  h.emitControllerChange();
  assert.equal(h.reloads,0);
  h.get('imageWrap').onclick({clientX:50,clientY:100});
  assert.equal(h.run('hasUnsavedChanges()'),false);
  assert.equal(h.reloads,1);
});

test('保存分析把编辑框中的 Unicode、公式、HTML 字样和边缘空白原样写入 Supabase', async () => {
  const h = harness();
  h.seed({mistakes: [mistake({marker_x: .25, marker_y: .75})]});
  for (const id of ['wrongMethod', 'correctMethod', 'errorNote']) h.get(id).value = rawText;
  await h.get('saveDetail').onclick();
  const patch = h.writes.find(write => write.table === 'mistakes').payload;
  assert.equal(patch.wrong_method, rawText);
  assert.equal(patch.correct_method, rawText);
  assert.equal(patch.error_note, rawText);
  assert.equal(patch.marker_x, .25);
  assert.equal(patch.marker_y, .75);
});

test('打开详情时编辑框恢复数据库原文，预览不会反向改写原文', async () => {
  const h = harness();
  h.seed({mistakes: [mistake({wrong_method: rawText, correct_method: rawText, error_note: rawText})]});
  await h.run("openDetail('mistake-1')");
  await h.flush();
  for (const id of ['wrongMethod', 'correctMethod', 'errorNote']) assert.equal(h.get(id).value, rawText);
  assert.equal(h.tables.mistakes[0].wrong_method, rawText);
  assert.equal(h.writes.length, 0);
});

test('真实 textarea 换行规范化后，未编辑保存仍保留数据库 CRLF 原文', async () => {
  const h = harness();
  const raw = rawText.replace(/\n/g, '\r\n');
  h.seed({mistakes: [mistake({wrong_method: raw, correct_method: raw, error_note: raw})]});
  await h.run("openDetail('mistake-1')");
  await h.flush();
  for (const id of ['wrongMethod', 'correctMethod', 'errorNote']) assert.equal(h.get(id).value, rawText);
  assert.equal(h.get('wrongMethodPreview').textContent, raw);
  await h.get('saveDetail').onclick();
  const patch = h.writes.find(write => write.table === 'mistakes').payload;
  assert.equal(patch.wrong_method, raw);
  assert.equal(patch.correct_method, raw);
  assert.equal(patch.error_note, raw);
});

test('部分回填不改变未提供字段的数据库 CRLF 原文', async () => {
  const h = harness();
  const raw = rawText.replace(/\n/g, '\r\n');
  h.seed({mistakes: [mistake({wrong_method: raw, correct_method: '旧正确方式', error_note: raw})]});
  await h.run("openDetail('mistake-1')");
  h.get('aiBackfillText').value = '正确方式 ||| 新正确方式 $\\alpha_i$\n  保留正文空白  ';
  await h.get('applyAIBackfill').onclick();
  const patch = h.writes.find(write => write.table === 'mistakes').payload;
  assert.equal(patch.wrong_method, raw);
  assert.equal(patch.error_note, raw);
  assert.equal(patch.correct_method, '新正确方式 $\\alpha_i$\n  保留正文空白  ');
  assert.equal(h.get('wrongMethod').value, rawText);
  assert.equal(h.get('errorNote').value, rawText);
});

test('编辑载入的 CRLF 字段后保存最新编辑值', async () => {
  const h = harness();
  const raw = rawText.replace(/\n/g, '\r\n');
  h.seed({mistakes: [mistake({wrong_method: raw, correct_method: raw, error_note: raw})]});
  await h.run("openDetail('mistake-1')");
  h.get('wrongMethod').value = rawText + '\n用户新写的 $x^3$';
  h.get('wrongMethod').dispatchEvent({type: 'input'});
  await h.get('saveDetail').onclick();
  const patch = h.writes.find(write => write.table === 'mistakes').payload;
  assert.equal(patch.wrong_method, rawText + '\n用户新写的 $x^3$');
  assert.equal(patch.correct_method, raw);
  assert.equal(patch.error_note, raw);
});

test('保存 A 期间打开 B，A 的分析只更新 A，不覆盖 B 编辑框或回填输入', async () => {
  const h = harness();
  const rawB = ' B原文\r\n$\\beta$\r\n  ';
  h.seed({mistakes: [mistake(), mistake({id: 'mistake-2', wrong_method: rawB, correct_method: rawB, error_note: rawB})]});
  await h.run("openDetail('mistake-1')");
  h.get('wrongMethod').value = 'A新增分析 $\\alpha$';
  const paused = h.pauseNext('mistakes', 'update');
  const saving = h.get('saveDetail').onclick();
  await paused.started;
  await h.run("openDetail('mistake-2')");
  h.get('aiBackfillText').value = '正确方式 ||| B正在准备回填';
  paused.release();
  await saving;
  assert.equal(h.tables.mistakes[0].wrong_method, 'A新增分析 $\\alpha$');
  assert.equal(h.tables.mistakes[1].wrong_method, rawB);
  assert.equal(h.run('currentMistake.id'), 'mistake-2');
  assert.equal(h.run('currentMistake.wrong_method'), rawB);
  assert.equal(h.get('wrongMethod').value, rawB.replace(/\r\n?/g, '\n'));
  assert.equal(h.get('aiBackfillText').value, '正确方式 ||| B正在准备回填');
});

test('A 的 AI 回填保存延迟时切换 B，不合并 A 分析或清空 B 的新回填内容', async () => {
  const h = harness();
  const rawB = ' B原文\r\n$\\beta$\r\n  ';
  h.seed({mistakes: [mistake(), mistake({id: 'mistake-2', wrong_method: rawB, correct_method: rawB, error_note: rawB})]});
  await h.run("openDetail('mistake-1')");
  h.get('aiBackfillText').value = '错误方式 ||| A的AI分析 $\\alpha$';
  const paused = h.pauseNext('mistakes', 'update');
  const saving = h.get('applyAIBackfill').onclick();
  await paused.started;
  await h.run("openDetail('mistake-2')");
  h.get('wrongMethod').value = 'B尚未保存的用户编辑';
  h.get('aiBackfillText').value = '正确方式 ||| B的新回填内容';
  paused.release();
  await saving;
  assert.equal(h.tables.mistakes[0].wrong_method, 'A的AI分析 $\\alpha$');
  assert.equal(h.tables.mistakes[1].wrong_method, rawB);
  assert.equal(h.run('currentMistake.id'), 'mistake-2');
  assert.equal(h.run('currentMistake.wrong_method'), rawB);
  assert.equal(h.get('wrongMethod').value, 'B尚未保存的用户编辑');
  assert.equal(h.get('correctMethod').value, rawB.replace(/\r\n?/g, '\n'));
  assert.equal(h.get('aiBackfillText').value, '正确方式 ||| B的新回填内容');
});

test('AI 保存过程中粘贴的新回填内容在保存完成后仍保留', async () => {
  const h = harness();
  h.seed({mistakes: [mistake()]});
  await h.run("openDetail('mistake-1')");
  h.get('aiBackfillText').value = '错误方式 ||| 第一次回填';
  const paused = h.pauseNext('mistakes', 'update');
  const saving = h.get('applyAIBackfill').onclick();
  await paused.started;
  h.get('aiBackfillText').value = '正确方式 ||| 下一次回填';
  paused.release();
  await saving;
  assert.equal(h.tables.mistakes[0].wrong_method, '第一次回填');
  assert.equal(h.get('aiBackfillText').value, '正确方式 ||| 下一次回填');
});

test('分析预览使用 textContent，保留原文，并先清理旧 MathJax 内容再重新排版', async () => {
  const h = harness();
  h.get('wrongMethod').value = rawText;
  await h.run("renderMathPreview('wrongMethod','wrongMethodPreview')");
  await h.flush();
  const rendered = h.operations.filter(op => op.id === 'wrongMethodPreview');
  const textIndex = rendered.findIndex(op => op.type === 'text' && op.text === rawText);
  const clearIndex = rendered.findIndex(op => op.type === 'clear');
  const typesetIndex = rendered.findIndex(op => op.type === 'typeset' && op.text === rawText);
  assert.ok(clearIndex >= 0 && clearIndex < textIndex, 'clear must happen before replacing old math');
  assert.ok(typesetIndex > textIndex, 'typeset must read safe text after insertion');
  assert.equal(rendered.filter(op => op.type === 'html').length, 0);
  assert.equal(h.get('wrongMethod').value, rawText);
});

test('ChatGPT 回填支持多行 $$、CRLF、NBSP 和所有字段的原始正文', async () => {
  const h = harness();
  h.seed({mistakes: [mistake()]});
  const wrong = '  α\u00a0x₂ <script>字面文本</script>\r\n$$\r\n\\frac{x^2}{1+x} \\leq 0\r\n$$\r\n  保留缩进  ';
  const correct = '先比较 $a < b$\r\n再算 ∫₀¹，保持中文标点。 ';
  const location = '第二行\r\n $\\theta_i$ \r\n\t ';
  h.get('aiBackfillText').value = `知识点 ||| 极限；  函数\u00a0分析\r\n错误方式 ||| ${wrong}\r\n正确方式 ||| ${correct}\r\n错误位置说明 ||| ${location}`;
  await h.get('applyAIBackfill').onclick();
  const patch = h.writes.find(write => write.table === 'mistakes').payload;
  assert.equal(patch.wrong_method, wrong);
  assert.equal(patch.correct_method, correct);
  assert.equal(patch.error_note, location);
  assert.deepEqual(patch.tags, ['极限', '函数\u00a0分析']);
  assert.equal(h.get('wrongMethod').value, wrong.replace(/\r\n?/g, '\n'));
  assert.equal(h.get('correctMethod').value, correct.replace(/\r\n?/g, '\n'));
  assert.equal(h.get('errorNote').value, location.replace(/\r\n?/g, '\n'));
  assert.equal(h.get('aiBackfillText').value, '');
});

test('ChatGPT 空字段可以清空，未出现字段保留已有编辑文本', async () => {
  const h = harness();
  h.seed({mistakes: [mistake()]});
  h.get('wrongMethod').value = '已有错误方式';
  h.get('correctMethod').value = rawText;
  h.get('errorNote').value = '已有说明';
  h.get('aiBackfillText').value = '错误方式 ||| \n错误位置说明 ||| 新说明';
  await h.get('applyAIBackfill').onclick();
  const patch = h.writes.find(write => write.table === 'mistakes').payload;
  assert.equal(patch.wrong_method, '');
  assert.equal(patch.correct_method, rawText);
  assert.equal(patch.error_note, '新说明');
});

test('重复回填标签拒绝保存，避免覆盖另一段正文', async () => {
  const h = harness();
  h.seed({mistakes: [mistake()]});
  const input = '错误方式 ||| 第一段\n错误方式 ||| 第二段';
  h.get('aiBackfillText').value = input;
  await h.get('applyAIBackfill').onclick();
  assert.equal(h.writes.length, 0);
  assert.equal(h.get('aiBackfillText').value, input);
});

test('AI 知识点去除标签边缘空白，并保留 LaTeX 分号命令和公式内空白', async () => {
  const h = harness();
  h.seed({mistakes: [mistake()]});
  h.get('aiBackfillText').value = '知识点 |||  $a\\; b$ ； $\\{x; y\\}$ ; \t积分\n ';
  await h.get('applyAIBackfill').onclick();
  const patch = h.writes.find(write => write.table === 'mistakes').payload;
  assert.deepEqual(patch.tags, ['$a\\; b$', '$\\{x; y\\}$', '积分']);
});

test('手动知识点去除最终标签边缘空白并过滤空标签', () => {
  const h = harness();
  h.context.__tags = ' 极限， 积分 , \t ,\n ';
  assert.deepEqual(copy(h.run('parseTags(__tags)')), ['极限', '积分']);
});

test('手动知识点保留所有支持的公式分隔符内部逗号与空白', () => {
  const h = harness();
  h.context.__tags = ' $(a, b)$ ， $$x, y$$ , \\(a, b\\) ， \\[x, y\\] , 积分 ';
  assert.deepEqual(copy(h.run('parseTags(__tags)')), ['$(a, b)$', '$$x, y$$', '\\(a, b\\)', '\\[x, y\\]', '积分']);
});

test('AI 知识点保留所有支持的公式分隔符内部中文与英文分号', () => {
  const h = harness();
  h.context.__tags = ' $a; b$ ； $$x； y$$ ; \\(a; b\\) ； \\[x； y\\] ; 积分 ';
  assert.deepEqual(copy(h.run("splitTextTags(__tags,'；;')")), ['$a; b$', '$$x； y$$', '\\(a; b\\)', '\\[x； y\\]', '积分']);
});

test('无效回填格式保留输入且不写数据库', async () => {
  const h = harness();
  h.seed({mistakes: [mistake()]});
  h.get('aiBackfillText').value = rawText;
  await h.get('applyAIBackfill').onclick();
  assert.equal(h.writes.length, 0);
  assert.equal(h.get('aiBackfillText').value, rawText);
});

test('回填保存失败保留完整输入，以便用户重试', async () => {
  const h = harness();
  h.seed({mistakes: [mistake()]});
  h.failNext('mistakes', 'update');
  const input = `错误方式 ||| ${rawText}`;
  h.get('aiBackfillText').value = input;
  await h.get('applyAIBackfill').onclick();
  assert.equal(h.get('aiBackfillText').value, input);
  assert.equal(h.tables.mistakes[0].wrong_method, '原错误方式');
});

test('保存变式题和作答沿用 trim，并保留正文内部公式与多行', async () => {
  const h = harness();
  h.seed({mistakes: [mistake()]});
  h.get('variantLevel').value = '2';
  h.get('variantQuestion').value = rawText;
  h.get('variantAnswer').value = rawText;
  await h.get('saveVariant').onclick();
  const payload = h.writes.find(write => write.table === 'variant_attempts').payload;
  assert.equal(payload.question, rawText.trim());
  assert.equal(payload.answer, rawText.trim());
  assert.equal(payload.level, 2);
  assert.equal(payload.source_mistake_id, 'mistake-1');
});

test('空白变式题仍被拦截', async () => {
  const h = harness();
  h.seed({mistakes: [mistake()]});
  h.get('variantQuestion').value = ' \n\t ';
  await h.get('saveVariant').onclick();
  assert.equal(h.writes.length, 0);
});

test('空白变式作答沿用原行为保存为 null', async () => {
  const h = harness();
  h.seed({mistakes: [mistake()]});
  h.get('variantQuestion').value = '  $x^2$  ';
  h.get('variantAnswer').value = ' \n\t ';
  await h.get('saveVariant').onclick();
  const payload = h.writes.find(write => write.table === 'variant_attempts').payload;
  assert.equal(payload.question, '$x^2$');
  assert.equal(payload.answer, null);
});

test('普通错题备注沿用 trim，上传与关联仍走原 Storage bucket', async () => {
  const h = harness();
  h.seed();
  h.context.__photo = {name: 'original.png', type: 'image/png', size: 1024};
  h.run('mistakePhotoFile=__photo;compressImage=async file=>({file,compressed:false})');
  h.get('mSubject').value = '高数';
  h.get('mTags').value = '极限， 积分 ';
  h.get('mReason').value = '符号错误';
  h.get('mNote').value = rawText;
  await h.run('saveMistakeCloud(false)');
  const payload = h.writes.find(write => write.table === 'mistakes').payload;
  assert.equal(payload.note, rawText.trim());
  assert.equal(payload.image_path, 'user-1/generated-uuid.png');
  assert.deepEqual(payload.tags, ['极限', '积分']);
  assert.equal(h.storageWrites[0].bucket, 'mistake-images');
});

test('计时任务沿用 trim 并继续写 25 分钟学习记录', async () => {
  const h = harness();
  h.get('timerSubject').value = '高数';
  h.get('timerTask').value = rawText;
  await h.run('finishTimer()');
  const payload = h.writes.find(write => write.table === 'study_sessions').payload;
  assert.equal(payload.task, rawText.trim());
  assert.equal(payload.minutes, 25);
  assert.equal(h.get('timerDisplay').textContent, '25:00');
});

test('单词解析沿用释义 trim 和空白折叠，保留 Unicode 与 LaTeX，重复词仍跳过', async () => {
  const h = harness();
  h.seed({words: [{id: 'word-1', user_id: 'user-1', word: 'existing', meaning: '已有', next_review: '2000-01-01'}]});
  const meaning = ' α\u00a0β <tag> &，；｜\n$\\theta_1$\n尾部  ';
  const normalizedMeaning = meaning.trim().replace(/\s+/g, ' ');
  h.context.__bulk = `fresh ||| ${meaning}\nexisting ||| 重复`;
  const parsed = h.run('splitPairs(__bulk)');
  assert.equal(parsed[0].meaning, normalizedMeaning);
  await h.run('saveWords(splitPairs(__bulk))');
  const inserts = h.writes.filter(write => write.table === 'words');
  assert.equal(inserts.length, 1);
  assert.equal(inserts[0].payload.word, 'fresh');
  assert.equal(inserts[0].payload.meaning, normalizedMeaning);
});

test('单词解析兼容全角和单竖线分隔，普通释义中的全角符号不被改写', () => {
  const h = harness();
  h.context.__bulk = ' fresh ｜  α｜β\n existing ｜\t$\\theta_1$ ';
  assert.deepEqual(copy(h.run('splitPairs(__bulk)')), [
    {word: 'fresh', meaning: 'α｜β'},
    {word: 'existing', meaning: '$\\theta_1$'}
  ]);
  h.context.__bulk = ' fresh ｜｜｜  α｜β\r\n existing |||\t$\\theta_1$ ';
  assert.deepEqual(copy(h.run('splitPairs(__bulk)')), [
    {word: 'fresh', meaning: 'α｜β'},
    {word: 'existing', meaning: '$\\theta_1$'}
  ]);
});

test('直接保存单词释义沿用 trim，保留正文内部空白', async () => {
  const h = harness();
  h.context.__rows = [{word: ' fresh ', meaning: ' \nα  β\n$\\theta_1$\t '}];
  await h.run('saveWords(__rows)');
  const payload = h.writes.find(write => write.table === 'words').payload;
  assert.equal(payload.word, 'fresh');
  assert.equal(payload.meaning, h.context.__rows[0].meaning.trim());
});

for (const [grade, expectedStage, days] of [['know', 3, 15], ['fuzzy', 2, 4], ['no', 1, 1]]) {
  test(`单词复习 ${grade} 保持阶段、复习次数与日期调度`, async () => {
    const h = harness();
    h.seed({words: [{id: 'word-1', user_id: 'user-1', word: 'alpha', meaning: 'α', stage: 2, reviews: 3, next_review: '2000-01-01'}]});
    await h.run(`gradeWord('word-1','${grade}')`);
    const patch = h.writes[0].payload;
    assert.equal(patch.stage, expectedStage);
    assert.equal(patch.reviews, 4);
    assert.equal(patch.last_grade, grade);
    assert.equal(patch.next_review, h.run(`addDays(today(),${days})`));
  });
}

for (const [grade, expectedStage, days] of [['good', 3, 15], ['hard', 2, 4], ['again', 1, 1]]) {
  test(`错题复习 ${grade} 保持阶段、复习次数与日期调度`, async () => {
    const h = harness();
    h.seed({mistakes: [mistake()]});
    await h.run(`gradeMistake('mistake-1','${grade}')`);
    const patch = h.writes[0].payload;
    assert.equal(patch.stage, expectedStage);
    assert.equal(patch.reviews, 4);
    assert.equal(patch.last_grade, grade);
    assert.equal(patch.next_review, h.run(`addDays(today(),${days})`));
  });
}

test('正确或未评变式不会进入错题本，错误和依赖提示仍能关联原题', async () => {
  for (const result of ['correct', null, 'wrong', 'assisted']) {
    const h = harness();
    h.seed({mistakes: [mistake()], variants: [{id: 'variant-1', user_id: 'user-1', source_mistake_id: 'mistake-1', level: 2, question: rawText, answer: rawText, result}]});
    await h.run("promoteVariant('variant-1')");
    const inserts = h.writes.filter(write => write.table === 'mistakes' && write.operation === 'insert');
    if (result === 'correct' || result === null) assert.equal(inserts.length, 0);
    else {
      assert.equal(inserts.length, 1);
      assert.equal(inserts[0].payload.source_mistake_id, 'mistake-1');
      assert.equal(inserts[0].payload.image_path, 'user-1/original.png');
      assert.ok(inserts[0].payload.note.includes(rawText));
      assert.equal(h.tables.variant_attempts[0].promoted_mistake_id, 'generated-uuid');
    }
  }
});

test('变式评价继续保存结果并保留原题和作答', async () => {
  const h = harness();
  h.seed({mistakes: [mistake()], variants: [{id: 'variant-1', user_id: 'user-1', source_mistake_id: 'mistake-1', level: 1, question: rawText, answer: rawText, result: null}]});
  await h.run("gradeVariant('variant-1','assisted')");
  assert.equal(h.tables.variant_attempts[0].result, 'assisted');
  assert.equal(h.tables.variant_attempts[0].question, rawText);
  assert.equal(h.tables.variant_attempts[0].answer, rawText);
});

test('MathJax 不可用时仍保留可读原文，保存不依赖外部公式 CDN', async () => {
  const h = harness({math: false});
  h.seed({mistakes: [mistake()]});
  h.get('wrongMethod').value = rawText;
  h.run("renderMathPreview('wrongMethod','wrongMethodPreview')");
  await h.flush();
  assert.equal(h.get('wrongMethodPreview').textContent, rawText);
  await h.get('saveDetail').onclick();
  assert.equal(h.writes[0].payload.wrong_method, rawText);
});

test('快速编辑在多个展示区域中串行重新排版，最终显示最新输入', async () => {
  const h = harness();
  const deferred = [], observed = [];
  let active = 0, maxActive = 0;
  h.mathJax.typesetPromise = targets => {
    active++;
    maxActive = Math.max(maxActive, active);
    observed.push(targets.map(target => ({id: target.id, text: target.textContent})));
    return new Promise(resolve => deferred.push(() => { active--; resolve(); }));
  };
  h.get('wrongMethod').value = '$x^2$ 第一版';
  h.get('correctMethod').value = '$\\alpha_i$';
  h.run('renderAllMathPreviews()');
  await h.flush();
  assert.equal(observed.length, 1);
  h.get('wrongMethod').value = '$$\\int_0^1 x\\,dx$$ 最终版本';
  h.run('renderAllMathPreviews()');
  await h.flush();
  assert.equal(observed.length, 1, 'a previous typeset is still pending');
  deferred.shift()();
  await h.flush();
  assert.equal(observed.length, 2);
  assert.equal(maxActive, 1);
  assert.ok(observed[1].some(entry => entry.id === 'wrongMethodPreview' && entry.text === '$$\\int_0^1 x\\,dx$$ 最终版本'));
  deferred.shift()();
  await h.flush();
  assert.equal(h.get('wrongMethodPreview').textContent, '$$\\int_0^1 x\\,dx$$ 最终版本');
  assert.equal(h.get('wrongMethod').value, '$$\\int_0^1 x\\,dx$$ 最终版本');
});

test('MathJax 晚于动态内容加载完成时补充排版已显示的原文', async () => {
  const h = harness({math: false});
  h.get('wrongMethod').value = rawText;
  h.run("renderMathPreview('wrongMethod','wrongMethodPreview')");
  await h.flush();
  assert.equal(h.get('wrongMethodPreview').textContent, rawText);
  h.context.MathJax = h.mathJax;
  h.context.dispatchEvent({type: 'mathjax-ready'});
  await h.flush();
  assert.ok(h.operations.some(op => op.id === 'wrongMethodPreview' && op.type === 'typeset' && op.text === rawText));
  assert.equal(h.get('wrongMethod').value, rawText);
});

test('MathJax 排版失败恢复原文，不改写编辑框或数据库', async () => {
  const h = harness();
  h.mathJax.typesetPromise = async () => { throw new Error('mock typeset failure'); };
  h.get('wrongMethod').value = rawText;
  h.run("renderMathPreview('wrongMethod','wrongMethodPreview')");
  await h.flush();
  assert.equal(h.get('wrongMethodPreview').textContent, rawText);
  assert.equal(h.get('wrongMethod').value, rawText);
  assert.equal(h.writes.length, 0);
});

for (const failure of ['startup', 'clear']) {
  test(`MathJax ${failure} 失败时动态展示仍立即回退到最新原文`, async () => {
    const h = harness();
    h.get('wrongMethodPreview').textContent = '旧内容';
    if (failure === 'startup') h.mathJax.startup.promise = Promise.reject(new Error('mock startup failure'));
    else h.mathJax.typesetClear = () => { throw new Error('mock clear failure'); };
    h.get('wrongMethod').value = rawText;
    h.run("renderMathPreview('wrongMethod','wrongMethodPreview')");
    await h.flush();
    assert.equal(h.get('wrongMethodPreview').textContent, rawText);
    assert.equal(h.get('wrongMethod').value, rawText);
  });
}

test('PWA 更新不被登录框、搜索框或其他普通输入阻止，且只刷新一次', () => {
  const h = harness({serviceWorker: true});
  h.input('email', 'student@example.test');
  h.input('password', 'password');
  h.input('search', '极限');
  h.input('untrackedInput', '普通输入');
  assert.equal(h.run('hasUnsavedChanges()'), false);
  h.emitControllerChange();
  h.emitControllerChange();
  assert.equal(h.reloads, 1);
});

test('PWA 首次安装获得 controller 时不自动刷新', () => {
  const h = harness({serviceWorker: true, controlled: false});
  h.emitControllerChange();
  assert.equal(h.reloads, 0);
});

test('详情修改撤回至原文后恢复 clean，并继续已等待的 PWA 更新', async () => {
  const h = harness({serviceWorker: true});
  const raw = rawText.replace(/\n/g, '\r\n');
  h.seed({mistakes: [mistake({wrong_method: raw})]});
  await h.run("openDetail('mistake-1')");
  assert.equal(h.run('hasUnsavedChanges()'), false, 'textarea 换行规范化不能被误判为编辑');
  const visible = h.get('wrongMethod').value;
  h.input('wrongMethod', visible + '新增分析');
  assert.equal(h.run('hasUnsavedChanges()'), true);
  h.emitControllerChange();
  assert.equal(h.reloads, 0);
  h.input('wrongMethod', visible);
  await h.flush();
  assert.equal(h.run('hasUnsavedChanges()'), false);
  assert.equal(h.reloads, 1);
  assert.equal(h.writes.length, 0);
});

test('详情保存成功后恢复 clean，并自动继续已等待的 PWA 更新', async () => {
  const h = harness({serviceWorker: true});
  h.seed({mistakes: [mistake()]});
  await h.run("openDetail('mistake-1')");
  h.input('wrongMethod', rawText);
  h.emitControllerChange();
  assert.equal(h.reloads, 0);
  await h.get('saveDetail').onclick();
  assert.equal(h.tables.mistakes[0].wrong_method, rawText);
  assert.equal(h.run('hasUnsavedChanges()'), false);
  assert.equal(h.reloads, 1);
});

test('详情保存失败后保持 dirty，不刷新；重试成功后允许更新', async () => {
  const h = harness({serviceWorker: true});
  h.seed({mistakes: [mistake()]});
  await h.run("openDetail('mistake-1')");
  h.input('wrongMethod', '尚未同步的分析');
  h.emitControllerChange();
  h.failNext('mistakes', 'update');
  await h.get('saveDetail').onclick();
  assert.equal(h.run('hasUnsavedChanges()'), true);
  assert.equal(h.reloads, 0);
  assert.equal(h.get('wrongMethod').value, '尚未同步的分析');
  await h.get('saveDetail').onclick();
  assert.equal(h.run('hasUnsavedChanges()'), false);
  assert.equal(h.reloads, 1);
});

test('详情请求期间再次编辑不能被旧保存请求标为 clean', async () => {
  const h = harness({serviceWorker: true});
  h.seed({mistakes: [mistake()]});
  await h.run("openDetail('mistake-1')");
  h.input('wrongMethod', '第一次分析');
  const paused = h.pauseNext('mistakes', 'update');
  const saving = h.get('saveDetail').onclick();
  await paused.started;
  h.input('wrongMethod', '保存过程中新增的分析');
  h.emitControllerChange();
  paused.release();
  await saving;
  assert.equal(h.tables.mistakes[0].wrong_method, '第一次分析');
  assert.equal(h.get('wrongMethod').value, '保存过程中新增的分析');
  assert.equal(h.run('hasUnsavedChanges()'), true);
  assert.equal(h.reloads, 0);
  await h.get('saveDetail').onclick();
  assert.equal(h.run('hasUnsavedChanges()'), false);
  assert.equal(h.reloads, 1);
});

test('即使内容本来 clean，PWA 更新也等待进行中的保存请求完成', async () => {
  const h = harness({serviceWorker: true});
  h.seed({mistakes: [mistake()]});
  await h.run("openDetail('mistake-1')");
  assert.equal(h.run('hasUnsavedChanges()'), false);
  const paused = h.pauseNext('mistakes', 'update');
  const saving = h.get('saveDetail').onclick();
  await paused.started;
  h.emitControllerChange();
  assert.equal(h.reloads, 0);
  paused.release();
  await saving;
  assert.equal(h.run('hasUnsavedChanges()'), false);
  assert.equal(h.reloads, 1);
});

test('AI 回填输入在保存前保护更新，回填成功后恢复 clean', async () => {
  const h = harness({serviceWorker: true});
  h.seed({mistakes: [mistake()]});
  await h.run("openDetail('mistake-1')");
  h.input('aiBackfillText', '错误方式 ||| 新AI分析 $\\alpha_i$');
  assert.equal(h.run('hasUnsavedChanges()'), true);
  h.emitControllerChange();
  assert.equal(h.reloads, 0);
  await h.get('applyAIBackfill').onclick();
  assert.equal(h.get('aiBackfillText').value, '');
  assert.equal(h.run('hasUnsavedChanges()'), false);
  assert.equal(h.reloads, 1);
});

test('AI 回填失败或格式无效都保持输入和 dirty，禁止自动更新', async () => {
  for (const invalid of [false, true]) {
    const h = harness({serviceWorker: true});
    h.seed({mistakes: [mistake()]});
    await h.run("openDetail('mistake-1')");
    const input = invalid ? '尚未整理的 AI 回填' : '错误方式 ||| 尚未保存的 AI 分析';
    h.input('aiBackfillText', input);
    h.emitControllerChange();
    if (!invalid) h.failNext('mistakes', 'update');
    await h.get('applyAIBackfill').onclick();
    assert.equal(h.get('aiBackfillText').value, input);
    assert.equal(h.run('hasUnsavedChanges()'), true);
    assert.equal(h.reloads, 0);
  }
});

test('AI 请求期间新的正文或回填输入继续保持 dirty', async () => {
  for (const edit of ['wrongMethod', 'aiBackfillText']) {
    const h = harness({serviceWorker: true});
    h.seed({mistakes: [mistake()]});
    await h.run("openDetail('mistake-1')");
    h.input('aiBackfillText', '错误方式 ||| 第一次 AI 分析');
    const paused = h.pauseNext('mistakes', 'update');
    const saving = h.get('applyAIBackfill').onclick();
    await paused.started;
    const updated = edit === 'wrongMethod' ? '请求期间新增的分析' : '正确方式 ||| 下一次回填';
    h.input(edit, updated);
    h.emitControllerChange();
    paused.release();
    await saving;
    assert.equal(h.tables.mistakes[0].wrong_method, '第一次 AI 分析');
    assert.equal(h.get(edit).value, updated);
    assert.equal(h.run('hasUnsavedChanges()'), true);
    assert.equal(h.reloads, 0);
  }
});

test('错误位置标记属于未保存编辑，保存成功后允许 PWA 更新', async () => {
  const h = harness({serviceWorker: true});
  h.seed({mistakes: [mistake({marker_x: .25, marker_y: .75})]});
  await h.run("openDetail('mistake-1')");
  h.get('imageWrap').onclick({clientX: 100, clientY: 100});
  assert.equal(h.run('hasUnsavedChanges()'), true);
  h.emitControllerChange();
  assert.equal(h.reloads, 0);
  await h.get('saveDetail').onclick();
  assert.equal(h.tables.mistakes[0].marker_x, .5);
  assert.equal(h.tables.mistakes[0].marker_y, .5);
  assert.equal(h.run('hasUnsavedChanges()'), false);
  assert.equal(h.reloads, 1);
});

test('保存期间再次移动错误位置标记，不丢失新标记或错误恢复 clean', async () => {
  const h = harness({serviceWorker: true});
  h.seed({mistakes: [mistake({marker_x: .25, marker_y: .75})]});
  await h.run("openDetail('mistake-1')");
  h.get('imageWrap').onclick({clientX: 100, clientY: 100});
  const paused = h.pauseNext('mistakes', 'update');
  const saving = h.get('saveDetail').onclick();
  await paused.started;
  h.get('imageWrap').onclick({clientX: 150, clientY: 150});
  h.emitControllerChange();
  paused.release();
  await saving;
  assert.equal(h.tables.mistakes[0].marker_x, .5);
  assert.equal(h.run('currentMistake.marker_x'), .75);
  assert.equal(h.run('currentMistake.marker_y'), .75);
  assert.equal(h.run('hasUnsavedChanges()'), true);
  assert.equal(h.reloads, 0);
});

test('进行中或暂停后的计时进度阻止更新，重置后允许更新', () => {
  const h = harness({serviceWorker: true});
  h.get('timerStart').onclick();
  assert.equal(h.run('hasUnsavedChanges()'), true);
  h.emitControllerChange();
  assert.equal(h.reloads, 0);
  h.run('timer.left=1400');
  h.get('timerPause').onclick();
  assert.equal(h.run('hasUnsavedChanges()'), true);
  assert.equal(h.reloads, 0);
  h.get('timerReset').onclick();
  assert.equal(h.run('hasUnsavedChanges()'), false);
  assert.equal(h.reloads, 1);
});

test('学习任务保存成功后保留可复用表单内容，但不再阻止 PWA 更新', async () => {
  const h = harness({serviceWorker: true});
  h.input('timerSubject', '高数');
  h.input('timerTask', '极限基础题 5 道');
  h.emitControllerChange();
  assert.equal(h.reloads, 0);
  await h.run('finishTimer()');
  assert.equal(h.get('timerTask').value, '极限基础题 5 道');
  assert.equal(h.run('hasUnsavedChanges()'), false);
  assert.equal(h.reloads, 1);
});

test('学习任务保存失败后保持 dirty，禁止自动更新', async () => {
  const h = harness({serviceWorker: true});
  h.input('timerTask', '未保存的任务');
  h.run('timer.left=1200');
  h.emitControllerChange();
  h.failNext('study_sessions', 'insert');
  await h.run('finishTimer()');
  assert.equal(h.run('hasUnsavedChanges()'), true);
  assert.equal(h.reloads, 0);
});

test('单词批量保存成功后清空已同步输入并允许 PWA 更新', async () => {
  const h = harness({serviceWorker: true});
  h.input('bulkWords', 'fresh ||| 新的');
  h.get('parseWords').onclick();
  h.emitControllerChange();
  assert.equal(h.reloads, 0);
  await h.get('saveParsedWords').onclick();
  assert.equal(h.get('bulkWords').value, '');
  assert.equal(h.run('hasUnsavedChanges()'), false);
  assert.equal(h.reloads, 1);
});

test('单词写入失败保留未同步输入并阻止 PWA 更新', async () => {
  const h = harness({serviceWorker: true});
  const input = 'fresh ||| 尚未同步';
  h.input('bulkWords', input);
  h.get('parseWords').onclick();
  h.emitControllerChange();
  h.failNext('words', 'insert');
  await h.get('saveParsedWords').onclick();
  assert.equal(h.get('bulkWords').value, input);
  assert.equal(h.run('hasUnsavedChanges()'), true);
  assert.equal(h.reloads, 0);
});

test('普通错题保存成功后保留可复用输入，但恢复 clean 并允许 PWA 更新', async () => {
  const h = harness({serviceWorker: true});
  h.context.__photo = {name: 'original.png', type: 'image/png', size: 1024};
  h.run('mistakePhotoFile=__photo;compressImage=async file=>({file,compressed:false})');
  h.input('mSubject', '高数');
  h.input('mTags', '极限， 积分');
  h.input('mReason', '符号错误');
  h.input('mNote', '普通备注');
  h.emitControllerChange();
  assert.equal(h.reloads, 0);
  await h.get('saveMistake').onclick();
  assert.equal(h.get('mNote').value, '普通备注');
  assert.equal(h.run('hasUnsavedChanges()'), false);
  assert.equal(h.reloads, 1);
});

test('变式保存成功清空已保存正文，并允许 PWA 更新', async () => {
  const h = harness({serviceWorker: true});
  h.seed({mistakes: [mistake()]});
  await h.run("openDetail('mistake-1')");
  h.input('variantLevel', '2');
  h.input('variantQuestion', '$x^2$ 变式题');
  h.input('variantAnswer', '我的作答');
  h.emitControllerChange();
  assert.equal(h.reloads, 0);
  await h.get('saveVariant').onclick();
  assert.equal(h.get('variantQuestion').value, '');
  assert.equal(h.get('variantAnswer').value, '');
  assert.equal(h.run('hasUnsavedChanges()'), false);
  assert.equal(h.reloads, 1);
});

test('变式保存请求中新增正文保持 dirty，不被清空或自动刷新', async () => {
  const h = harness({serviceWorker: true});
  h.seed({mistakes: [mistake()]});
  await h.run("openDetail('mistake-1')");
  h.input('variantLevel', '2');
  h.input('variantQuestion', '第一次变式题');
  const paused = h.pauseNext('variant_attempts', 'insert');
  const saving = h.get('saveVariant').onclick();
  await paused.started;
  h.input('variantQuestion', '下一次变式题');
  h.emitControllerChange();
  paused.release();
  await saving;
  assert.equal(h.tables.variant_attempts[0].question, '第一次变式题');
  assert.equal(h.get('variantQuestion').value, '下一次变式题');
  assert.equal(h.run('hasUnsavedChanges()'), true);
  assert.equal(h.reloads, 0);
});

test('Supabase real 标记精度规范化后，保存及云端同步仍恢复 clean', async () => {
  const h = harness({serviceWorker: true});
  const marker = .333333333333;
  h.seed({mistakes: [mistake({marker_x: marker, marker_y: marker})]});
  await h.run("openDetail('mistake-1')");
  assert.equal(h.run('hasUnsavedChanges()'), false);
  const paused = h.pauseNext('mistakes', 'select');
  const saving = h.get('saveDetail').onclick();
  await paused.started;
  h.emitControllerChange();
  assert.equal(h.reloads, 0, '更新等待保存后的数据库同步');
  h.tables.mistakes[0].marker_x = Math.fround(marker);
  h.tables.mistakes[0].marker_y = Math.fround(marker);
  paused.release();
  await saving;
  assert.equal(h.tables.mistakes[0].marker_x, Math.fround(marker));
  assert.equal(h.run('currentMistake.marker_x'), marker);
  assert.equal(h.run('hasUnsavedChanges()'), false);
  assert.equal(h.reloads, 1);
});

test('云端同步确认详情正文后允许更新，仍保护其他未保存表单', async () => {
  for (const otherDraft of [false, true]) {
    const h = harness({serviceWorker: true});
    h.seed({mistakes: [mistake()]});
    await h.run("openDetail('mistake-1')");
    h.input('wrongMethod', rawText);
    if (otherDraft) h.input('mNote', '未保存的普通错题备注');
    h.emitControllerChange();
    assert.equal(h.reloads, 0);
    h.tables.mistakes[0].wrong_method = rawText;
    await h.run('loadAll()');
    assert.equal(h.get('wrongMethod').value, rawText);
    assert.equal(h.run('hasUnsavedChanges()'), otherDraft);
    assert.equal(h.reloads, otherDraft ? 0 : 1);
    if (otherDraft) {
      assert.equal(h.get('mNote').value, '未保存的普通错题备注');
      h.input('mNote', '');
      await h.flush();
      assert.equal(h.run('hasUnsavedChanges()'), false);
      assert.equal(h.reloads, 1);
    }
  }
});

test('AI 知识点按分号和换行分类，四种公式内部的分号与换行仍原样保存', async () => {
  const h = harness();
  const oldBody = ' 原分析\r\n$\\beta$\r\n  ';
  h.seed({mistakes: [mistake({wrong_method: oldBody, correct_method: oldBody, error_note: oldBody})]});
  await h.run("openDetail('mistake-1')");
  const expected = [
    '极限 $a; b$',
    '矩阵 $$a；b\n c;d$$',
    '向量 \\(\\alpha; \\beta\\)',
    '区间 \\[x； y\n z;w\\]',
    '∑与𝛼'
  ];
  h.get('aiBackfillText').value = `知识点 ||| \t${expected[0]} ; \r\n ${expected[1]}；\n${expected[2]};\n ${expected[3]} ; ;\n\n ${expected[4]} \t`;
  await h.get('applyAIBackfill').onclick();
  const patch = h.writes.find(write => write.table === 'mistakes').payload;
  assert.deepEqual(patch.tags, expected);
  assert.equal(patch.wrong_method, oldBody);
  assert.equal(patch.correct_method, oldBody);
  assert.equal(patch.error_note, oldBody);
  assert.equal(h.get('aiBackfillText').value, '');
});

test('新编辑中的替代字符或孤立 surrogate 拒绝保存，保留编辑与 PWA 更新保护', async () => {
  for (const damaged of ['�', '\ud800', '\udfff']) {
    const h = harness({serviceWorker: true});
    h.seed({mistakes: [mistake()]});
    await h.run("openDetail('mistake-1')");
    const input = `尚未修正的 ${damaged} 公式 $x^2$`;
    h.input('wrongMethod', input);
    h.emitControllerChange();
    await h.get('saveDetail').onclick();
    assert.equal(h.writes.length, 0);
    assert.equal(h.tables.mistakes[0].wrong_method, '原错误方式');
    assert.equal(h.get('wrongMethod').value, input);
    assert.equal(h.run('hasUnsavedChanges()'), true);
    assert.equal(h.reloads, 0);
  }
});

test('旧数据中的损坏正文未编辑时保留原文，不妨碍其他正常分析保存', async () => {
  const h = harness();
  const oldDamaged = '  旧字段�\r\n孤立字节\ud800\r\n  ';
  h.seed({mistakes: [mistake({wrong_method: oldDamaged})]});
  await h.run("openDetail('mistake-1')");
  h.input('correctMethod', '正常 Unicode：□ ■ ◇ ∀ α 𝛼 𝑥 🧮 $x^2$');
  await h.get('saveDetail').onclick();
  const patch = h.writes.find(write => write.table === 'mistakes').payload;
  assert.equal(patch.wrong_method, oldDamaged);
  assert.equal(patch.correct_method, '正常 Unicode：□ ■ ◇ ∀ α 𝛼 𝑥 🧮 $x^2$');
  assert.equal(h.tables.mistakes[0].wrong_method, oldDamaged);
  assert.equal(h.get('wrongMethod').value, oldDamaged.replace(/\r\n?/g, '\n'));
});

test('AI 回填的新损坏字符不写数据库，不替换原字符或清空回填输入', async () => {
  for (const damaged of ['�', '\ud800', '\udfff']) {
    const h = harness({serviceWorker: true});
    h.seed({mistakes: [mistake()]});
    await h.run("openDetail('mistake-1')");
    const input = `知识点 ||| 极限\n错误方式 ||| 无法确定的 ${damaged} 原文`;
    h.input('aiBackfillText', input);
    h.emitControllerChange();
    await h.get('applyAIBackfill').onclick();
    assert.equal(h.writes.length, 0);
    assert.equal(h.get('aiBackfillText').value, input);
    assert.equal(h.get('wrongMethod').value, '原错误方式');
    assert.equal(h.run('hasUnsavedChanges()'), true);
    assert.equal(h.reloads, 0);
  }
});

test('未标注归属的知识点长正文保留在回填框，拒绝整段进入 tags 或猜测分析字段', async () => {
  const h = harness({serviceWorker: true});
  h.seed({mistakes: [mistake()]});
  await h.run("openDetail('mistake-1')");
  const body = '先把矩阵转置再求逆，然后比较运算顺序并逐项核对符号，这一步必须完整保留。'.repeat(8);
  const input = `知识点 ||| 矩阵求逆；${body}\n正确方式 ||| 已明确标注的分析`;
  h.input('aiBackfillText', input);
  h.emitControllerChange();
  await h.get('applyAIBackfill').onclick();
  assert.equal(h.writes.length, 0);
  assert.equal(h.get('aiBackfillText').value, input);
  assert.equal(h.get('wrongMethod').value, '原错误方式');
  assert.equal(h.get('correctMethod').value, '原正确方式');
  assert.deepEqual(h.tables.mistakes[0].tags, ['极限']);
  assert.equal(h.run('hasUnsavedChanges()'), true);
  assert.equal(h.reloads, 0);
});

test('真实验收数据只把三个概念渲染为知识点 tag，旧异常原文独立保留且不写数据库', async () => {
  const h = harness();
  const normal = ['反对称矩阵性质 $A^T=-A$', '伴随矩阵性质 $AA^*=|A|E$', '乘积矩阵求逆'];
  const legacy = '逆矩阵与转置的关系 错误方式 ||| 将 A^TA=|A|E 处理……\r\n正确方式 ||| ……\r\n错误位置说明 ||| …… <img src=x onerror=alert(1)>';
  const abnormal = [legacy, '转置性质\n接着逐行分析步骤', '很长的旧知识点'.repeat(60), '先根据转置性质分析此式，再一步一步继续求解。', '旧标签�', '旧标签\ud800'];
  const original = [...normal, ...abnormal];
  h.seed({mistakes: [mistake({tags: original})]});
  await h.run("openDetail('mistake-1')");
  await h.flush();
  const markup = h.get('detailTags').innerHTML;
  const tagClasses = [...markup.matchAll(/class="([^"]+)"/g)].filter(match => match[1].split(/\s+/).includes('tag'));
  assert.equal(tagClasses.length, 3);
  for (const tag of normal) assert.ok(markup.includes(tag));
  for (const tag of abnormal) assert.ok(!markup.includes(tag), '异常正文不进入蓝色 tag 容器');
  assert.equal(h.get('detailTagNotice').classList.contains('hidden'), false);
  assert.equal(h.get('detailTagLegacy').classList.contains('hidden'), false);
  const preserved = h.get('detailTagLegacyContent').innerHTML;
  assert.ok(preserved.includes(legacy.slice(0, legacy.indexOf(' <img'))));
  assert.ok(preserved.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(!preserved.includes('<img'));
  for (const tag of abnormal.slice(1)) assert.ok(preserved.includes(tag));
  assert.equal(h.get('detailTextNotice').classList.contains('hidden'), false);
  assert.deepEqual(h.tables.mistakes[0].tags, original);
  assert.deepEqual(copy(h.run('currentMistake.tags')), original);
  assert.equal(h.writes.length, 0);
  assert.ok(h.operations.some(op => op.id === 'detailTags' && op.type === 'typeset'));
});

test('旧损坏文本有提示，正常数学方框与成对 Unicode surrogate 不产生损坏提示', async () => {
  for (const damaged of [false, true]) {
    const h = harness();
    const source = damaged ? '旧数据�\r\n尚不能恢复的字节\udfff' : '□ ■ ◇ ∎ ∀ α 𝛼 𝑥 🧮 $\\theta_i$';
    h.seed({mistakes: [mistake({wrong_method: source})]});
    await h.run("openDetail('mistake-1')");
    await h.flush();
    assert.equal(h.get('detailTextNotice').classList.contains('hidden'), !damaged);
    assert.equal(h.get('wrongMethodPreview').textContent, source);
    assert.equal(h.tables.mistakes[0].wrong_method, source);
    assert.equal(h.writes.length, 0);
  }
});

test('旧异常标签原文折叠状态在切换错题时恢复，正常错题不保留旧异常提示', async () => {
  const h = harness();
  h.seed({mistakes: [mistake({tags: ['旧正文 错误方式 ||| 分析']}), mistake({id: 'mistake-2', tags: ['矩阵求逆']})]});
  await h.run("openDetail('mistake-1')");
  h.get('detailTagLegacy').open = true;
  await h.run("openDetail('mistake-2')");
  await h.flush();
  assert.equal(h.get('detailTagLegacy').open, false);
  assert.equal(h.get('detailTagLegacy').classList.contains('hidden'), true);
  assert.equal(h.get('detailTagNotice').classList.contains('hidden'), true);
  assert.ok(h.get('detailTags').innerHTML.includes('矩阵求逆'));
  assert.equal(h.writes.length, 0);
});

test('AI 内联的明确字段标记分类为分析正文，只有短知识点写入 tags', async () => {
  const h = harness();
  h.seed({mistakes: [mistake()]});
  await h.run("openDetail('mistake-1')");
  const wrong = '将 $A^TA=|A|E$ 处理为恒等式。  ';
  const correct = '利用 $AA^*=|A|E$ 核对乘法顺序。 ';
  const location = '第二步，转置与求逆。  ';
  h.get('aiBackfillText').value = `知识点 ||| 反对称矩阵性质 $A^T=-A$；伴随矩阵性质 $AA^*=|A|E$ 错误方式 ||| ${wrong}正确方式 ||| ${correct}错误位置说明 ||| ${location}`;
  await h.get('applyAIBackfill').onclick();
  const patch = h.writes.find(write => write.table === 'mistakes').payload;
  assert.deepEqual(patch.tags, ['反对称矩阵性质 $A^T=-A$', '伴随矩阵性质 $AA^*=|A|E$']);
  assert.equal(patch.wrong_method, wrong);
  assert.equal(patch.correct_method, correct);
  assert.equal(patch.error_note, location);
  assert.equal(h.get('aiBackfillText').value, '');
});

test('AI 四种公式内部的字段标记不切开正文，公式和 Unicode 原样归入正确字段', async () => {
  const h = harness();
  h.seed({mistakes: [mistake()]});
  await h.run("openDetail('mistake-1')");
  const wrong = '行内 $x\\text{错误方式 ||| 不是字段};𝛼$\n$$\n\\text{正确方式 ||| 仍是公式}; α\n$$\n\\(\\text{错误位置说明 ||| 公式};β\\)\n\\[\n\\text{知识点 ||| 公式};θ\n\\]';
  const correct = '正常正文 ∑ ∫ ≤ ≥ ∞ x₂ 𝑥。';
  h.get('aiBackfillText').value = `知识点 ||| 矩阵求逆\n错误方式 ||| ${wrong}\n正确方式 ||| ${correct}`;
  await h.get('applyAIBackfill').onclick();
  const patch = h.writes.find(write => write.table === 'mistakes').payload;
  assert.deepEqual(patch.tags, ['矩阵求逆']);
  assert.equal(patch.wrong_method, wrong);
  assert.equal(patch.correct_method, correct);
  assert.equal(patch.error_note, '原错误位置');
});

test('重复内联 AI 字段仍拒绝保存并保留全部可能冲突的正文', async () => {
  const h = harness();
  h.seed({mistakes: [mistake()]});
  await h.run("openDetail('mistake-1')");
  const input = '知识点 ||| 转置性质 错误方式 ||| 第一段 错误方式 ||| 另一段';
  h.get('aiBackfillText').value = input;
  await h.get('applyAIBackfill').onclick();
  assert.equal(h.writes.length, 0);
  assert.equal(h.get('aiBackfillText').value, input);
  assert.equal(h.get('wrongMethod').value, '原错误方式');
});

test('手动新知识点按逗号分号换行拆分，只保存紧凑概念并保留公式内部标点', async () => {
  const h = harness();
  h.context.__photo = {name: 'original.png', type: 'image/png', size: 1024};
  h.run('mistakePhotoFile=__photo;compressImage=async file=>({file,compressed:false})');
  h.get('mSubject').value = '高数';
  h.get('mTags').value = ' 反对称矩阵性质 $A^T=-A$， 伴随矩阵性质 $AA^*=|A|E$ ;\n 乘积矩阵求逆；\n 向量 \\(a,b;c\\) , , \t';
  await h.get('saveMistake').onclick();
  const payload = h.writes.find(write => write.table === 'mistakes' && write.operation === 'insert').payload;
  assert.deepEqual(payload.tags, ['反对称矩阵性质 $A^T=-A$', '伴随矩阵性质 $AA^*=|A|E$', '乘积矩阵求逆', '向量 \\(a,b;c\\)']);
  assert.equal(h.storageWrites.filter(write => write.operation === 'upload').length, 1);
});

test('手动新知识点含长正文或坏字符时先拒绝保存，不上传图片也不改用户输入', async () => {
  for (const tags of ['错误方式 ||| 将矩阵公式误用', '无法分类的长正文'.repeat(60), '正常概念；旧�', '正常概念；\ud800']) {
    const h = harness();
    h.context.__photo = {name: 'original.png', type: 'image/png', size: 1024};
    h.run('mistakePhotoFile=__photo;compressImage=async file=>({file,compressed:false})');
    h.get('mSubject').value = '高数';
    h.get('mTags').value = tags;
    await h.get('saveMistake').onclick();
    assert.equal(h.writes.length, 0);
    assert.equal(h.storageWrites.length, 0);
    assert.equal(h.get('mTags').value, tags);
    assert.equal(h.run('mistakePhotoFile'), h.context.__photo);
  }
});

test('仅回填正常分析时保留旧异常 tags 原始数据，不把展示过滤结果回写 Supabase', async () => {
  const h = harness();
  const oldTags = ['矩阵求逆', '旧正文 错误方式 ||| 一整段分析\r\n正确方式 ||| 继续分析', '旧标签�'];
  h.seed({mistakes: [mistake({tags: oldTags})]});
  await h.run("openDetail('mistake-1')");
  h.get('aiBackfillText').value = '正确方式 ||| 只更新正确方法 $AA^*=|A|E$';
  await h.get('applyAIBackfill').onclick();
  const patch = h.writes.find(write => write.table === 'mistakes').payload;
  assert.deepEqual(patch.tags, oldTags);
  assert.deepEqual(h.tables.mistakes[0].tags, oldTags);
  assert.equal(patch.correct_method, '只更新正确方法 $AA^*=|A|E$');
});

test('部分 AI 回填不能顺带保存其他编辑框中的新损坏正文', async () => {
  const h = harness({serviceWorker: true});
  h.seed({mistakes: [mistake()]});
  await h.run("openDetail('mistake-1')");
  const damagedDraft = '正在校对的 � 原文 $x^2$';
  const input = '正确方式 ||| 合法的新正确方式';
  h.input('wrongMethod', damagedDraft);
  h.input('aiBackfillText', input);
  h.emitControllerChange();
  await h.get('applyAIBackfill').onclick();
  assert.equal(h.writes.length, 0);
  assert.equal(h.get('wrongMethod').value, damagedDraft);
  assert.equal(h.get('correctMethod').value, '原正确方式');
  assert.equal(h.get('aiBackfillText').value, input);
  assert.equal(h.run('hasUnsavedChanges()'), true);
  assert.equal(h.reloads, 0);
});

test('部分正常 AI 回填仍可保存其他未改的旧损坏正文原文', async () => {
  const h = harness();
  const oldDamaged = '  旧分析�\r\n旧字节\ud800\r\n  ';
  h.seed({mistakes: [mistake({wrong_method: oldDamaged})]});
  await h.run("openDetail('mistake-1')");
  h.get('aiBackfillText').value = '正确方式 ||| 重新核对 $AA^*=|A|E$';
  await h.get('applyAIBackfill').onclick();
  const patch = h.writes.find(write => write.table === 'mistakes').payload;
  assert.equal(patch.wrong_method, oldDamaged);
  assert.equal(patch.correct_method, '重新核对 $AA^*=|A|E$');
  assert.equal(h.get('aiBackfillText').value, '');
});

test('知识点字段混入短叙事步骤也原子拒绝回填，不把逐行正文伪装成多个短 tag', async () => {
  for (const knowledge of ['矩阵求逆\n对于此题需要采用伴随矩阵的计算方式\n最后根据性质将结果代入', '矩阵求逆；先把矩阵转置再求逆']) {
    const h = harness({serviceWorker: true});
    h.seed({mistakes: [mistake()]});
    await h.run("openDetail('mistake-1')");
    const input = `知识点 |||${knowledge}\n错误方式 ||| 这段已明确归属的分析也应等用户确认后再保存`;
    h.input('aiBackfillText', input);
    h.emitControllerChange();
    await h.get('applyAIBackfill').onclick();
    assert.equal(h.writes.length, 0);
    assert.equal(h.get('aiBackfillText').value, input);
    assert.equal(h.get('wrongMethod').value, '原错误方式');
    assert.deepEqual(h.tables.mistakes[0].tags, ['极限']);
    assert.equal(h.run('hasUnsavedChanges()'), true);
    assert.equal(h.reloads, 0);
  }
});

test('先验概率是正常概念，不因包含“先”而误判为步骤正文', async () => {
  const h = harness();
  h.seed({mistakes: [mistake()]});
  await h.run("openDetail('mistake-1')");
  h.get('aiBackfillText').value = '知识点 ||| 先验概率；条件概率 $P(A\\mid B)$';
  await h.get('applyAIBackfill').onclick();
  const patch = h.writes.find(write => write.table === 'mistakes').payload;
  assert.deepEqual(patch.tags, ['先验概率', '条件概率 $P(A\\mid B)$']);
  assert.equal(h.get('aiBackfillText').value, '');
});

test('AI 正文中引用的字段例子和词内字段字样原样保存，不误切成正确方式', async () => {
  const h = harness();
  h.seed({mistakes: [mistake()]});
  await h.run("openDetail('mistake-1')");
  const wrong = '请把以下字样当作说明文字：\r\n“正确方式 ||| 中文引用”\r\n「 正确方式 ||| 括号引用」\r\n"正确方式 ||| ASCII 引用"\r\n说明词内正确方式 ||| 是保留的原文 $\\alpha_i$\r\n  ';
  h.get('aiBackfillText').value = `错误方式 ||| ${wrong}`;
  await h.get('applyAIBackfill').onclick();
  const patch = h.writes.find(write => write.table === 'mistakes').payload;
  assert.equal(patch.wrong_method, wrong);
  assert.equal(patch.correct_method, '原正确方式');
  assert.equal(patch.error_note, '原错误位置');
  assert.equal(h.get('wrongMethod').value, wrong.replace(/\r\n?/g, '\n'));
  assert.equal(h.get('aiBackfillText').value, '');
});

test('图片上传期间知识点变为异常时不插入错题，仅清理本请求图片并保留新输入', async () => {
  const h = harness({serviceWorker: true});
  h.context.__photo = {name: 'original.png', type: 'image/png', size: 1024};
  let release, notifyStarted;
  const wait = new Promise(resolve => { release = resolve; });
  const started = new Promise(resolve => { notifyStarted = resolve; });
  h.context.__uploadGate = async () => { notifyStarted(); await wait; };
  h.run(`
    mistakePhotoFile=__photo;
    compressImage=async file=>({file,compressed:false});
    const originalStorageFrom=sb.storage.from.bind(sb.storage);
    sb.storage.from=bucket=>{
      const storage=originalStorageFrom(bucket);
      return {...storage,upload:async(...args)=>{
        const result=await storage.upload(...args);
        await __uploadGate();
        return result;
      }};
    };
  `);
  h.input('mSubject', '高数');
  h.input('mTags', '矩阵求逆');
  const saving = h.get('saveMistake').onclick();
  await started;
  const updated = '矩阵求逆；先把矩阵转置再求逆';
  h.input('mTags', updated);
  h.emitControllerChange();
  release();
  await saving;
  assert.equal(h.writes.length, 0);
  assert.equal(h.tables.mistakes.length, 0);
  assert.equal(h.get('mTags').value, updated);
  assert.equal(h.run('mistakePhotoFile'), h.context.__photo);
  const uploaded = h.storageWrites.filter(write => write.operation === 'upload');
  const removed = h.storageWrites.filter(write => write.operation === 'remove');
  assert.equal(uploaded.length, 1);
  assert.equal(removed.length, 1);
  assert.equal(removed[0].bucket, uploaded[0].bucket);
  assert.deepEqual(copy(removed[0].paths), [uploaded[0].path]);
  assert.equal(h.run('hasUnsavedChanges()'), true);
  assert.equal(h.reloads, 0);
});

test('本地日期、复习加日与 UTC 跨日及夏令时保持一致', () => {
  const oldTZ=process.env.TZ;
  try {
    const h=harness();
    process.env.TZ='Asia/Shanghai';
    assert.equal(h.run("localDateKey(new Date('2026-10-11T23:45:00Z'))"),'2026-10-12');
    assert.equal(h.run("addDays('2026-10-11',1)"),'2026-10-12');
    process.env.TZ='America/Los_Angeles';
    assert.equal(h.run("localDateKey(new Date('2026-10-12T01:45:00Z'))"),'2026-10-11');
    assert.equal(h.run("addDays('2026-03-07',2)"),'2026-03-09');
    assert.equal(h.run("addDays('2026-10-31',2)"),'2026-11-02');
  } finally { if(oldTZ===undefined) delete process.env.TZ; else process.env.TZ=oldTZ; }
});

test('完整同步超过 Supabase 单页上限的既有学习记录', async () => {
  const h=harness();
  const now=new Date().toISOString();
  h.seed({sessions:Array.from({length:1005},(_,i)=>({id:'session-'+i,user_id:'user-1',subject:'高数',minutes:1,started_at:now,created_at:now}))});
  await h.run('loadAll()');
  assert.equal(h.run('cache.sessions.length'),1005);
  assert.equal(h.get('todayMinutes').textContent,'1005');
  assert.equal(h.run('learningSourcesReady'),true);
});

test('后续分页失败标记统计来源不完整，避免把半页数据当真实总数', async () => {
  const h=harness();
  h.seed({words:Array.from({length:1001},(_,i)=>({id:'word-'+i,user_id:'user-1',word:'word'+i,created_at:new Date().toISOString(),next_review:'2099-01-01'}))});
  h.run("const readSource=sb.from.bind(sb);let wordPages=0;sb.from=table=>{const builder=readSource(table);if(table==='words'&&++wordPages===2)builder.then=(resolve,reject)=>Promise.resolve({data:null,error:{message:'page unavailable'}}).then(resolve,reject);return builder}");
  await h.run('loadAll()');
  assert.equal(h.run('learningSourcesReady'),false);
  assert.equal(h.run('cache.words.length'),0);
  assert.ok(h.get('syncDiagnosticContent').innerHTML.includes('words'));
});

test('旧账号未完成的同步不会覆盖新账号缓存', async () => {
  const h=harness();h.seed({mistakes:[mistake()]});
  const paused=h.pauseNext('words','select');const loading=h.run('loadAll()');await paused.started;
  h.run("user={id:'user-2'};cache={sessions:[],words:[],mistakes:[],variants:[]}");
  paused.release();await loading;
  assert.equal(h.run('cache.mistakes.length'),0);
});

for (const moduleName of ['StudyCheckins','LegacyRepair']) {
  test(moduleName+' 的未保存草稿延迟 PWA 更新，恢复已保存状态后继续', async () => {
    const h=harness({serviceWorker:true});
    h.run(`window.${moduleName}={hasUnsavedChanges:()=>true}`);h.emitControllerChange();
    assert.equal(h.reloads,0);
    h.run(`window.${moduleName}.hasUnsavedChanges=()=>false`);
    h.input('email','ordinary-login@example.test');await h.flush();
    assert.equal(h.reloads,1);
  });
}

test('账号变化清理旧详情与表单原文，回到首页且不写任何学习数据', async () => {
  const h=harness();h.seed({mistakes:[mistake({wrong_method:'私有分析原文'})]});await h.run("openDetail('mistake-1')");
  h.input('aiBackfillText','未保存私人回填');h.input('bulkWords','private ||| 私人');h.get('detailOriginalData').textContent='私人原始 JSON';
  await h.run("setSession({user:{id:'user-2',email:'new@example.test'}})");
  assert.equal(h.get('wrongMethod').value,'');assert.equal(h.get('aiBackfillText').value,'');assert.equal(h.get('bulkWords').value,'');
  assert.equal(h.get('detailImage').src,'');assert.equal(h.get('detailOriginalData').textContent,'');
  assert.equal(h.run('currentMistake'),null);assert.equal(h.run('cache.mistakes.length'),0);
  assert.equal(h.get('home').classList.contains('active'),true);assert.equal(h.writes.length,0);
});

test('数学步骤备注保持内部 CRLF 和 Unicode，仍按原字段 trim 保存', async () => {
  const h=harness();h.seed();
  h.get('mNote').tagName='TEXTAREA';h.get('mNote').normalizeTextarea=true;
  h.context.__photo={name:'steps.png',type:'image/png',size:1024};
  h.context.__steps='  第一步提取公因式 α😀。\r\n$\\frac{x}{2}$\r\n第二步比较 ≤ ≥。  ';
  h.run("mistakePhotoFile=__photo;compressImage=async file=>({file,compressed:false});setRawEditor('mNote',__steps)");
  h.get('mSubject').value='高数';h.get('mTags').value='极限';h.get('mReason').value='符号错误';
  assert.ok(!h.get('mNote').value.includes('\r'),'textarea display normalizes line endings');
  await h.run('saveMistakeCloud(false)');
  const payload=h.writes.find(write=>write.table==='mistakes').payload;
  assert.equal(payload.note,h.context.__steps.trim());
  assert.equal(Object.hasOwn(payload,'steps'),false,'no new data field');
});

test('数学步骤作答保持内部 CRLF，变式题空作答和 trim 语义不变', async () => {
  const h=harness();h.seed({mistakes:[mistake()]});h.get('variantQuestion').value='  求积分  ';
  h.get('variantAnswer').tagName='TEXTAREA';h.get('variantAnswer').normalizeTextarea=true;
  h.context.__steps='  先化简 α₂。\r\n\\[\\int_0^1 x\\,dx\\]\r\n得到 $\\frac{1}{2}$。  ';
  h.run("setRawEditor('variantAnswer',__steps)");
  assert.ok(!h.get('variantAnswer').value.includes('\r'),'textarea display normalizes line endings');
  await h.get('saveVariant').onclick();
  const payload=h.writes.find(write=>write.table==='variant_attempts').payload;
  assert.equal(payload.answer,h.context.__steps.trim());assert.equal(payload.question,'求积分');
  assert.equal(Object.hasOwn(payload,'steps'),false,'answer remains the existing field');
});
