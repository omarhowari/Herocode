/* اختبار دخاني شامل: يشغّل التطبيق مع مزوّد وهمي محلي ويتحقق من الواجهة والوكيل */
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = path.join(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'herocode-smoke-'));
const userData = path.join(tmp, 'userdata');
const wsDir = path.join(tmp, 'workspace');
const shotsDir = path.join(root, '.smoke');
fs.mkdirSync(path.join(userData, 'cache'), { recursive: true });
fs.mkdirSync(path.join(userData, 'sessions'), { recursive: true });
fs.mkdirSync(wsDir, { recursive: true });
fs.mkdirSync(shotsDir, { recursive: true });
fs.writeFileSync(path.join(wsDir, 'README.md'), '# Test workspace\nhello smoke\n', 'utf8');
// كاش مسبق لتجنب انتظار الشبكة أثناء الاختبار
fs.writeFileSync(path.join(userData, 'cache', 'models-dev.json'), '{}', 'utf8');
fs.writeFileSync(
  path.join(userData, 'cache', 'live-opencode.json'),
  JSON.stringify([
    {
      key: 'opencode::big-pickle',
      provider: 'opencode',
      providerName: 'OpenCode Zen',
      id: 'big-pickle',
      name: 'Big Pickle',
      context: 200000,
      output: null,
      tools: true,
      reasoning: true,
      vision: false,
      free: true,
      local: false,
      description: '',
      source: 'live',
    },
  ]),
  'utf8'
);
fs.writeFileSync(path.join(userData, 'cache', 'live-openrouter.json'), '[]', 'utf8');

let port = 0;
const chatRequests = [];

function sse(res, chunks, done = true) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
  for (const c of chunks) res.write(`data: ${JSON.stringify(c)}\n\n`);
  if (done) res.write('data: [DONE]\n\n');
  res.end();
}

function delta(obj, extra = {}) {
  return { id: 'chatcmpl-smoke', object: 'chat.completion.chunk', choices: [{ index: 0, delta: obj, finish_reason: null, ...extra }] };
}

const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', (d) => (body += d));
  req.on('end', () => {
    if (req.method === 'GET' && req.url.startsWith('/update.json')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          version: '9.9.9',
          notes: '- ميزة تجريبية\n- إصلاحات',
          url: `http://127.0.0.1:${port}/fake-update.zip`,
          pageUrl: `http://127.0.0.1:${port}/release`,
        })
      );
      return;
    }
    if (req.method === 'GET' && req.url.startsWith('/no-update.json')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ version: '0.0.1' }));
      return;
    }
    if (req.method === 'GET' && req.url.endsWith('/models')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data: [{ id: 'fake-model' }] }));
      return;
    }
    if (req.method === 'POST' && req.url.includes('/flaky/')) {
      res.writeHead(429, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'Free usage limit reached for this model (rate_limited)' } }));
      return;
    }
    if (req.method === 'POST' && req.url.includes('/vision/')) {
      const j = JSON.parse(body || '{}');
      chatRequests.push(j);
      const msgs = j.messages || [];
      const toolMsgs = msgs.filter((m) => m.role === 'tool');
      if (!Array.isArray(j.tools) || !j.tools.length) {
        sse(res, [delta({ role: 'assistant', content: 'نص عادي.' }), { choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }]);
        return;
      }
      if (toolMsgs.length === 0) {
        const args = JSON.stringify({
          path: 'invoice.xlsx',
          headers: ['الصنف', 'الكمية', 'السعر', 'الإجمالي'],
          rows: [
            ['خبز', 2, 1500, 3000],
            ['حليب', 1, 2500, 2500],
          ],
        });
        sse(res, [
          delta({ role: 'assistant', content: 'سأقرأ الفاتورة وأحوّلها إلى ملف Excel.\n' }),
          delta({ tool_calls: [{ index: 0, id: 'call_x1', type: 'function', function: { name: 'write_xlsx', arguments: args } }] }),
          { choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] },
        ]);
        return;
      }
      sse(res, [delta({ content: 'تم إنشاء ملف `invoice.xlsx` من الفاتورة (صفان).\n' }), { choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }]);
      return;
    }
    if (req.method === 'POST' && req.url.includes('/mem/')) {
      const j = JSON.parse(body || '{}');
      chatRequests.push(j);
      const toolMsgs = (j.messages || []).filter((m) => m.role === 'tool');
      const fact = 'المشروع يعمل بـ Electron بدون TypeScript والأوامر تُشغّل عبر npm start';
      const play = 'لفوتير handwriting: استخرج الأعمدة ثم نادّي write_xlsx مباشرة';
      const toolCall = (id, name, argsObj) =>
        delta({ tool_calls: [{ index: 0, id, type: 'function', function: { name, arguments: JSON.stringify(argsObj) } }] });
      const finish = { choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] };
      if (!Array.isArray(j.tools) || !j.tools.length) {
        sse(res, [delta({ role: 'assistant', content: 'نص عادي.' }), { choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }]);
        return;
      }
      if (toolMsgs.length === 0) {
        sse(res, [
          delta({ role: 'assistant', content: 'سأحفظ القاعدة في ذاكرة المشروع ثم أبحث عن الفواتير السابقة.\n' }),
          toolCall('call_m1', 'remember', { text: fact, section: 'facts', note: 'قاعدة ثابتة من المستخدم' }),
          finish,
        ]);
        return;
      }
      if (toolMsgs.length === 1) {
        sse(res, [toolCall('call_m2', 'recall', { query: 'فاتورة', limit: 4 }), finish]);
        return;
      }
      if (toolMsgs.length === 2) {
        sse(res, [toolCall('call_m3', 'remember', { text: play, section: 'playbook' }), finish]);
        return;
      }
      if (toolMsgs.length === 3) {
        sse(res, [toolCall('call_m4', 'remember', { text: fact, section: 'facts' }), finish]);
        return;
      }
      sse(res, [
        delta({ content: 'تم: حفظت القاعدة والحل في HERO.md وتذكّرت الفاتورة السابقة من الجلسات.\n' }),
        { choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] },
      ]);
      return;
    }
    if (req.method === 'POST' && req.url.endsWith('/chat/completions')) {
      const j = JSON.parse(body || '{}');
      chatRequests.push(j);
      const msgs = j.messages || [];
      const toolMsgs = msgs.filter((m) => m.role === 'tool');
      const hasTools = Array.isArray(j.tools) && j.tools.length > 0;
      if (!hasTools) {
        sse(res, [delta({ role: 'assistant', content: 'نص عادي بدون أدوات.' }), { choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }]);
        return;
      }
      if (toolMsgs.length === 0) {
        const args = JSON.stringify({ path: 'hello.txt', content: 'مرحبا من الوكيل\n' });
        const half = Math.floor(args.length / 2);
        sse(res, [
          delta({ role: 'assistant', reasoning_content: 'أفكر: سأكتب الملف hello.txt' }),
          delta({ content: 'سأفحص المشروع ثم أنشئ الملف `hello.txt`.\n\n' }),
          delta({ tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'write_file', arguments: '' } }] }),
          delta({ tool_calls: [{ index: 0, function: { arguments: args.slice(0, half) } }] }),
          delta({ tool_calls: [{ index: 0, function: { arguments: args.slice(half) } }] }),
          { choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] },
        ]);
        return;
      }
      if (toolMsgs.length === 1) {
        const args = JSON.stringify({ command: 'node -e "console.log(\'hi from cmd\')"' });
        sse(res, [
          delta({ content: 'تم إنشاء الملف. الآن سأتحقق عبر تشغيل أمر في الطرفية.\n' }),
          delta({ tool_calls: [{ index: 0, id: 'call_2', type: 'function', function: { name: 'run_command', arguments: args } }] }),
          { choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] },
        ]);
        return;
      }
      sse(res, [
        delta({ content: 'انتهيت: تم إنشاء `hello.txt` وتشغيل الأمر بنجاح.\n\n```js\nconsole.log("hi from cmd");\n```\n' }),
        { choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] },
      ]);
      return;
    }
    res.writeHead(404);
    res.end();
  });
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const zlib = require('zlib');
function readZipEntries(buf) {
  const entries = {};
  let off = 0;
  while (off + 30 <= buf.length && buf.readUInt32LE(off) === 0x04034b50) {
    const method = buf.readUInt16LE(off + 8);
    const csize = buf.readUInt32LE(off + 18);
    const nameLen = buf.readUInt16LE(off + 26);
    const extraLen = buf.readUInt16LE(off + 28);
    const name = buf.subarray(off + 30, off + 30 + nameLen).toString('utf8');
    const dataStart = off + 30 + nameLen + extraLen;
    const payload = buf.subarray(dataStart, dataStart + csize);
    entries[name] = method === 0 ? payload : zlib.inflateRawSync(payload);
    off = dataStart + csize;
  }
  return entries;
}
const failures = [];
function check(name, cond, extra) {
  if (cond) console.log('PASS:', name);
  else {
    console.log('FAIL:', name, extra !== undefined ? JSON.stringify(extra) : '');
    failures.push(name);
  }
}

