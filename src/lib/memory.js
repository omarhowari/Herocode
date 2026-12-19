/* الذاكرة طويلة المدى: ملف HERO.md داخل المشروع (قابل للتحرير) + إحصاءات تعلّم النماذج في بيانات التطبيق */
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');

const MEMORY_FILE = 'HERO.md';
const SECTIONS = {
  facts: { title: 'حقائق المشروع', en: 'project facts' },
  prefs: { title: 'تفضيلات المستخدم', en: 'user preferences' },
  playbook: { title: 'حلول مجرّبة (Playbooks)', en: 'proven playbooks' },
  mistakes: { title: 'أخطاء يجب تجنبها', en: 'mistakes to avoid' },
};
const SECTION_ORDER = ['facts', 'prefs', 'playbook', 'mistakes'];
const MAX_MEMORY_CHARS = 7000;
const MAX_BULLET_CHARS = 600;

const TEMPLATE = [
  `# ذاكرة المشروع — Hero Code`,
  ``,
  `> ملف يقرؤه Hero في بداية كل طلب. أنت تملكه: عدّله أو احذف أي سطر ولا يحتاج إعادة تشغيل.`,
  ``,
  ...SECTION_ORDER.flatMap((k) => [`## ${SECTIONS[k].title}`, ``]),
].join('\n');

function clean(text) {
  return String(text == null ? '' : text)
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_BULLET_CHARS);
}

function normalizeSection(section) {
  const s = String(section || 'facts').toLowerCase();
  if (SECTIONS[s]) return s;
  if (/play|وصف|حل/.test(s)) return 'playbook';
  if (/pref|تفض|ذوق/.test(s)) return 'prefs';
  if (/mist|خطأ|غلط|avoid/.test(s)) return 'mistakes';
  return 'facts';
}

/* البحث عن عنوان القسم بمرونة (عربي/إنكليزي، مع أو بدون ##) */
function headingFor(section) {
  const meta = SECTIONS[section];
  return { exact: `## ${meta.title}`, alt: `## ${meta.en}` };
}

function parseBullets(lines, from, to) {
  const out = [];
  for (let i = from; i < to; i++) {
    const m = /^\s*[-*+]\s+(.*)$/.exec(lines[i] || '');
    if (m && m[1].trim()) out.push(m[1].trim());
  }
  return out;
}

