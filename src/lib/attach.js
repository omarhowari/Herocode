/* قراءة المرفقات (ملفات نصية/برمجية وصور) لتضمينها في رسالة المستخدم */
const fs = require('fs');
const path = require('path');
const { isDocx, extractDocxText } = require('./docx');

const MAX_FILES = 10;
const MAX_TEXT_BYTES = 60 * 1024;
const MAX_TOTAL_TEXT = 200 * 1024;
// صور الفواتير الملتقطة بالهاتف قد تتجاوز عدة ميغابايت؛ تُصغَّر وتُضغط في العملية الرئيسية قبل الإرسال للنموذج
const MAX_IMAGE_BYTES = 14 * 1024 * 1024;
const MAX_TOTAL_IMAGES = 28 * 1024 * 1024;
const MAX_STAT_BYTES = 30 * 1024 * 1024;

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

function fmtSize(bytes) {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)}M`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)}K`;
  return `${bytes}B`;
}

function describeError(file, message) {
  return { name: path.basename(file), path: file, kind: 'error', size: 0, note: message };
}

function readAttachments(files, workspace) {
  const list = Array.isArray(files) ? files : [files];
  const out = [];
  let textUsed = 0;
  let imageUsed = 0;
  for (const file of list) {
    if (out.length >= MAX_FILES) {
      out.push(describeError(file, `تم تجاهل الملف — تجاوزت عدد المرفقات (${MAX_FILES})`));
      continue;
    }
    let st;
    try {
      st = fs.statSync(file);
    } catch {
      out.push(describeError(file, 'الملف غير موجود أو لا يمكن قراءته'));
      continue;
    }
    if (!st.isFile()) {
      out.push(describeError(file, 'المجلد لا يُرفق — أرفق ملفات داخله'));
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
      if (imageUsed + buf.length > MAX_TOTAL_IMAGES) {
        out.push(describeError(file, 'تجاوزت حجم الصور المرفقة الكلي'));
        continue;
      }
      imageUsed += buf.length;
      out.push({ ...base, kind: 'image', mime, dataUrl: `data:${mime};base64,${buf.toString('base64')}` });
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
      const room = Math.max(0, MAX_TOTAL_TEXT - textUsed);
      const truncated = docText.length > MAX_TEXT_BYTES || docText.length > room;
      const text = docText.slice(0, Math.min(MAX_TEXT_BYTES, room));
      textUsed += text.length;
      out.push({ ...base, kind: 'text', text, truncated, note: truncated ? 'اقتُطع بسبب حجم المرفقات' : undefined });
      continue;
    }
    if (!looksTextic(file, buf)) {
      out.push(describeError(file, 'ملف ثنائي غير مدعوم — أرفق نصوصاً أو صوراً أو ملفات Word (.docx)'));
      continue;
    }
    const take = Math.min(buf.length, Math.max(0, MAX_TEXT_BYTES - 0), MAX_TEXT_BYTES);
    let text = buf.subarray(0, take).toString('utf8');
    const truncated = take < buf.length;
    const room = Math.max(0, MAX_TOTAL_TEXT - textUsed);
    if (text.length > room) {
      text = text.slice(0, room);
      out.push({ ...base, kind: 'text', text, truncated: true, note: 'اقتُطع بسبب حجم المرفقات الكلي' });
      textUsed += text.length;
      continue;
    }
    textUsed += text.length;
    out.push({ ...base, kind: 'text', text, truncated: truncated || text.length < buf.length });
  }
  return out;
}

module.exports = { readAttachments, fmtSize, MAX_FILES };
