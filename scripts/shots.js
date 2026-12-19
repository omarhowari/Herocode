/* لقطات شاشة للواجهة الحقيقية (كتالوج حي) */
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = path.join(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'herocode-shots-'));
const userData = path.join(tmp, 'userdata');
const wsDir = path.join(tmp, 'workspace');
const shotsDir = path.join(root, '.smoke');
fs.mkdirSync(path.join(userData, 'cache'), { recursive: true });
fs.mkdirSync(wsDir, { recursive: true });
fs.mkdirSync(shotsDir, { recursive: true });
fs.writeFileSync(
  path.join(userData, 'settings.json'),
  JSON.stringify({ apiKeys: {}, model: null, workspace: wsDir, theme: 'dark', customProviders: [], autoApproveEdits: false }, null, 2),
  'utf8'
);
process.env.HERO_USERDATA = userData;
process.env.HERO_DEBUG = '1';

const { app, BrowserWindow } = require('electron');
require(path.join(root, 'src', 'main.js'));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  let win = null;
  for (let i = 0; i < 100; i++) {
    win = BrowserWindow.getAllWindows()[0];
    if (win && !win.webContents.isLoading()) break;
    await sleep(150);
  }
  const wc = win.webContents;
  const run = (code) => wc.executeJavaScript(code, true);
  const wait = async (js, timeout = 40000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      try {
        if (await run(js)) return true;
      } catch {
        /* ignore */
      }
      await sleep(200);
    }
    return false;
  };
  const shot = async (name) => {
    await sleep(600);
    const img = await wc.capturePage();
    fs.writeFileSync(path.join(shotsDir, name), img.toPNG());
    console.log('shot', name);
  };

  await wait(`!!document.querySelector('#btn-model-picker .mp-name') && document.querySelector('#btn-model-picker .mp-name').textContent !== 'اختر نموذجاً'`, 60000);
  console.log('model pill:', await run(`document.querySelector('#btn-model-picker').textContent`));
  console.log('models count:', await run(`document.querySelector('#models-count').textContent`));
  console.log('welcome stats:', await run(`document.querySelector('.w-stats')?.textContent.replace(/\\s+/g,' ')`));
  await shot('real-01-welcome.png');

  await run(`document.querySelector('#btn-model-picker').click()`);
  await wait(`document.querySelectorAll('.model-row').length > 5`);
  console.log('groups:', await run(`document.querySelectorAll('.provider-group').length`));
  console.log('rows:', await run(`document.querySelectorAll('.model-row').length`));
  await shot('real-02-models.png');
  await run(`(() => { const s = document.querySelector('#model-search'); s.value = 'free'; s.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  await sleep(400);
  console.log('filtered rows:', await run(`document.querySelectorAll('.model-row').length`));
  await shot('real-03-search.png');
  await run(`document.querySelector('.ftab[data-filter="configured"]').click()`);
  await sleep(400);
  await shot('real-04-configured-empty.png');
  await run(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);

  await run(`document.querySelector('#btn-settings').click()`);
  await wait(`!!document.querySelector('.settings-body')`);
  await shot('real-05-settings.png');
  await run(`document.querySelector('.settings-body').scrollTop = 99999; true`);
  await sleep(300);
  await shot('real-06-settings-bottom.png');
  await run(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  await sleep(300);

  await run(`document.querySelector('#btn-model-picker').click()`);
  await wait(`!!document.querySelector('.model-row')`);
  await run(`document.querySelector('.model-row').click()`);
  await sleep(500);
  await run(`(() => { const i = document.querySelector('#input'); i.value = 'اشرح لي بنية هذا المشروع'; i.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('#btn-send').click(); return true; })()`);
  await wait(`!!document.querySelector('.notice.error, .msg-assistant')`, 30000);
  await sleep(1500);
  await shot('real-07-nokey.png');
  console.log('chat text:', (await run(`document.querySelector('#chat-inner').textContent`)).slice(0, 300));
  app.exit(0);
}

main().catch((e) => {
  console.error(e);
  app.exit(1);
});
