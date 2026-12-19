/* قناة التحديثات: فحص update.json + تنزيل الحزمة + تثبيتها بعد إغلاق التطبيق */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const CHECK_TIMEOUT = 12000;

function parseVer(v) {
  return String(v || '0')
    .replace(/^v/i, '')
    .split(/[.\-+\s]/)
    .slice(0, 3)
    .map((x) => parseInt(x, 10) || 0);
}

function isNewer(latest, current) {
  const a = parseVer(latest);
  const b = parseVer(current);
  for (let i = 0; i < 3; i++) {
    if ((a[i] || 0) > (b[i] || 0)) return true;
    if ((a[i] || 0) < (b[i] || 0)) return false;
  }
  return false;
}

function normalizeUrl(u) {
  const s = String(u || '').trim();
  return /^https?:\/\//i.test(s) ? s : '';
}

/* رابط قناة التحديثات: من الإعدادات، أو متغير البيئة، أو package.json */
function feedUrl(settings) {
  return (
    normalizeUrl(settings && settings.updateUrl) ||
    normalizeUrl(process.env.HERO_UPDATE_URL) ||
    normalizeUrl(require(path.join(__dirname, '..', '..', 'package.json')).updateFeed)
  );
}

async function checkForUpdate(settings, { current } = {}) {
  const cur = String(current || '0.0.0');
  const url = feedUrl(settings);
  if (!url) return { configured: false, current: cur, available: false };
  try {
    const res = await fetch(`${url}${url.includes('?') ? '&' : '?'}t=${Date.now()}`, {
      headers: { Accept: 'application/json', 'User-Agent': `hero-code/${cur}`, 'Cache-Control': 'no-cache' },
      signal: AbortSignal.timeout(CHECK_TIMEOUT),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const j = await res.json();
    const latest = String(j.version || j.tag_name || j.tag || '').replace(/^v/i, '').trim();
    if (!/^\d+(\.\d+)*/.test(latest)) throw new Error('ملف قناة التحديثات لا يحتوي رقم إصدار صالح');
    const abs = (u) => {
      try {
        return new URL(String(u), url).toString();
      } catch {
        return '';
      }
    };
    const rawUrl = j.url || j.downloadUrl || (Array.isArray(j.assets) && j.assets[0] && j.assets[0].browser_download_url) || '';
    const out = {
      configured: true,
      current: cur,
      latest,
      available: isNewer(latest, cur),
      notes: String(j.notes || j.body || j.changelog || '').slice(0, 4000),
      url: rawUrl ? abs(rawUrl) : '',
      pageUrl: j.pageUrl ? abs(j.pageUrl) : '',
      publishedAt: j.publishedAt || j.published_at || '',
      checkedAt: Date.now(),
    };
    return out;
  } catch (err) {
    return { configured: true, current: cur, available: false, error: String((err && err.message) || err), checkedAt: Date.now() };
  }
}

async function downloadFile(url, dest, onProgress) {
  const res = await fetch(url, { headers: { 'User-Agent': 'hero-code-updater' }, signal: AbortSignal.timeout(30 * 60 * 1000) });
  if (!res.ok) throw new Error(`تعذّر تنزيل الحزمة (HTTP ${res.status})`);
  const total = Number(res.headers.get('content-length')) || 0;
  let received = 0;
  const out = fs.createWriteStream(dest);
  if (onProgress) onProgress(0, total);
  try {
    for await (const chunk of res.body) {
      received += chunk.length;
      if (!out.write(Buffer.from(chunk))) await new Promise((r) => out.once('drain', r));
      if (onProgress) onProgress(received, total);
    }
  } finally {
    await new Promise((resolve, reject) => out.end((err) => (err ? reject(err) : resolve())));
  }
  return { received, total };
}

function run(cmd, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { windowsHide: true, stdio: 'ignore' });
    child.on('error', reject);
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} exited with ${code}`))));
  });
}

/* ينزّل الحزمة ويفكّها ثم يجدول استبدال ملفات التطبيق بعد خروجه وإعادة تشغيله */
async function installUpdate(feed, { onProgress } = {}) {
  if (process.platform !== 'win32') throw new Error('التثبيت المباشر للتحديث مدعوم على Windows فقط — استخدم رابط صفحة الإصدار.');
  if (!feed || !feed.url) throw new Error('قناة التحديثات لا تتضمن رابط تنزيل');

  const tmpRoot = path.join(os.tmpdir(), `herocode-update-${Date.now()}`);
  fs.mkdirSync(tmpRoot, { recursive: true });
  const zipPath = path.join(tmpRoot, 'update.zip');
  await downloadFile(feed.url, zipPath, onProgress);

  const extractDir = path.join(tmpRoot, 'extracted');
  fs.mkdirSync(extractDir, { recursive: true });
  const ps = `Expand-Archive -LiteralPath '${zipPath.replace(/'/g, "''")}' -DestinationPath '${extractDir.replace(/'/g, "''")}' -Force`;
  await run('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', ps]);

  let srcDir = extractDir;
  const entries = fs.readdirSync(extractDir, { withFileTypes: true });
  if (entries.length === 1 && entries[0].isDirectory()) {
    const inner = path.join(extractDir, entries[0].name);
    if (fs.existsSync(path.join(inner, 'HeroCode.exe'))) srcDir = inner;
  }
  if (!fs.existsSync(path.join(srcDir, 'HeroCode.exe'))) throw new Error('الحزمة المنزّلة لا تحتوي HeroCode.exe');

  const installDir = path.dirname(process.execPath);
  const exePath = path.join(installDir, 'HeroCode.exe');
  const scriptPath = path.join(os.tmpdir(), `herocode-apply-${Date.now()}.cmd`);
  const script = [
    '@echo off',
    'chcp 65001 >NUL',
    'timeout /t 2 /nobreak >NUL',
    ':wait',
    'tasklist /FI "IMAGENAME eq HeroCode.exe" 2>NUL | find /I "HeroCode.exe" >NUL',
    'if not errorlevel 1 (timeout /t 1 /nobreak >NUL & goto wait)',
    `robocopy "${srcDir}" "${installDir}" /E /IS /IT /R:3 /W:1 /NFL /NDL /NJH /NJS /NP >NUL`,
    `start "" "${exePath}"`,
    `rmdir /S /Q "${tmpRoot}"`,
    'del "%~f0"',
  ].join('\r\n');
  fs.writeFileSync(scriptPath, script, 'utf8');

  const child = spawn('cmd.exe', ['/c', scriptPath], { detached: true, stdio: 'ignore', windowsHide: true });
  child.unref();
  return { ok: true, installDir, version: feed.latest };
}

module.exports = { checkForUpdate, installUpdate, isNewer, feedUrl };
