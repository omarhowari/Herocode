/* فحص حي للواجهة: جلسة حقيقية بدون أي مفاتيح API — يجب أن يرد الوكيل عبر FreeLLMAPI المحلي */
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = path.join(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'herocode-liveui-'));
const userData = path.join(tmp, 'userdata');
fs.mkdirSync(path.join(userData, 'sessions'), { recursive: true });
fs.writeFileSync(
  path.join(userData, 'settings.json'),
  JSON.stringify({ apiKeys: {}, model: null, workspace: null, autoModel: true, autoFailover: true, theme: 'dark', customProviders: [] }, null, 2),
  'utf8'
);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
process.env.HERO_USERDATA = userData;
const { app, BrowserWindow } = require('electron');
require(path.join(root, 'src', 'main.js'));

app.whenReady().then(async () => {
  let win = null;
  for (let i = 0; i < 100; i++) {
    win = BrowserWindow.getAllWindows()[0];
    if (win && !win.webContents.isLoading()) break;
    await sleep(150);
  }
  const run = (js) => win.webContents.executeJavaScript(js, true);
  const waitFor = async (js, ms = 60000) => {
    const start = Date.now();
    while (Date.now() - start < ms) {
      try {
        if (await run(js)) return true;
      } catch {
        /* ignore */
      }
      await sleep(300);
    }
    return false;
  };

  const ready = await waitFor(`!!document.querySelector('#btn-model-picker .mp-name') && !document.querySelector('#btn-model-picker .mp-name').textContent.includes('اختر')`, 40000);
  console.log('picker ready:', ready, '| pill:', await run(`document.querySelector('#btn-model-picker').textContent.replace(/\\s+/g,' ')`));
  await run(`(() => { const i = document.querySelector('#input'); i.value = 'صباح الخير! ما اسمك ومن أنت؟ أجب بسطر واحد.'; i.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('#btn-send').click(); return true; })()`);
  const done = await waitFor(`!document.querySelector('#btn-send').classList.contains('stop') && document.querySelectorAll('.msg-assistant').length > 0`, 90000);
  const text = await run(`document.querySelector('#chat-inner').textContent.replace(/\\s+/g,' ')`);
  console.log('run finished:', done);
  console.log('chat text:', text.slice(0, 700));
  console.log('notices:', await run(`Array.from(document.querySelectorAll('.notice')).map(n => n.textContent.trim()).join(' || ')`));
  console.log('sessions:', await run(`document.querySelector('#sessions-list').textContent.replace(/\\s+/g,' ').slice(0,160)`));
  fs.mkdirSync(path.join(root, '.smoke'), { recursive: true });
  const img = await win.webContents.capturePage();
  fs.writeFileSync(path.join(root, '.smoke', 'live-ui.png'), img.toPNG());
  app.exit(0);
});
