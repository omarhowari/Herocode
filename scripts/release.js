/* تجهيز إصدار قابل للنشر: حزمة ZIP + ملف قناة التحديثات update.json
   الاستخدام:
     node scripts/release.js --github owner/repo [--notes "ما الجديد"] [--skip-build]
     node scripts/release.js --base-url https://example.com/herocode [--notes-file RELEASE_NOTES.md]
*/
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const root = path.join(__dirname, '..');
const pkg = require(path.join(root, 'package.json'));
const releaseDir = path.join(root, 'release');
const appDir = path.join(releaseDir, 'HeroCode-win32-x64');

function copyDir(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  }
}

function zipHas(zipFile, names) {
  if (!fs.existsSync(zipFile)) return false;
  const ps = `
Add-Type -AssemblyName System.IO.Compression.FileSystem
try {
  $z = [IO.Compression.ZipFile]::OpenRead('${zipFile.replace(/'/g, "''")}')
  $names = @(${names.map((n) => `'${n.replace(/'/g, "''")}'`).join(',')})
  $found = $z.Entries | ForEach-Object { $_.FullName -replace '\\\\','/' }
  $z.Dispose()
  foreach ($n in $names) { if ($found -notcontains $n) { exit 1 } }
  exit 0
} catch { exit 2 }`;
  const r = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', ps], { stdio: 'ignore' });
  return r.status === 0;
}

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  if (i < 0) return null;
  const v = process.argv[i + 1];
  return v && !v.startsWith('--') ? v : true;
}

async function main() {
  const github = typeof arg('github') === 'string' ? arg('github').replace(/^https?:\/\/github\.com\//i, '').replace(/\/+$/, '') : null;
  const baseUrl = typeof arg('base-url') === 'string' ? arg('base-url').replace(/\/+$/, '') : null;
  const skipBuild = Boolean(arg('skip-build'));
  const version = pkg.version;
  const zipName = `HeroCode-v${version}-win-x64.zip`;
  const zipPath = path.join(releaseDir, zipName);

  if (!skipBuild || !fs.existsSync(path.join(appDir, 'HeroCode.exe'))) {
    console.log('1/3 بناء النسخة المحمولة…');
    const r = spawnSync(process.execPath, [path.join(__dirname, 'package.js')], { stdio: 'inherit', cwd: root });
    if (r.status !== 0) throw new Error('فشل البناء (package.js)');
  } else {
    console.log('1/3 استخدام البناء الموجود في release/HeroCode-win32-x64');
  }
  if (!fs.existsSync(path.join(appDir, 'HeroCode.exe'))) throw new Error('لم يُعثر على HeroCode.exe داخل release/HeroCode-win32-x64');

  console.log('2/3 ضغط الحزمة…');
  const required = ['HeroCode.exe', 'resources/app.asar'];
  if (!zipHas(zipPath, required)) {
    try {
      fs.rmSync(zipPath, { force: true });
    } catch {
      /* تجاهل */
    }
  }
  if (!fs.existsSync(zipPath)) {
    let srcDir = appDir;
    const compress = (dir) => {
      const ps = `
$ErrorActionPreference = 'Stop'
Compress-Archive -Path '${path.join(dir, '*').replace(/'/g, "''")}' -DestinationPath '${zipPath.replace(/'/g, "''")}' -CompressionLevel Optimal -Force`;
      return spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', ps], { stdio: 'inherit' });
    };
    let z = compress(appDir);
    if (!(z.status === 0 && zipHas(zipPath, required))) {
      console.log('   الملفات مقفولة من عملية أخرى (فهرسة/مضاد فيروسات) — الضغط من نسخة مؤقتة…');
      try {
        fs.rmSync(zipPath, { force: true });
      } catch {
        /* تجاهل */
      }
      const stage = path.join(os.tmpdir(), `herocode-stage-${Date.now()}`);
      try {
        copyDir(appDir, stage);
        srcDir = stage;
        z = compress(stage);
      } finally {
        try {
          fs.rmSync(stage, { recursive: true, force: true });
        } catch {
          /* تجاهل */
        }
      }
    }
    if (!(z.status === 0 && zipHas(zipPath, required))) {
      try {
        fs.rmSync(zipPath, { force: true });
      } catch {
        /* تجاهل */
      }
      throw new Error('فشل إنشاء ملف ZIP — أغلق التطبيق وأعد المحاولة');
    }
  }
  const size = fs.statSync(zipPath).size;

  console.log('3/3 كتابة update.json…');
  let notes = '';
  if (typeof arg('notes') === 'string') notes = arg('notes');
  else if (typeof arg('notes-file') === 'string' && fs.existsSync(arg('notes-file'))) notes = fs.readFileSync(arg('notes-file'), 'utf8');
  else if (fs.existsSync(path.join(root, 'RELEASE_NOTES.md'))) notes = fs.readFileSync(path.join(root, 'RELEASE_NOTES.md'), 'utf8');
  notes = (notes || `إصدار Hero Code v${version}`).trim().slice(0, 4000);

  let url = zipName;
  let pageUrl = '';
  let feedUrl = '';
  if (github) {
    url = `https://github.com/${github}/releases/download/v${version}/${zipName}`;
    pageUrl = `https://github.com/${github}/releases/tag/v${version}`;
    feedUrl = `https://github.com/${github}/releases/latest/download/update.json`;
  } else if (baseUrl) {
    url = `${baseUrl}/${zipName}`;
    pageUrl = `${baseUrl}/`;
    feedUrl = `${baseUrl}/update.json`;
  }

  const feed = {
    version,
    publishedAt: new Date().toISOString(),
    notes,
    url,
    pageUrl,
    size,
    sha256: require('crypto').createHash('sha256').update(fs.readFileSync(zipPath)).digest('hex'),
  };
  const feedPath = path.join(releaseDir, 'update.json');
  fs.writeFileSync(feedPath, JSON.stringify(feed, null, 2), 'utf8');

  console.log('\n=== تم تجهيز الإصدار v' + version + ' ===');
  console.log('الحزمة :', zipPath, `(${(size / 1024 / 1024).toFixed(1)} MB)`);
  console.log('القناة :', feedPath);
  console.log('رابط القناة:', feedUrl || '(غير محدد — انشر update.json على أي استضافة واضبط الرابط في الإعدادات)');
  console.log('\nخطوات النشر (GitHub Releases):');
  console.log(`  1) أنشئ وسم الإصدار: git tag v${version} && git push --tags`);
  console.log(`  2) أنشئ إصداراً جديداً على GitHub باسم v${version} وارفع الملفين: ${zipName} و update.json`);
  console.log(`  3) رابط القناة الثابت: ${feedUrl || 'https://github.com/OWNER/REPO/releases/latest/download/update.json'}`);
  console.log('  4) ضع الرابط في إعدادات التطبيق ← التحديثات (أو في الحقل updateFeed داخل package.json) ليصل التحديث لكل المستخدمين.');
}

main().catch((err) => {
  console.error('فشل تجهيز الإصدار:', err.message || err);
  process.exit(1);
});
