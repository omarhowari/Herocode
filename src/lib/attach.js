/* قراءة المرفقات (ملفات نصية/برمجية وصور وWord وPDF ومجلدات) لتضمينها في رسالة المستخدم */
const fs = require('fs');
const path = require('path');
const { isDocx, extractDocxText } = require('./docx');
const { isPdf, isPdfBuffer, extractPdfBuffer } = require('./pdf');

const MAX_FILES = 10;
const MAX_TEXT_BYTES = 60 * 1024;
const MAX_TOTAL_TEXT = 200 * 1024;
// صور الفواتير الملتقطة بالهاتف قد تتجاوز عدة ميغابايت؛ تُصغَّر وتُضغط في العملية الرئيسية قبل الإرسال للنموذج
const MAX_IMAGE_BYTES = 14 * 1024 * 1024;
const MAX_TOTAL_IMAGES = 28 * 1024 * 1024;
const MAX_STAT_BYTES = 60 * 1024 * 1024;
const MAX_FOLDER_DEPTH = 2;
const SKIP_DIRS = new Set(['node_modules', '__macosx', '$recycle.bin', 'system volume information']);

const IMAGE_EXT = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
};

const TEXT_EXT = new Set([
  '.txt', '.md', '.markdown', '.rst', '.adoc', '.tex', '.log', '.csv', '.tsv',
  '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.json', '.jsonc', '.json5',
  '.yaml', '.yml', '.toml', '.ini', '.cfg', '.conf', '.properties', '.env', '.editorconfig',
  '.html', '.htm', '.xml', '.svg', '.css', '.scss', '.less', '.vue', '.svelte',
  '.py', '.rb', '.go', '.rs', '.java', '.kt', '.kts', '.swift', '.c', '.h', '.cpp', '.hpp', '.cc', '.cs',
  '.php', '.pl', '.lua', '.r', '.m', '.dart', '.scala', '.clj', '.ex', '.exs', '.erl', '.hs', '.ml', '.nim', '.zig',
  '.sh', '.bash', '.zsh', '.fish', '.ps1', '.bat', '.cmd', '.mk', '.cmake', '.gradle', '.tf', '.hcl',
  '.sql', '.graphql', '.gql', '.prisma', '.proto', '.ipynb', '.astro', '.ejs', '.pug', '.handlebars', '.hbs',
  '.gitignore', '.gitattributes', '.dockerfile', '.dockerignore', '.npmrc', '.nvmrc',
]);

function looksTextic(name, buf) {
  const ext = path.extname(name).toLowerCase();
  if (ext && TEXT_EXT.has(ext)) return true;
  if (ext && IMAGE_EXT[ext]) return false;
  const head = buf.subarray(0, 800);
  for (const b of head) if (b === 0) return false;
  return true;
}

function isSupportedAttachment(file) {
  const ext = path.extname(file).toLowerCase();
  if (isPdf(file) || isDocx(file)) return true;
  return Boolean(IMAGE_EXT[ext]) || TEXT_EXT.has(ext);
}

function fmtSize(bytes) {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)}M`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)}K`;
  return `${bytes}B`;
}

function describeError(file, message) {
  return { name: path.basename(String(file || '')), path: String(file || ''), kind: 'error', size: 0, note: message };
}

function walkFolder(dir, depth, collected, counter, limit) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  entries.sort((a, b) => a.name.localeCompare(b.name, 'ar', { numeric: true, sensitivity: 'base' }));
  for (const e of entries) {
    if (e.name.startsWith('.') || e.name.startsWith('~$') || e.name === 'Thumbs.db' || e.name === 'desktop.ini') continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (depth >= MAX_FOLDER_DEPTH || SKIP_DIRS.has(e.name.toLowerCase())) continue;
      walkFolder(full, depth + 1, collected, counter, limit);
    } else if (e.isFile() && isSupportedAttachment(full)) {
      counter.total++;
      if (collected.length < limit) collected.push(full);
    }
  }
}