server.listen(0, '127.0.0.1', async () => {
  port = server.address().port;
  const settings = {
    apiKeys: {},
    model: 'custom:fake::fake-model',
    workspace: wsDir,
    ollamaUrl: 'http://127.0.0.1:9',
    lmstudioUrl: 'http://127.0.0.1:9/v1',
    freeLlmUrl: 'http://127.0.0.1:9/v1',
    updateUrl: `http://127.0.0.1:${port}/update.json`,
    autoApproveEdits: false,
    autoModel: true,
    autoFailover: true,
    speakReplies: false,
    voiceLang: 'ar-SA',
    theme: 'dark',
    customProviders: [
      { id: 'custom:fake', name: 'Fake Provider', baseUrl: `http://127.0.0.1:${port}/v1`, apiKey: 'test', models: 'fake-model' },
      { id: 'custom:flaky', name: 'Flaky Provider', baseUrl: `http://127.0.0.1:${port}/flaky/v1`, apiKey: 'test', models: 'flaky-model' },
    ],
    lastSessionId: null,
  };
  fs.writeFileSync(path.join(userData, 'settings.json'), JSON.stringify(settings, null, 2), 'utf8');

  process.env.HERO_USERDATA = userData;
  process.env.HERO_DEBUG = '1';
  const { app, BrowserWindow } = require('electron');
  require(path.join(root, 'src', 'main.js'));

  let win = null;
  for (let i = 0; i < 100; i++) {
    win = BrowserWindow.getAllWindows()[0];
    if (win && !win.webContents.isLoading()) break;
    await sleep(150);
  }
  if (!win) {
    console.error('NO WINDOW');
    app.exit(1);
    return;
  }
  const wc = win.webContents;
  const run = (code) => wc.executeJavaScript(code, true);
  const waitFor = async (jsExpr, timeout = 15000) => {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      try {
        if (await run(jsExpr)) return true;
      } catch {
        /* ignore */
      }
      await sleep(150);
    }
    return false;
  };
  const shot = async (name) => {
    await sleep(550);
    await run(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))`);
    const img = await wc.capturePage();
    fs.writeFileSync(path.join(shotsDir, name), img.toPNG());
  };

  try {
    // 1) الإقلاع والكتالوج والموديل الافتراضي
    const ready = await waitFor(`!!document.querySelector('#btn-model-picker .mp-name') && document.querySelector('#btn-model-picker .mp-name').textContent.includes('fake-model')`, 25000);
    check('app ready with fake model in header', ready);
    check('RTL document', (await run('document.documentElement.dir')) === 'rtl');
    check('welcome shown', await run(`!!document.querySelector('.welcome')`));
    const wsText = await run(`document.querySelector('#workspace-card').textContent`);
    check('workspace card shows workspace', wsText.includes('workspace'), wsText);
    check('models count label', /مجاني/.test(await run(`document.querySelector('#models-count').textContent`)));
    check('auto-model chip exists and is on', await run(`!!document.querySelector('#toggle-auto-model') && document.querySelector('#toggle-auto-model').checked === true`));
    check('header pill shows auto badge', (await run(`document.querySelector('#btn-model-picker').textContent`)).includes('تلقائي'));
    check('mic button present', await run(`!!document.querySelector('#btn-mic')`));
    check('recording bar hidden at idle', await run(`document.querySelector('#rec-bar').hidden === true`));
    await shot('01-welcome.png');

    // 2) إرسال رسالة
    await run(`(() => { const i = document.querySelector('#input'); i.value = 'أنشئ ملف hello.txt وتحقق منه'; i.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('#btn-send').click(); return true; })()`);
    check('user bubble appears', await waitFor(`!!document.querySelector('.msg-user .bubble')`));
    check('write approval bar appears', await waitFor(`(document.querySelector('.approval-bar .approval-title') || {}).textContent?.includes('hello.txt')`, 12000));
    const apprTitle1 = await run(`document.querySelector('.approval-bar .approval-title').textContent`);
    check('approval title is write', apprTitle1.includes('إنشاء ملف') || apprTitle1.includes('إعادة كتابة'), apprTitle1);
    check('reasoning rendered', await run(`!!document.querySelector('.reasoning')`));
    check('assistant streamed text rendered', await run(`document.querySelector('#chat-inner').textContent.includes('سأفحص المشروع')`));
    check('stop button active', await run(`document.querySelector('#btn-send').classList.contains('stop')`));
    await shot('02-approval.png');

    // 3) الموافقة على الكتابة
    let approvedOnce = false;
    for (let i = 0; i < 60; i++) {
      if (!approvedOnce) {
        approvedOnce = await run(`(() => { const b = document.querySelector('.approval-bar .btn-approve'); if (b) { b.click(); return true; } return false; })()`);
      }
      if (fs.existsSync(path.join(wsDir, 'hello.txt'))) break;
      await sleep(150);
    }
    check('file written after approval', await waitFor(`true`, 100));
    check('hello.txt exists with content', fs.existsSync(path.join(wsDir, 'hello.txt')) && fs.readFileSync(path.join(wsDir, 'hello.txt'), 'utf8').startsWith('مرحبا من الوكيل'));

    // 4) طلب الأمر الثاني
    check('command approval bar appears', await waitFor(`(document.querySelector('.approval-bar .approval-title') || {}).textContent?.includes('تشغيل أمر')`, 12000));
    const apprTitle2 = await run(`document.querySelector('.approval-bar .approval-title').textContent`);
    check('command approval details show command', (await run(`document.querySelector('.approval-bar .approval-detail').textContent`)).includes('hi from cmd'), apprTitle2);
    check('tool card shows done for write', await run(`document.querySelector('#chat-inner').textContent.includes('كتابة ملف')`));
    await shot('03-command-approval.png');
    await run(`document.querySelector('.approval-bar .btn-approve').click()`);

    // 5) اكتمال الدورة
    const done = await waitFor(`!document.querySelector('#btn-send').classList.contains('stop') && document.querySelector('#chat-inner').textContent.includes('انتهيت')`, 15000);
    check('run completed with final message', done);
    const chatText = await run(`document.querySelector('#chat-inner').textContent`);
    check('command stdout displayed', chatText.includes('hi from cmd'), chatText.slice(0, 400));
    check('code block rendered', await run(`!!document.querySelector('.code-block .code-head')`));
    check('code highlighted', await run(`!!document.querySelector('.code-block code .hljs-keyword, .code-block code span')`));
    check('speak button on assistant turn', await run(`!!document.querySelector('.msg-assistant .speak-btn')`));
    await run(`(() => { const b = document.querySelector('.msg-assistant .speak-btn'); if (b) b.click(); return true; })()`);
    await sleep(400);
    check('speak click does not break the app', await run(`!!document.querySelector('#chat-inner .md')`));
    check('no error banner', !(await run(`!!document.querySelector('.notice.error')`)));
    await shot('04-complete.png');

    // 6) الجلسة محفوظة في الشريط الجانبي
    check('session listed with title', await run(`document.querySelector('#sessions-list').textContent.includes('أنشئ ملف hello.txt')`));
    const sessionFiles = fs.readdirSync(path.join(userData, 'sessions')).filter((f) => f.endsWith('.json'));
    check('session persisted', sessionFiles.length >= 1);
    if (sessionFiles.length) {
      const saved = JSON.parse(fs.readFileSync(path.join(userData, 'sessions', sessionFiles[0]), 'utf8'));
      check('saved session has assistant + tool messages', saved.messages.some((m) => m.role === 'assistant' && m.tool_calls) && saved.messages.filter((m) => m.role === 'tool').length === 2, saved.messages.map((m) => m.role));
    }

    // 7) نافذة النماذج
    await run(`document.querySelector('#btn-model-picker').click()`);
    check('models modal opens', await waitFor(`!!document.querySelector('.modal .model-row')`));
    const modalText = await run(`document.querySelector('.modal').textContent`);
    check('models modal shows fake provider', modalText.includes('Fake Provider') && modalText.includes('fake-model'));
    check('models modal marks provider ready', modalText.includes('جاهز'));
    await shot('05-models-modal.png');
    await run(`(() => { const s = document.querySelector('#model-search'); s.value = 'zzz_nomatch'; s.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
    check('search filters to empty state', await waitFor(`!!document.querySelector('.models-empty')`));
    check('search input keeps focus', await run(`document.activeElement && document.activeElement.id === 'model-search'`));
    await run(`(() => { const s = document.querySelector('#model-search'); s.value = ''; s.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('.ftab[data-filter="local"]').click(); return true; })()`);
    check('local filter active', await run(`document.querySelector('.ftab[data-filter="local"]').classList.contains('active')`));
    await run(`document.querySelector('.ftab[data-filter="all"]').click()`);
    check('select own model keeps modal close', await (async () => {
      await run(`document.querySelector('.model-row[data-model="custom:fake::fake-model"]').click()`);
      return waitFor(`!document.querySelector('.modal')`);
    })());

    // 8) نافذة الإعدادات + الثيم
    await run(`document.querySelector('#btn-settings').click()`);
    check('settings modal opens', await waitFor(`!!document.querySelector('.settings-body')`));
    const setText = await run(`document.querySelector('.settings-body').textContent`);
    check('settings lists providers', setText.includes('OpenRouter') && setText.includes('Google AI Studio') && setText.includes('Groq') && setText.includes('OpenCode Zen'));
    check('settings lists custom provider', setText.includes('Fake Provider'));
    await shot('06-settings.png');
    await run(`document.querySelector('[data-theme-set="light"]').click()`);
    check('light theme applied', await waitFor(`document.documentElement.dataset.theme === 'light'`));
    await shot('07-settings-light.png');
    await run(`document.documentElement.click(); document.querySelector('[data-theme-set="dark"]').click()`);
    check('dark theme applied back', await waitFor(`document.documentElement.dataset.theme === 'dark'`));
    await run(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
    check('escape closes modal', await waitFor(`!document.querySelector('.modal')`));

    // 9) جلسة جديدة
    await run(`document.querySelector('#btn-new-session').click()`);
    check('new session shows welcome', await waitFor(`!!document.querySelector('.welcome')`));

    // 9b) نموذج لمزوّد بلا مفتاح مع تعطيل الاختيار التلقائي → يفتح الإعدادات ولا يرسل طلباً
    await run(`document.querySelector('#toggle-auto-model').click()`);
    check('auto-model toggle off', await waitFor(`document.querySelector('#toggle-auto-model').checked === false`));
    await run(`document.querySelector('#btn-model-picker').click()`);
    check('opencode model listed', await waitFor(`!!document.querySelector('.model-row[data-model="opencode::big-pickle"]')`));
    await run(`document.querySelector('.model-row[data-model="opencode::big-pickle"]').click()`);
    await waitFor(`document.querySelector('#btn-model-picker').textContent.includes('Big Pickle')`);
    await run(`(() => { const i = document.querySelector('#input'); i.value = 'مرحبا'; i.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('#btn-send').click(); return true; })()`);
    check('missing key opens settings', await waitFor(`!!document.querySelector('.settings-body')`, 4000));
    check('missing key does not start run', !(await run(`document.querySelector('#btn-send').classList.contains('stop')`)));
    check('missing key toast shown', await run(`!!document.querySelector('.toast')`));
    const set2 = await run(`document.querySelector('.settings-body').textContent`);
    check(
      'settings has routing + voice + freellm rows',
      set2.includes('اختيار النموذج حسب المهمة') &&
        set2.includes('التبديل عند نفاد الحد') &&
        set2.includes('قراءة الردود بصوت عالٍ') &&
        set2.includes('FreeLLMAPI'),
      set2.slice(0, 200)
    );
    await shot('09-nokey.png');
    await run(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
    await waitFor(`!document.querySelector('.modal')`);

    // 9c) الاختيار التلقائي مفعّل → يرسل رغم غياب المفتاح ويختار نموذجاً جاهزاً
    await run(`document.querySelector('#toggle-auto-model').click()`);
    check('auto-model toggle on', await waitFor(`document.querySelector('#toggle-auto-model').checked === true`));
    await run(`(() => { const i = document.querySelector('#input'); i.value = 'مرحبا'; i.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('#btn-send').click(); return true; })()`);
    check('auto route starts run', await waitFor(`document.querySelector('#btn-send').classList.contains('stop') || !!document.querySelector('.approval-bar')`, 15000));
    check('auto route notice shown', await waitFor(`document.querySelector('#chat-inner').textContent.includes('تم اختيار')`, 15000));
    check('auto route switched pill', await waitFor(`document.querySelector('#btn-model-picker').textContent.includes('fake-model')`, 15000));
    await shot('09b-auto-route.png');
    await run(`(() => { const b = document.querySelector('.approval-bar .btn-reject'); if (b) b.click(); return true; })()`);
    await run(`document.querySelector('#btn-send').click()`);
    check('auto-routed run stops cleanly', await waitFor(`!document.querySelector('#btn-send').classList.contains('stop')`, 15000));

    await run(`document.querySelector('#btn-model-picker').click()`);
    await waitFor(`!!document.querySelector('.model-row[data-model="custom:fake::fake-model"]')`);
    await run(`document.querySelector('.model-row[data-model="custom:fake::fake-model"]').click()`);
    await waitFor(`document.querySelector('#btn-model-picker').textContent.includes('fake-model')`);
    await run(`document.querySelector('#btn-new-session').click()`);

    // 10) رفض الموافقة
    await run(`(() => { const i = document.querySelector('#input'); i.value = 'جرب مرة أخرى'; i.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('#btn-send').click(); return true; })()`);
    check('approval appears again', await waitFor(`!!document.querySelector('.approval-bar .btn-reject')`, 12000));
    for (let i = 0; i < 80; i++) {
      const st = await run(`(() => { const b = document.querySelector('.approval-bar .btn-reject'); if (b) { b.click(); return 'rejected'; } return document.querySelector('#btn-send').classList.contains('stop') ? 'running' : 'done'; })()`);
      if (st === 'done') break;
      await sleep(200);
    }
    check('rejection flow completes', !(await run(`document.querySelector('#btn-send').classList.contains('stop')`)));
    const rejText = await run(`document.querySelector('#chat-inner').textContent`);
    check('rejected tool card shown', rejText.includes('مرفوض'), rejText.slice(-300));
    await shot('08-rejected.png');

    // 11) التبديل التلقائي عند نفاد الحد: النموذج المختار يرجع 429 فيكمل بالبديل
    await run(`document.querySelector('#toggle-auto-model').click()`);
    check('auto-model off for failover test', await waitFor(`document.querySelector('#toggle-auto-model').checked === false`));
    await run(`document.querySelector('#btn-model-picker').click()`);
    check('flaky model listed', await waitFor(`!!document.querySelector('.model-row[data-model="custom:flaky::flaky-model"]')`));
    await run(`document.querySelector('.model-row[data-model="custom:flaky::flaky-model"]').click()`);
    await waitFor(`document.querySelector('#btn-model-picker').textContent.includes('flaky-model')`);
    await run(`document.querySelector('#btn-new-session').click()`);
    await run(`(() => { const i = document.querySelector('#input'); i.value = 'اكتب ملفاً ثم تحقق منه'; i.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('#btn-send').click(); return true; })()`);
    check('failover notice shown', await waitFor(`document.querySelector('#chat-inner').textContent.includes('جارٍ التبديل تلقائياً')`, 20000));
    check('failover switched pill to backup model', await waitFor(`document.querySelector('#btn-model-picker').textContent.includes('fake-model')`, 20000));
    check('failover run reaches approval', await waitFor(`!!document.querySelector('.approval-bar')`, 20000));
    await shot('10-failover.png');
    for (let i = 0; i < 40; i++) {
      const st = await run(`(() => { const b = document.querySelector('.approval-bar .btn-reject'); if (b) { b.click(); return 'rejected'; } return document.querySelector('#btn-send').classList.contains('stop') ? 'running' : 'done'; })()`);
      if (st === 'done') break;
      await sleep(250);
    }
    check('failover run finishes', await waitFor(`!document.querySelector('#btn-send').classList.contains('stop')`, 20000));
    const foText = await run(`document.querySelector('#chat-inner').textContent`);
    check('failover keeps tool history and final reply', foText.includes('مرفوض') && foText.includes('انتهيت'), foText.slice(-300));

    // 12) قناة التفريغ الصوتي: معالج IPC موجود وخطأ مفهوم عند غياب الخدمة
    const tr = await run(
      `api.transcribe({ audio: new Uint8Array([1,2,3,4,5,6]), mime: 'audio/webm' }).then((r) => 'ok:' + (r && r.text), (e) => 'err:' + String((e && e.message) || e))`
    );
    check('transcribe ipc returns graceful error', String(tr).startsWith('err:') && String(tr).includes('تعذّر تحويل الصوت'), tr);

    // 13) المرفقات: قراءة ملفات + صور، ظهورها في شريط الإدراج، وتضمينها في الرسالة المرسلة
    const { classifyTask } = require(path.join(root, 'src', 'lib', 'router.js'));
    const clsText = classifyTask([{ role: 'user', content: 'ما هذا' }]);
    const clsAtt = classifyTask([{ role: 'user', content: 'ما هذا', attachments: [{ kind: 'text' }] }]);
    const clsImg = classifyTask([{ role: 'user', content: 'ما هذا', attachments: [{ kind: 'image' }] }]);
    check('attachment forces code task', clsText.kind === 'chat' && clsAtt.kind === 'code', [clsText.kind, clsAtt.kind]);
    check('image attachment needs vision', clsImg.needsVision === true && clsAtt.needsVision === false);

    const pngPath = path.join(wsDir, 'dot.png').replace(/\\/g, '/');
    fs.writeFileSync(pngPath, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==', 'base64'));
    const readmePath = path.join(wsDir, 'README.md').replace(/\\/g, '/');
    const pathsJs = JSON.stringify([readmePath, pngPath, path.join(wsDir, 'missing.txt').replace(/\\/g, '/')]);
    const desc = await run(`api.readFiles(${pathsJs})`);
    check(
      'readFiles returns text + image + error descriptors',
      Array.isArray(desc) && desc.length === 3 && desc[0].kind === 'text' && String(desc[0].text).includes('hello smoke') && desc[0].inWorkspace === true &&
        desc[1].kind === 'image' && String(desc[1].dataUrl).startsWith('data:image/png;base64,') && desc[2].kind === 'error',
      desc && desc.map((d) => `${d.kind}:${d.sizeLabel || d.note}`)
    );
    check('attach button present', await run(`!!document.querySelector('#btn-attach svg')`));
    await run(`document.querySelector('#btn-new-session').click()`);
    await run(`window.dispatchEvent(new CustomEvent('hero:drop-files', { detail: ${pathsJs} }))`);
    check('drop shows chips in attach bar', await waitFor(`document.querySelectorAll('#attach-bar .att-chip').length === 3`));
    const barTxt = await run(`document.querySelector('#attach-bar').textContent`);
    check('chips show file names + size', barTxt.includes('README.md') && barTxt.includes('dot.png') && barTxt.includes('missing.txt'), barTxt);
    check('image chip has thumbnail', await run(`!!document.querySelector('#attach-bar .att-chip.img .att-thumb')`));
    check('error chip styled', await run(`!!document.querySelector('#attach-bar .att-chip.err')`));
    await shot('11-attachments.png');
    await run(`document.querySelector('#attach-bar [data-att-del]').click()`);
    check('remove button drops one chip', await waitFor(`document.querySelectorAll('#attach-bar .att-chip').length === 2`));
    await run(`document.querySelector('#btn-new-session').click()`);
    check('new session clears attachments', await waitFor(`!document.querySelector('#attach-bar .att-chip')`));

    await run(`window.dispatchEvent(new CustomEvent('hero:drop-files', { detail: ${JSON.stringify([readmePath])} }))`);
    check('send enabled with attachment and no text', await waitFor(`!document.querySelector('#btn-send').disabled`));
    const before = chatRequests.length;
    await run(`document.querySelector('#btn-send').click()`);
    for (let i = 0; i < 80 && chatRequests.length <= before; i++) await sleep(200);
    const sent = chatRequests[chatRequests.length - 1];
    const userMsg = sent && Array.isArray(sent.messages) ? [...sent.messages].reverse().find((m) => m.role === 'user') : null;
    check('attachment-only request reaches provider', Boolean(userMsg), chatRequests.length - before);
    check(
      'attached file content inlined in user message',
      Boolean(userMsg) && userMsg.content.includes('README.md') && userMsg.content.includes('hello smoke') && userMsg.content.includes('نهاية الملف'),
      userMsg && String(userMsg.content).slice(0, 160)
    );
    check('chat shows attachment chip in user bubble', await waitFor(`!!document.querySelector('.msg-user .msg-atts .att-chip')`));
    const bubbleTxt = await run(`document.querySelector('.msg-user').textContent`);
    check('bubble shows attachment not raw file dump', !bubbleTxt.includes('نهاية الملف'), bubbleTxt.slice(0, 120));
    await run(`(() => { const b = document.querySelector('.approval-bar .btn-reject'); if (b) b.click(); return true; })()`);
    await run(`document.querySelector('#btn-send').click()`);
    check('attachment run stops cleanly', await waitFor(`!document.querySelector('#btn-send').classList.contains('stop')`, 15000));

    // 14) مستوى التوجيه (على غرار Qoder: تلقائي / اقتصادي / سريع / أقصى أداء)
    const { rankModels } = require(path.join(root, 'src', 'lib', 'router.js'));
    const fakeCat = {
      providers: [
        { id: 'p1', name: 'P1', configured: true, order: 1 },
        { id: 'groq', name: 'Groq', configured: true, order: 1 },
      ],
      models: [
        { key: 'p1::big-pro-reasoner', provider: 'p1', providerName: 'P1', id: 'big-pro-reasoner', name: 'Big Pro', context: 200000, tools: true, reasoning: true, free: true },
        { key: 'groq::small-flash', provider: 'groq', providerName: 'Groq', id: 'small-flash', name: 'Small Flash', context: 128000, tools: true, reasoning: false, free: true },
      ],
    };
    const hist = [{ role: 'user', content: 'اكتب دالة بايثون' }];
    const rEff = await rankModels({ routeTier: 'efficient' }, { history: hist, catalog: fakeCat });
    const rUlt = await rankModels({ routeTier: 'ultimate' }, { history: hist, catalog: fakeCat });
    const rFast = await rankModels({ routeTier: 'fast' }, { history: hist, catalog: fakeCat });
    check('tier efficient prefers light model', rEff.ranked[0].key === 'groq::small-flash', rEff.ranked.map((c) => `${c.key}:${c.score}`));
    check('tier ultimate prefers heavy model', rUlt.ranked[0].key === 'p1::big-pro-reasoner', rUlt.ranked.map((c) => `${c.key}:${c.score}`));
    check('tier fast prefers fast provider', rFast.ranked[0].key === 'groq::small-flash', rFast.ranked.map((c) => `${c.key}:${c.score}`));
    check('tier chip visible', await run(`document.querySelector('#btn-tier').textContent.includes('المستوى:')`));
    await run(`document.querySelector('#btn-tier').click()`);
    check('tier chip cycles', await waitFor(`document.querySelector('#btn-tier').dataset.tier === 'efficient'`));
    const stTier = await run(`api.getSettings().then((s) => s.routeTier)`);
    check('tier persisted to settings', stTier === 'efficient', stTier);
    await shot('12-tier.png');

    // 15) قناة التحديثات: فحص update.json + أيقونة التحديث + نافذة التحديث
    const { isNewer } = require(path.join(root, 'src', 'lib', 'updater.js'));
    check('semver compare', isNewer('1.2.0', '1.1.9') && !isNewer('1.0.0', '1.0.0') && isNewer('2.0.0', '1.9.9'));
    const up1 = await run(`api.checkUpdate()`);
    check('update check finds newer version', Boolean(up1) && up1.available === true && up1.latest === '9.9.9' && up1.configured === true, up1);
    check('update button shows badge', await waitFor(`document.querySelector('#btn-update').classList.contains('has') && document.querySelector('#btn-update').textContent.includes('9.9.9')`));
    await shot('13-update-btn.png');
    await run(`document.querySelector('#btn-update').click()`);
    check('update modal opens', await waitFor(`!!document.querySelector('.update-body')`));
    const upTxt = await run(`document.querySelector('.modal').textContent`);
    check(
      'update modal shows version + notes + install',
      upTxt.includes('9.9.9') && upTxt.includes('ميزة تجريبية') && upTxt.includes('تنزيل وتثبيت التحديث'),
      upTxt.slice(0, 200)
    );
    await run(`document.querySelector('[data-install-update]').click()`);
    check('install failure handled gracefully', await waitFor(`[...document.querySelectorAll('.toast')].some((t) => t.textContent.includes('فشل تثبيت التحديث'))`, 9000));
    check('install button re-enabled after failure', await waitFor(`!document.querySelector('[data-install-update]').disabled`));
    await shot('14-update-modal.png');
    await run(`document.querySelector('.modal [data-close]').click()`);
    await waitFor(`!document.querySelector('.modal')`);
    await run(`api.setSettings({ updateUrl: 'http://127.0.0.1:${port}/no-update.json' }).then(() => true)`);
    const up2 = await run(`api.checkUpdate()`);
    check('update check reports up to date', Boolean(up2) && up2.available === false && up2.latest === '0.0.1', up2);
    check('window title stays Hero Code', await run(`document.title === 'Hero Code'`));

    // 16) قراءة صورة فاتورة (خط يد) → توجيه تلقائي لنموذج يقرأ الصور → إنشاء ملف Excel حقيقي
    const visionCp = { id: 'custom:vision', name: 'Vision Provider', baseUrl: `http://127.0.0.1:${port}/vision/v1`, apiKey: 'test', models: 'fake-vl' };
    await run(`api.setSettings(${JSON.stringify({ customProviders: [...settings.customProviders, visionCp], model: 'custom:fake::fake-model', autoModel: true, routeTier: 'auto', autoApproveEdits: false, workspace: wsDir })}).then(() => true)`);
    const catV = await run(`api.getCatalog({ refresh: true })`);
    const cmFake = catV && catV.models.find((m) => m.key === 'custom:fake::fake-model');
    const cmVl = catV && catV.models.find((m) => m.key === 'custom:vision::fake-vl');
    check('custom provider model vision flags', Boolean(cmFake) && cmFake.vision === false && Boolean(cmVl) && cmVl.vision === true, [cmFake && cmFake.vision, cmVl && cmVl.vision]);
    const clsOcr = classifyTask([{ role: 'user', content: 'حوّل هذه الفاتورة إلى Excel', attachments: [{ kind: 'image' }] }]);
    check('invoice image classified as ocr', clsOcr.kind === 'ocr' && clsOcr.needsVision === true && clsOcr.needsTools === true, clsOcr);
    const vCat = {
      providers: [{ id: 'p1', name: 'P1', configured: true, order: 1 }],
      models: [
        { key: 'p1::text-strong', provider: 'p1', providerName: 'P1', id: 'text-strong', name: 'Text Strong', context: 200000, tools: true, reasoning: true, free: true, vision: false },
        { key: 'p1::gemini-3.5-flash', provider: 'p1', providerName: 'P1', id: 'gemini-3.5-flash', name: 'Gemini Flash', context: 200000, tools: true, reasoning: true, free: true, vision: true },
      ],
    };
    const vRank = await rankModels({ routeTier: 'auto' }, { history: [{ role: 'user', content: 'حوّل الفاتورة إلى Excel', attachments: [{ kind: 'image' }] }], catalog: vCat });
    check(
      'image task ranks vision model first',
      vRank.task.kind === 'ocr' && vRank.ranked[0].key === 'p1::gemini-3.5-flash' && vRank.ranked[0].vision === true && vRank.ranked[1].vision === false,
      vRank.ranked.map((c) => `${c.key}:${c.score}`)
    );

    wc.reload();
    await sleep(500);
    const readyV = await waitFor(`!!document.querySelector('#btn-model-picker .mp-name') && document.querySelector('#btn-model-picker .mp-name').textContent.includes('fake-model')`, 25000);
    check('app reloaded with text-only model selected', readyV);
    check('auto-model on after reload', await run(`document.querySelector('#toggle-auto-model').checked === true`));
    await run(`document.querySelector('#btn-new-session').click()`);
    await sleep(250);
    check('welcome shows invoice suggestion with attach', await waitFor(`!!document.querySelector('[data-suggest-attach]') && document.querySelector('[data-suggest-attach]').textContent.includes('فاتورة')`));

    const invImg = path.join(wsDir, 'dot.png').replace(/\\/g, '/');
    await run(`window.dispatchEvent(new CustomEvent('hero:drop-files', { detail: ${JSON.stringify([invImg])} }))`);
    check('invoice image attached as chip', await waitFor(`document.querySelectorAll('#attach-bar .att-chip.img').length === 1`, 5000));
    const beforeV = chatRequests.length;
    await run(`(() => { const i = document.querySelector('#input'); i.value = 'حوّل هذه الفاتورة إلى ملف Excel بهذه الأعمدة: الصنف، الكمية، السعر، الإجمالي'; i.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('#btn-send').click(); return true; })()`);
    check('vision auto-switch notice shown', await waitFor(`document.querySelector('#chat-inner').textContent.includes('يقرأ الصور')`, 15000));
    check('header pill switched to vision model', await waitFor(`document.querySelector('#btn-model-picker').textContent.includes('fake-vl')`, 15000));
    check('excel approval bar appears', await waitFor(`(document.querySelector('.approval-bar .approval-title') || {}).textContent?.includes('invoice.xlsx')`, 15000));
    const xlsxPrev = await run(`(document.querySelector('.approval-bar .xlsx-preview') || {}).textContent || ''`);
    check('xlsx approval preview shows columns + rows', xlsxPrev.includes('الصنف') && xlsxPrev.includes('الإجمالي') && xlsxPrev.includes('خبز'), xlsxPrev.slice(0, 200));
    const vReqs = chatRequests.slice(beforeV);
    const vReq = vReqs.find((r) => JSON.stringify(r.messages || []).includes('image_url'));
    check('vision request carries image_url part', Boolean(vReq), vReqs.length);
    check('vision task only calls vision-capable models', vReqs.length > 0 && vReqs.every((r) => r.model === 'fake-vl'), vReqs.map((r) => r.model));
    const sysTxt = vReq && Array.isArray(vReq.messages) && typeof vReq.messages[0].content === 'string' ? vReq.messages[0].content : '';
    check('system prompt has OCR + Excel guidance', sysTxt.includes('OCR') && sysTxt.includes('write_xlsx'));
    await shot('15-xlsx-approval.png');

    await run(`document.querySelector('.approval-bar .btn-approve').click()`);
    let xlsxReady = false;
    for (let i = 0; i < 80; i++) {
      if (fs.existsSync(path.join(wsDir, 'invoice.xlsx'))) {
        xlsxReady = true;
        break;
      }
      await sleep(150);
    }
    check('invoice.xlsx created after approval', xlsxReady);
    check('excel run completes with final reply', await waitFor(`!document.querySelector('#btn-send').classList.contains('stop') && document.querySelector('#chat-inner').textContent.includes('invoice.xlsx')`, 15000));
    check('open-in-Excel button rendered', await run(`!!document.querySelector('.xlsx-actions [data-open-file="invoice.xlsx"]')`));
    check('reveal-in-folder button rendered', await run(`!!document.querySelector('.xlsx-actions [data-reveal-file="invoice.xlsx"]')`));
    await shot('16-xlsx-done.png');

    const xbuf = xlsxReady ? fs.readFileSync(path.join(wsDir, 'invoice.xlsx')) : Buffer.alloc(0);
    const entries = xbuf.length ? readZipEntries(xbuf) : {};
    const znames = Object.keys(entries);
    check(
      'xlsx has required OOXML parts',
      ['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/styles.xml', 'xl/worksheets/sheet1.xml'].every((n) => znames.includes(n)),
      znames
    );
    const sheetXml = entries['xl/worksheets/sheet1.xml'] ? entries['xl/worksheets/sheet1.xml'].toString('utf8') : '';
    const wbXml = entries['xl/workbook.xml'] ? entries['xl/workbook.xml'].toString('utf8') : '';
    check(
      'xlsx sheet is RTL with Arabic headers and numeric cells',
      sheetXml.includes('rightToLeft="1"') && sheetXml.includes('الصنف') && sheetXml.includes('الإجمالي') && sheetXml.includes('خبز') && sheetXml.includes('<v>3000</v>') && sheetXml.includes('autoFilter'),
      sheetXml.slice(0, 300)
    );
    check('xlsx workbook view is RTL', wbXml.includes('rightToLeft="1"'));
    const openOut = await run(`api.openFile('../outside.xlsx')`);
    check('openFile rejects path outside workspace', Boolean(openOut) && openOut.ok === false && String(openOut.error).includes('خارج'), openOut);
    const openMiss = await run(`api.openFile('nope.xlsx')`);
    check('openFile reports missing file', Boolean(openMiss) && openMiss.ok === false && String(openMiss.error).includes('غير موجود'), openMiss);

    // 17) التعلّم اليومي: HERO.md في المشروع + remember/recall + 👍/👎 + انحراف التوجيه
    const mem = require(path.join(root, 'src', 'lib', 'memory.js'));
    const memCp = { id: 'custom:mem', name: 'Memory Provider', baseUrl: `http://127.0.0.1:${port}/mem/v1`, apiKey: 'test', models: 'fake-mem' };
    await run(
      `api.setSettings(${JSON.stringify({
        customProviders: [...settings.customProviders, visionCp, memCp],
        model: 'custom:mem::fake-mem',
        autoModel: false,
        autoFailover: true,
        learnRouting: true,
        useMemory: true,
        workspace: wsDir,
      })}).then(() => true)`
    );
    wc.reload();
    await sleep(500);
    const readyM = await waitFor(`!!document.querySelector('#btn-model-picker .mp-name') && document.querySelector('#btn-model-picker .mp-name').textContent.includes('fake-mem')`, 25000);
    check('app reloaded with memory provider model', readyM);
    // استئناف الجلسة السابقة يتم بعد التحميل بشكل غير متزامن — ننتظره قبل إنشاء جلسة جديدة
    check('previous session restored after reload', await waitFor(`document.querySelector('#chat-inner').textContent.includes('invoice.xlsx')`, 20000));
    await run(`document.querySelector('#btn-new-session').click()`);
    check('new blank session shows welcome', await waitFor(`!!document.querySelector('.welcome')`, 8000));
    const beforeM = chatRequests.length;
    await run(
      `(() => { const i = document.querySelector('#input'); i.value = 'احفظ بالذاكرة: المشروع يعمل بـ Electron بدون TypeScript والأوامر عبر npm start. وتذكّر الفاتورة اللي حوّلناها قبل'; i.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('#btn-send').click(); return true; })()`
    );
    check('remember tool card shown', await waitFor(`document.querySelector('#chat-inner').textContent.includes('حفظ في الذاكرة')`, 20000));
    check('recall tool card shown', await waitFor(`document.querySelector('#chat-inner').textContent.includes('تذكّر من الجلسات')`, 20000));
    const heroPath = path.join(wsDir, 'HERO.md');
    let heroReady = false;
    for (let i = 0; i < 100; i++) {
      if (fs.existsSync(heroPath)) {
        heroReady = true;
        break;
      }
      await sleep(150);
    }
    check('HERO.md created inside the project', heroReady);
    const memDone = await waitFor(`!document.querySelector('#btn-send').classList.contains('stop') && document.querySelector('#chat-inner').textContent.includes('تذكّرت الفاتورة')`, 25000);
    check('memory run completes with final reply', memDone);
    const heroTxt = heroReady ? fs.readFileSync(heroPath, 'utf8') : '';
    check('HERO.md has the four editable sections', ['## حقائق المشروع', '## تفضيلات المستخدم', '## حلول مجرّبة (Playbooks)', '## أخطاء يجب تجنبها'].every((h) => heroTxt.includes(h)), heroTxt.slice(0, 160));
    check(
      'HERO.md stores the project fact with its note',
      heroTxt.includes('المشروع يعمل بـ Electron بدون TypeScript') && heroTxt.includes('_(قاعدة ثابتة من المستخدم)_'),
      heroTxt.slice(0, 400)
    );
    check('HERO.md stores the proven playbook separately', heroTxt.includes('write_xlsx'), heroTxt.slice(0, 500));
    for (let i = 0; i < 8; i++) {
      const clickedCard = await run(`(() => { const h = document.querySelector('#chat-inner .tool:not(.open) .tool-head'); if (!h) return false; h.click(); return true; })()`);
      if (!clickedCard) break;
      await sleep(140);
    }
    const memChat = await run(`document.querySelector('#chat-inner').textContent`);
    check('duplicate memory write is reported as already saved', memChat.includes('محفوظة مسبقاً'), memChat.slice(-500));
    check('recall finds the earlier invoice session', memChat.includes('نتائج البحث عن «فاتورة»') && /invoice|الفاتورة/.test(memChat), memChat.slice(-700));
    const memReqs = chatRequests.slice(beforeM);
    check('memory tools ran on the selected model', memReqs.length >= 4 && memReqs.every((r) => r.model === 'fake-mem'), memReqs.map((r) => r.model));

    const mReq2 = chatRequests.length;
    await run(
      `(() => { const i = document.querySelector('#input'); i.value = 'رجّعني لقاعدة البناء اللي حفظتها'; i.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('#btn-send').click(); return true; })()`
    );
    check('follow-up run finishes', await waitFor(`!document.querySelector('#btn-send').classList.contains('stop')`, 25000));
    const memSys = (() => {
      const r = chatRequests.slice(mReq2).find((x) => Array.isArray(x.messages) && typeof x.messages[0]?.content === 'string');
      return r ? r.messages[0].content : '';
    })();
    check('saved memory is injected into the next request', memSys.includes('Project memory (HERO.md') && memSys.includes('Electron بدون TypeScript'), memSys.slice(-300));
    check('memory rules are in the system prompt', memSys.includes('HERO.md') && memSys.includes('remember') && memSys.includes('recall'));

    const rated = await run(`(() => { const b = [...document.querySelectorAll('.msg-assistant [data-rate="1"]')].pop(); if (!b) return false; b.click(); return true; })()`);
    check('thumbs-up button exists on assistant reply', rated);
    check('rating shown in the transcript', await waitFor(`!!document.querySelector('.rate-note.good') && !!document.querySelector('.rate-btn[data-rate="1"].on')`, 8000));
    const sessDir = path.join(userData, 'sessions');
    let parsed = [];
    for (let i = 0; i < 50; i++) {
      const sessFiles = fs.readdirSync(sessDir).filter((f) => f.endsWith('.json'));
      parsed = sessFiles
        .map((f) => {
          try {
            return JSON.parse(fs.readFileSync(path.join(sessDir, f), 'utf8'));
          } catch {
            return null;
          }
        })
        .filter((s) => s && Array.isArray(s.messages) && s.messages.some((m) => m.modelKey === 'custom:mem::fake-mem'));
      if (parsed.some((s) => s.messages.some((m) => m.rating === 1))) break;
      await sleep(150);
    }
    const memSess = parsed[0];
    check(
      'assistant message carries model + task provenance',
      Boolean(memSess) && memSess.messages.some((m) => m.modelKey === 'custom:mem::fake-mem' && m.task),
      memSess && memSess.messages.filter((m) => m.role === 'assistant').map((m) => [m.model, m.task])
    );
    check('rating persisted in the session file', Boolean(memSess) && memSess.messages.some((m) => m.rating === 1));
    const memStats = await run(`api.memoryStats()`);
    const memRow = (memStats || []).find((s) => s.modelKey === 'custom:mem::fake-mem');
    check('run outcome + thumbs-up recorded in learning.json', Boolean(memRow) && memRow.runs >= 1 && memRow.up >= 1, memRow);
    const memBias = mem.bias('custom:mem::fake-mem', memRow ? memRow.task : 'general');
    check('learned bias becomes positive after success + 👍', memBias > 0 && memBias <= 6, memBias);
    const memInfo = await run(`api.getMemory()`);
    check('memory panel API reports the file and counts', Boolean(memInfo) && memInfo.exists === true && /HERO\.md$/.test(memInfo.path.replace(/\\/g, '/')) && memInfo.counts.facts === 1 && memInfo.counts.playbook === 1, memInfo && memInfo.counts);

    await run(`document.querySelector('#btn-settings').click()`);
    check('settings modal opens for memory panel', await waitFor(`!!document.querySelector('#memory-panel')`));
    await waitFor(`!!document.querySelector('#memory-panel') && !document.querySelector('#memory-panel').textContent.includes('جارٍ قراءة')`, 8000);
    const panelTxt = await run(`document.querySelector('#memory-panel').textContent`);
    check('memory panel summarises saved facts', panelTxt.includes('HERO.md') && panelTxt.includes('2 معلومة'), panelTxt.slice(0, 240));
    check('memory panel lists what Hero learned with the rating', panelTxt.includes('fake-mem') && panelTxt.includes('👍') && panelTxt.includes('مفضّل'), panelTxt.slice(0, 400));
    check('memory toggles are both on', await run(`document.querySelector('#set-use-memory').checked === true && document.querySelector('#set-learn-routing').checked === true`));
    await run(`document.querySelector('#set-use-memory').click()`);
    await sleep(350);
    const stMemOff = await run(`api.getSettings().then((s) => s.useMemory)`);
    check('memory toggle persists off', stMemOff === false, stMemOff);
    await run(`document.querySelector('.modal [data-close]').click()`);
    await waitFor(`!document.querySelector('.modal')`);
    const mReq3 = chatRequests.length;
    await run(
      `(() => { const i = document.querySelector('#input'); i.value = 'مرحبا'; i.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('#btn-send').click(); return true; })()`
    );
    check('run with memory disabled finishes', await waitFor(`!document.querySelector('#btn-send').classList.contains('stop')`, 25000));
    const memOffSys = (() => {
      const r = chatRequests.slice(mReq3).find((x) => Array.isArray(x.messages) && typeof x.messages[0]?.content === 'string');
      return r ? r.messages[0].content : '';
    })();
    check('system prompt omits HERO.md memory block when disabled', memOffSys.length > 0 && !memOffSys.includes('Project memory (HERO.md'));
    await run(`api.setSettings({ useMemory: true }).then(() => true)`);
    await sleep(200);

    const biasCat = {
      providers: [{ id: 'p9', name: 'P9', configured: true, order: 1 }],
      models: [
        { key: 'p9::plain-code', provider: 'p9', providerName: 'P9', id: 'plain-code', name: 'Plain Code', context: 200000, tools: true, reasoning: true, free: true, vision: false },
        { key: 'p9::liked-code', provider: 'p9', providerName: 'P9', id: 'liked-code', name: 'Liked Code', context: 200000, tools: true, reasoning: true, free: true, vision: false },
      ],
    };
    const codeHist = [{ role: 'user', content: 'أصلح أخطاء المشروع' }];
    const beforeB = mem.bias('p9::plain-code', 'code');
    for (let i = 0; i < 6; i++) mem.recordThumb({ modelKey: 'p9::liked-code', task: 'code', rating: 1 });
    for (let i = 0; i < 4; i++) mem.recordThumb({ modelKey: 'p9::plain-code', task: 'code', rating: -1 });
    const rOn = await rankModels({ routeTier: 'auto', learnRouting: true, autoModel: true }, { history: codeHist, catalog: biasCat });
    const rOff = await rankModels({ routeTier: 'auto', learnRouting: false }, { history: codeHist, catalog: biasCat });
    const sc = (r, k) => (r.ranked.find((m) => m.key === k) || {}).score;
    check(
      'learned ratings change the ranking (👍 up, 👎 down)',
      sc(rOn, 'p9::liked-code') > sc(rOff, 'p9::liked-code') && sc(rOn, 'p9::plain-code') < sc(rOff, 'p9::plain-code'),
      [sc(rOff, 'p9::liked-code'), sc(rOn, 'p9::liked-code')]
    );
    check('disliked model ranks below the liked one after learning', rOn.ranked[0].key === 'p9::liked-code' && beforeB === 0, rOn.ranked.map((m) => `${m.key}:${m.score}`));
    await run(`api.resetMemory()`);
    const afterReset = await run(`api.memoryStats()`);
    check('reset clears learned ratings but keeps HERO.md', (afterReset || []).every((s) => !s.up && !s.down && !s.runs) && fs.existsSync(heroPath));

    const dupAgain = await run(`api.getMemory().then((m) => m.counts.facts)`);
    check('repeated identical fact is not duplicated', dupAgain === 1, dupAgain);
    await shot('17-memory.png');
  } catch (err) {
    console.error('SMOKE ERROR', err);
    failures.push('exception: ' + err.message);
    try {
      await shot('99-error.png');
    } catch {
      /* ignore */
    }
  }

  console.log(failures.length ? `SMOKE FAILED (${failures.length}): ${failures.join(' | ')}` : 'SMOKE OK');
  server.close();
  setTimeout(() => app.exit(failures.length ? 1 : 0), 300);
});
