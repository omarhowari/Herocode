const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const pkgPath = path.join(root, 'package.json');
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
const repo = process.env.GITHUB_REPOSITORY || 'omarhowari/Herocode';
const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '';

function bumpPatch(v) {
  const p = String(v || '0.0.0')
    .split('.')
    .map((x) => parseInt(x, 10) || 0);
  while (p.length < 3) p.push(0);
  p[2] += 1;
  return p.join('.');
}

async function releaseExists(ver) {
  if (!token) return false;
  const res = await fetch(`https://api.github.com/repos/${repo}/releases/tags/v${ver}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'hero-code-ci' },
  });
  return res.status === 200;
}

function setVersion(ver) {
  pkg.version = ver;
  fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8');
  const lockPath = path.join(root, 'package-lock.json');
  if (fs.existsSync(lockPath)) {
    try {
      const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
      lock.version = ver;
      if (lock.packages && lock.packages['']) lock.packages[''].version = ver;
      fs.writeFileSync(lockPath, JSON.stringify(lock, null, 2) + '\n', 'utf8');
    } catch {
      /* تجاهل */
    }
  }
  const manifestPath = path.join(root, 'android', 'AndroidManifest.xml');
  if (fs.existsSync(manifestPath)) {
    let xml = fs.readFileSync(manifestPath, 'utf8');
    const m = xml.match(/versionCode="(\d+)"/);
    if (m) xml = xml.replace(/versionCode="\d+"/, `versionCode="${parseInt(m[1], 10) + 1}"`);
    xml = xml.replace(/versionName="[^"]*"/, `versionName="${ver}"`);
    fs.writeFileSync(manifestPath, xml, 'utf8');
  }
}

(async () => {
  const current = String(pkg.version || '0.0.0');
  let ver = current;
  if (await releaseExists(current)) {
    ver = bumpPatch(current);
    setVersion(ver);
    console.log(`الإصدار v${current} منشور مسبقاً — رفع الرقم إلى v${ver}`);
  } else {
    console.log(`إصدار جديد: v${ver}`);
  }
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `version=${ver}\n`);
  console.log('VERSION=' + ver);
})().catch((err) => {
  console.error('CI VERSION ERROR:', (err && err.message) || err);
  process.exit(1);
});