function expandInputs(files) {
  const rawList = Array.isArray(files) ? files : [files];
  const queue = [];
  const trailing = [];
  const seen = new Set();
  let total = 0;
  let extraOmitted = 0;
  let omittedSource = null;

  const addCandidate = (file, source) => {
    const key = path.resolve(file).toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    total++;
    if (queue.length < MAX_FILES) queue.push({ file, source });
    if (total === MAX_FILES) omittedSource = omittedSource || source || file;
  };

  for (const raw of rawList) {
    const inp = String(raw || '');
    if (!inp) continue;
    let st;
    try {
      st = fs.statSync(inp);
    } catch {
      trailing.push(describeError(inp, 'الملف أو المجلد غير موجود أو لا يمكن قراءته'));
      continue;
    }
    if (st.isDirectory()) {
      const collected = [];
      const counter = { total: 0 };
      walkFolder(inp, 0, collected, counter, MAX_FILES * 4 + 1);
      if (!counter.total) {
        trailing.push(describeError(inp, 'المجلد لا يحتوي ملفات مدعومة (PDF أو Word أو صور أو نصوص)'));
        continue;
      }
      if (counter.total > collected.length) extraOmitted += counter.total - collected.length;
      for (const f of collected) addCandidate(f, inp);
    } else if (st.isFile()) {
      addCandidate(inp, inp);
    }
  }

  let list = queue.map((x) => x.file);
  if (total > MAX_FILES) {
    const omitted = total + extraOmitted - (MAX_FILES - 1);
    list = list.slice(0, MAX_FILES - 1);
    trailing.push({
      name: `+${omitted} ملف`,
      path: omittedSource || 'مرفقات',
      kind: 'error',
      size: 0,
      note: `تم تجاهل ${omitted} ملفاً لتجاوز الحد (${MAX_FILES} مرفقات) — أرفقها على دفعات`,
    });
  }
  return { list, trailing };
}