function parseMemory(text) {
  const src = String(text || '');
  const lines = src.split(/\r?\n/);
  const bounds = [];
  lines.forEach((l, i) => {
    if (/^##\s+/.test(l)) bounds.push({ i, title: l.replace(/^##\s+/, '').trim() });
  });
  const sections = {};
  for (const key of SECTION_ORDER) {
    const { exact, alt } = headingFor(key);
    const wanted = [exact.replace(/^##\s*/, ''), alt.replace(/^##\s*/, '')].map((x) => x.toLowerCase());
    const at = bounds.findIndex((b) => wanted.some((w) => b.title.toLowerCase().includes(w.slice(0, 12))));
    if (at < 0) {
      sections[key] = [];
      continue;
    }
    const start = bounds[at].i + 1;
    const end = at + 1 < bounds.length ? bounds[at + 1].i : lines.length;
    sections[key] = parseBullets(lines, start, end);
  }
  return { sections, chars: src.length };
}

function memoryPath(workspace) {
  return path.join(workspace || process.cwd(), MEMORY_FILE);
}

async function readMemory(workspace) {
  const p = memoryPath(workspace);
  let text = '';
  let exists = false;
  try {
    text = await fsp.readFile(p, 'utf8');
    exists = true;
  } catch {
    /* لا يوجد ملف ذاكرة بعد */
  }
  const parsed = parseMemory(text);
  return { path: p, exists, text, sections: parsed.sections, counts: Object.fromEntries(Object.entries(parsed.sections).map(([k, v]) => [k, v.length])) };
}

function blockFor(text, budget) {
  const parsed = parseMemory(text);
  const parts = [];
  let used = 0;
  for (const key of SECTION_ORDER) {
    const items = parsed.sections[key] || [];
    if (!items.length) continue;
    const chunk = [`## ${SECTIONS[key].title}`, ...items.map((b) => `- ${b}`)].join('\n');
    if (used + chunk.length > budget) {
      const room = budget - used;
      if (room > 120) parts.push(chunk.slice(0, room) + ' …');
      break;
    }
    parts.push(chunk);
    used += chunk.length + 2;
  }
  return parts.join('\n\n').slice(0, MAX_MEMORY_CHARS);
}

/* نص يُحقن في نظام الوكيل؛ فارغ إن لم تكن هناك ذاكرة */
function buildMemoryPrompt(workspace, { maxChars = 3500 } = {}) {
  return readMemorySync(workspace, maxChars);
}

function readMemorySync(workspace, maxChars = 3500) {
  try {
    const text = fs.readFileSync(memoryPath(workspace), 'utf8');
    const block = blockFor(text, maxChars);
    return block;
  } catch {
    return '';
  }
}

/* نص البند بدون لاحقة الملاحظة _(...)_ — للمقارنة ومنع التكرار */
function coreText(bullet) {
  return String(bullet || '')
    .replace(/\s+_\([^)]*\)_\s*$/, '')
    .trim()
    .toLowerCase();
}

async function appendMemory(workspace, { section, text, note } = {}) {
  const key = normalizeSection(section);
  const bullet = clean(text);
  if (!bullet) throw new Error('لا توجد معلومة للحفظ');
  const p = memoryPath(workspace);
  let src = '';
  try {
    src = await fsp.readFile(p, 'utf8');
  } catch {
    src = TEMPLATE;
  }
  const lines = src.split(/\r?\n/);
  const parsed = parseMemory(src);
  const dup = (parsed.sections[key] || []).find((b) => coreText(b) === coreText(bullet));
  if (dup) return { path: p, added: false, reason: 'duplicate', section: key, text: dup };

  const { exact, alt } = headingFor(key);
  let idx = lines.findIndex((l) => l.trim() === exact || l.trim() === alt);
  if (idx < 0) {
    // قسم مفقود (الملف حُرّر يدوياً) → نضيفه في النهاية
    if (lines[lines.length - 1] !== '') lines.push('');
    lines.push(exact, '', `- ${bullet}`);
  } else {
    let end = idx + 1;
    while (end < lines.length && !/^##\s+/.test(lines[end])) end++;
    // ندرج بعد آخر نقطة في القسم (نتخطى الأسطر الفارغة)
    let insert = idx + 1;
    for (let i = idx + 1; i < end; i++) if (/\S/.test(lines[i])) insert = i + 1;
    lines.splice(insert, 0, `- ${bullet}${note ? ` _(${clean(note)})_` : ''}`);
  }
  await fsp.writeFile(p, lines.join('\n'), 'utf8');
  return { path: p, added: true, section: key, text: bullet };
}

/* ------------------------- إحصاءات التعلّم (أي نموذج أنجح لأي مهمة) ------------------------- */

const BIAS_LIMIT = 6;
const MIN_SAMPLES = 2;

let statsCache = null;
let statsFile = null;

function statsPath() {
  if (statsFile) return statsFile;
  let dir;
  try {
    dir = require('./store').dataDir();
  } catch {
    dir = path.join(process.env.LOCALAPPDATA || process.cwd(), 'HeroCode');
  }
  statsFile = path.join(dir, 'learning.json');
  return statsFile;
}

function loadStats() {
  if (statsCache) return statsCache;
  try {
    statsCache = JSON.parse(fs.readFileSync(statsPath(), 'utf8')) || {};
  } catch {
    statsCache = {};
  }
  if (!statsCache.models || typeof statsCache.models !== 'object') statsCache.models = {};
  return statsCache;
}

function saveStats(s) {
  statsCache = s;
  try {
    fs.mkdirSync(path.dirname(statsPath()), { recursive: true });
    fs.writeFileSync(statsPath(), JSON.stringify(s, null, 2), 'utf8');
  } catch {
    /* التخزين اختياري */
  }
}

function entryFor(s, modelKey, task) {
  const k = String(modelKey || 'unknown');
  const t = String(task || 'general');
  s.models[k] = s.models[k] || {};
  s.models[k][t] = s.models[k][t] || { runs: 0, good: 0, bad: 0, up: 0, down: 0, rejects: 0, errors: 0, lastUsed: 0 };
  return s.models[k][t];
}

function recordOutcome({ modelKey, task, ok, rejects = 0, errors = 0, toolCalls = 0 } = {}) {
  if (!modelKey) return null;
  const s = loadStats();
  const e = entryFor(s, modelKey, task);
  e.runs += 1;
  if (ok) e.good += 1;
  else e.bad += 1;
  e.rejects += Number(rejects) || 0;
  e.errors += Number(errors) || 0;
  e.toolCalls = (e.toolCalls || 0) + (Number(toolCalls) || 0);
  e.lastUsed = Date.now();
  s.updatedAt = new Date().toISOString();
  saveStats(s);
  return e;
}

function recordThumb({ modelKey, task, rating } = {}) {
  if (!modelKey) return null;
  const s = loadStats();
  const e = entryFor(s, modelKey, task);
  if (Number(rating) > 0) e.up += 1;
  else if (Number(rating) < 0) e.down += 1;
  e.lastUsed = Date.now();
  s.updatedAt = new Date().toISOString();
  saveStats(s);
  return e;
}

/* انحراف محدود [-6, +6]: لا يكسر الترتيب من أول تجربة، لكنه يثبّته مع الأيام */
function bias(modelKey, task) {
  const s = loadStats();
  const k = String(modelKey || 'unknown');
  const t = String(task || 'general');
  const e = entryFor(s, k, t);
  const samples = e.runs + e.up + e.down;
  if (samples < MIN_SAMPLES) return 0;
  const success = (e.good + e.up * 1.5 - e.bad - e.down * 1.5 - e.errors * 0.5 - e.rejects * 0.3) / (samples + 2);
  const clamped = Math.max(-1, Math.min(1, success));
  const confidence = Math.min(1, samples / 12);
  return Number((clamped * BIAS_LIMIT * confidence).toFixed(2));
}

function statsSummary() {
  const s = loadStats();
  const rows = [];
  for (const [modelKey, tasks] of Object.entries(s.models || {})) {
    for (const [task, e] of Object.entries(tasks)) {
      rows.push({
        modelKey,
        task,
        runs: e.runs || 0,
        good: e.good || 0,
        bad: e.bad || 0,
        up: e.up || 0,
        down: e.down || 0,
        rejects: e.rejects || 0,
        errors: e.errors || 0,
        bias: bias(modelKey, task),
        lastUsed: e.lastUsed || 0,
      });
    }
  }
  rows.sort((a, b) => b.lastUsed - a.lastUsed || b.runs - a.runs);
  return rows;
}

function resetStats() {
  const s = loadStats();
  s.models = {};
  s.updatedAt = new Date().toISOString();
  saveStats(s);
  return { ok: true };
}

/* ------------------------- البحث في الجلسات القديمة ------------------------- */

function sessionsDir() {
  try {
    return path.join(require('./store').dataDir(), 'sessions');
  } catch {
    return null;
  }
}

function snippet(text, at, query) {
  const start = Math.max(0, at - 160);
  const end = Math.min(text.length, at + String(query).length + 240);
  return (start > 0 ? '…' : '') + text.slice(start, end).replace(/\s+/g, ' ').trim() + (end < text.length ? '…' : '');
}

async function searchSessions(query, { limit = 6, maxFiles = 120 } = {}) {
  const q = clean(query).toLowerCase();
  if (q.length < 2) return [];
  const dir = sessionsDir();
  if (!dir) return [];
  let files = [];
  try {
    files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
  } catch {
    return [];
  }
  files = files.slice(0, maxFiles);
  const hits = [];
  for (const f of files) {
    let s;
    try {
      s = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    } catch {
      continue;
    }
    const title = String(s.title || '').replace(/\s+/g, ' ').trim();
    const msgs = Array.isArray(s.messages) ? s.messages : [];
    let found = 0;
    for (const m of msgs) {
      if (found >= 2) break;
      const body = typeof m.content === 'string' ? m.content : JSON.stringify(m.content || '');
      if (!body) continue;
      const at = body.toLowerCase().indexOf(q);
      if (at < 0) continue;
      found++;
      hits.push({
        sessionId: s.id || f.replace(/\.json$/, ''),
        title,
        role: m.role,
        model: m.model || null,
        updatedAt: s.updatedAt || null,
        snippet: snippet(body, at, q),
      });
      if (hits.length >= limit * 3) break;
    }
    if (hits.length >= limit * 3) break;
  }
  hits.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  return hits.slice(0, limit);
}

function formatHits(hits) {
  if (!hits.length) return 'لا توجد نتائج في الجلسات المحفوظة.';
  return hits
    .map((h, i) => `${i + 1}) [${h.title || h.sessionId}] ${h.role}${h.model ? ` (${h.model})` : ''}\n   ${h.snippet}`)
    .join('\n')
    .slice(0, 8000);
}

module.exports = {
  MEMORY_FILE,
  SECTIONS,
  memoryPath,
  readMemory,
  readMemorySync,
  buildMemoryPrompt,
  appendMemory,
  parseMemory,
  recordOutcome,
  recordThumb,
  bias,
  statsSummary,
  resetStats,
  searchSessions,
  formatHits,
};
