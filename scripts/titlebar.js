const fs = require('fs');
const os = require('os');
const path = require('path');

const root = path.join(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'herocode-tb-'));
const userData = path.join(tmp, 'userdata');
fs.mkdirSync(path.join(userData, 'cache'), { recursive: true });
fs.writeFileSync(path.join(userData, 'cache', 'models-dev.json'), '{}', 'utf8');
fs.writeFileSync(path.join(userData, 'cache', 'live-opencode.json'), '[]', 'utf8');
fs.writeFileSync(path.join(userData, 'cache', 'live-openrouter.json'), '[]', 'utf8');
fs.writeFileSync(
  path.join(userData, 'settings.json'),
  JSON.stringify({ apiKeys: {}, model: null, workspace: null, theme: 'dark', customProviders: [] }, null, 2),
  'utf8'
);
process.env.HERO_USERDATA = userData;
const { app, BrowserWindow } = require('electron');
require(path.join(root, 'src', 'main.js'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  let win = null;
  for (let i = 0; i < 80; i++) {
    win = BrowserWindow.getAllWindows()[0];
    if (win && !win.webContents.isLoading()) break;
    await sleep(150);
  }
  await sleep(2500);
  const out = path.join(root, '.smoke');
  fs.mkdirSync(out, { recursive: true });
  const left = await win.webContents.capturePage({ x: 0, y: 0, width: 420, height: 44 });
  fs.writeFileSync(path.join(out, 'tb-left.png'), left.toPNG());
  const size = win.getSize();
  const right = await win.webContents.capturePage({ x: Math.max(0, size[0] - 420), y: 0, width: 420, height: 44 });
  fs.writeFileSync(path.join(out, 'tb-right.png'), right.toPNG());
  console.log('window size', size.join('x'));
  app.exit(0);
})();