async function readAttachments(files, workspace) {
  const { list, trailing } = expandInputs(files);
  const out = [];
  const budget = { textUsed: 0, imageUsed: 0 };
  for (const file of list) {
    let st;
    try {
      st = fs.statSync(file);
    } catch {
      out.push(describeError(file, 'الملف غير موجود أو لا يمكن قراءته'));
      continue;
    }
    if (!st.isFile()) {
      out.push(describeError(file, 'المسار ليس ملفاً'));
      continue;
    }
    if (st.size > MAX_STAT_BYTES) {
      out.push(describeError(file, `الملف كبير جداً (${fmtSize(st.size)}) — الحد ${fmtSize(MAX_STAT_BYTES)}`));
      continue;
    }
    const ext = path.extname(file).toLowerCase();
    const base = {
      name: path.basename(file),
      path: file,
      size: st.size,
      sizeLabel: fmtSize(st.size),
      inWorkspace: Boolean(workspace && path.resolve(file).startsWith(path.resolve(workspace) + path.sep)),
    };
    let buf;
    try {
      buf = fs.readFileSync(file);
    } catch (err) {
      out.push(describeError(file, 'تعذّرت قراءة الملف: ' + (err && err.message ? err.message : 'خطأ')));
      continue;
    }
    const mime = IMAGE_EXT[ext];
    if (mime) {
      if (buf.length > MAX_IMAGE_BYTES) {
        out.push(describeError(file, `الصورة كبيرة (${fmtSize(buf.length)}) — الحد ${fmtSize(MAX_IMAGE_BYTES)}`));
        continue;
      }
      if (budget.imageUsed + buf.length > MAX_TOTAL_IMAGES) {
        out.push(describeError(file, 'تجاوزت حجم الصور المرفقة الكلي'));
        continue;
      }
      budget.imageUsed += buf.length;
      out.push({ ...base, kind: 'image', mime, dataUrl: `data:${mime};base64,${buf.toString('base64')}` });
      continue;
    }
    if (isPdf(file) || isPdfBuffer(buf)) {
      let res;
      try {
        res = await extractPdfBuffer(buf, { maxChars: MAX_TEXT_BYTES + 20000 });
      } catch (err) {
        out.push(describeError(file, (err && err.message) || 'تعذّرت قراءة ملف PDF'));
        continue;
      }
      if (res.empty) {
        out.push(describeError(file, 'ملف PDF بلا نص قابل للاستخراج (يبدو صوراً ممسوحة) — التقط صوراً للصفحات وأرفقها لقراءتها'));
        continue;
      }
      const room = Math.max(0, MAX_TOTAL_TEXT - budget.textUsed);
      const limit = Math.min(MAX_TEXT_BYTES, room);
      const truncated = res.truncated || res.text.length > limit;
      const text = res.text.slice(0, limit);
      budget.textUsed += text.length;
      out.push({
        ...base,
        kind: 'text',
        text,
        pdf: true,
        pages: res.pages,
        truncated,
        note: truncated ? 'اقتُطع بسبب حجم المرفقات' : undefined,
      });
      continue;
    }
    if (isDocx(file)) {
      let docText;
      try {
        docText = extractDocxText(buf);
      } catch (err) {
        out.push(describeError(file, 'تعذّرت قراءة ملف Word: ' + (err && err.message ? err.message : 'خطأ')));
        continue;
      }
      const room = Math.max(0, MAX_TOTAL_TEXT - budget.textUsed);
      const truncated = docText.length > MAX_TEXT_BYTES || docText.length > room;
      const text = docText.slice(0, Math.min(MAX_TEXT_BYTES, room));
      budget.textUsed += text.length;
      out.push({ ...base, kind: 'text', text, truncated, note: truncated ? 'اقتُطع بسبب حجم المرفقات' : undefined });
      continue;
    }
    if (!looksTextic(file, buf)) {
      out.push(describeError(file, 'ملف ثنائي غير مدعوم — أرفق نصوصاً أو صوراً أو PDF أو ملفات Word (.docx)'));
      continue;
    }
    const take = Math.min(buf.length, MAX_TEXT_BYTES);
    let text = buf.subarray(0, take).toString('utf8');
    const truncated = take < buf.length;
    const room = Math.max(0, MAX_TOTAL_TEXT - budget.textUsed);
    if (text.length > room) {
      text = text.slice(0, room);
      out.push({ ...base, kind: 'text', text, truncated: true, note: 'اقتُطع بسبب حجم المرفقات الكلي' });
      budget.textUsed += text.length;
      continue;
    }
    budget.textUsed += text.length;
    out.push({ ...base, kind: 'text', text, truncated: truncated || text.length < buf.length });
  }
  for (const t of trailing) {
    if (out.length >= MAX_FILES) break;
    out.push(t);
  }
  return out;
}


function buildUserMessage(text, atts) {
  const blocks = [];
  const images = [];
  const files = [];
  for (const a of Array.isArray(atts) ? atts : []) {
    if (!a) continue;
    files.push({ name: a.name, path: a.path, kind: a.kind, sizeLabel: a.sizeLabel });
    if (a.kind === 'image' && a.dataUrl) {
      images.push({ name: a.name, path: a.path, kind: 'image', mime: a.mime, sizeLabel: a.sizeLabel, dataUrl: a.dataUrl });
      blocks.push(`[صورة مرفقة: ${a.name}${a.path ? ` — المسار: ${a.path}` : ''}]`);
    } else if (a.kind === 'text') {
      const mark = a.pdf ? 'ملف PDF مرفق (نص مستخرج آلياً — كل سطر صف والخلايا مفصولة بـ |)' : 'ملف مرفق';
      blocks.push(`--- ${mark}: ${a.path}${a.truncated ? ' (مقتطع)' : ''} ---\n${a.text}\n--- نهاية الملف ---`);
    } else {
      blocks.push(`[تعذّر إرفاق ${a.name}: ${a.note || 'خطأ غير معروف'}]`);
    }
  }
  const content = [text, ...blocks].filter((s) => String(s || '').trim()).join('\n\n');
  return { content, images, files };
}

module.exports = { readAttachments, buildUserMessage, fmtSize, MAX_FILES };
