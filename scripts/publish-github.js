/* نشر إصدار على GitHub Releases: ينشئ الإصدار ويرفع ملفاته.
   الاستخدام: GITHUB_TOKEN=... node scripts/publish-github.js [--repo owner/repo] [--notes-file file | --notes "نص"] <ملفات...> */
const fs = require('fs');
const path = require('path');

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  if (i < 0) return null;
  const v = process.argv[i + 1];
  return v && !v.startsWith('--') ? v : true;
}
function argsWithValue() {
  const skip = new Set();
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--repo' || argv[i] === '--notes-file' || argv[i] === '--notes') {
      skip.add(i);
      skip.add(i + 1);
    }
  }
  return argv.filter((_, i) => !skip.has(i) && !argv[i].startsWith('--'));
}

const root = path.join(__dirname, '..');
const version = require(path.join(root, 'package.json')).version;
const tag = 'v' + version;
const repo = String(arg('repo') || process.env.GITHUB_REPOSITORY || 'omarhowari/Herocode');
const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '';

let notes = '';
if (typeof arg('notes') === 'string') notes = arg('notes');
else if (typeof arg('notes-file') === 'string' && fs.existsSync(arg('notes-file'))) notes = fs.readFileSync(arg('notes-file'), 'utf8');
notes = (notes || `إصدار Hero Code ${tag}`).trim().slice(0, 4000);

if (!token) {
  console.error('GITHUB_TOKEN مطلوب للنشر');
  process.exit(1);
}
const headers = { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'hero-code-release' };

async function ensureRelease() {
  const create = await fetch(`https://api.github.com/repos/${repo}/releases`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ tag_name: tag, name: `Hero Code ${tag}`, body: notes, draft: false, prerelease: false }),
  });
  const j = await create.json().catch(() => ({}));
  if (create.status === 201) return j;
  const get = await fetch(`https://api.github.com/repos/${repo}/releases/tags/${tag}`, { headers });
  if (get.ok) return await get.json();
  throw new Error(`تعذّر إنشاء الإصدار: ${create.status} ${j.message || ''}`);
}

async function uploadAsset(rel, file) {
  const name = path.basename(file);
  const list = await fetch(`https://api.github.com/repos/${repo}/releases/${rel.id}/assets?per_page=100`, { headers });
  const assets = list.ok ? await list.json() : [];
  for (const a of assets) {
    if (a.name === name) {
      const del = await fetch(`https://api.github.com/repos/${repo}/releases/assets/${a.id}`, { method: 'DELETE', headers });
      console.log(`حذف ملف قديم ${name} (${del.status})`);
    }
  }
  const size = fs.statSync(file).size;
  const res = await fetch(`https://uploads.github.com/repos/${repo}/releases/${rel.id}/assets?name=${encodeURIComponent(name)}`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/octet-stream', 'Content-Length': String(size) },
    body: fs.createReadStream(file),
    duplex: 'half',
  });
  const j = await res.json().catch(() => ({}));
  console.log(`رفع ${name}: status=${res.status} state=${j.state || '?'} size=${j.size || '?'} ${res.ok ? '' : j.message || ''}`);
  if (!res.ok) throw new Error(`فشل رفع ${name}`);
}

(async () => {
  const rel = await ensureRelease();
  console.log('release:', rel.tag_name, rel.html_url, 'id=' + rel.id);
  for (const f of argsWithValue()) {
    if (!fs.existsSync(f)) throw new Error('ملف مفقود: ' + f);
    await uploadAsset(rel, f);
  }
  const final = await fetch(`https://api.github.com/repos/${repo}/releases/${rel.id}`, { headers });
  const fj = await final.json();
  console.log('assets:', (fj.assets || []).map((a) => `${a.name} (${a.size})`).join(', '));
})().catch((e) => {
  console.error('RELEASE ERROR:', (e && e.message) || e);
  process.exit(1);
});
