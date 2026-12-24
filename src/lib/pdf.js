/* استخراج نص ملفات PDF عبر pdfjs-dist مع إعادة بناء صفوف الجداول وأعمدتها */
const path = require('path');

let pdfjsLib = null;

function pdfAssetUrl(sub) {
  try {
    const pkg = require.resolve('pdfjs-dist/package.json');
    return path.join(path.dirname(pkg), sub) + path.sep;
  } catch {
    return null;
  }
}

function getPdfjs() {
  if (pdfjsLib) return pdfjsLib;
  const saved = { log: console.log, warn: console.warn, info: console.info, debug: console.debug };
  console.log = () => {};
  console.warn = () => {};
  console.info = () => {};
  console.debug = () => {};
  try {
    pdfjsLib = require('pdfjs-dist/legacy/build/pdf.js');
    try {
      pdfjsLib.GlobalWorkerOptions.workerSrc = require.resolve('pdfjs-dist/legacy/build/pdf.worker.js');
    } catch {
      /* سيبحث pdf.js عن العامل بجانبه */
    }
  } finally {
    console.log = saved.log;
    console.warn = saved.warn;
    console.info = saved.info;
    console.debug = saved.debug;
  }
  return pdfjsLib;
}

function isPdf(file) {
  return /\.pdf$/i.test(String(file || ''));
}

function isPdfBuffer(buf) {
  if (!buf || buf.length < 5) return false;
  const head = buf.subarray(0, Math.min(buf.length, 1024));
  return head.includes(Buffer.from('%PDF-'));
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function median(nums) {
  if (!nums.length) return 10;
  const s = nums.slice().sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

function layoutPage(items) {
  const list =[];
  for (const it of items) {
    const s = typeof it.str === 'string' ? it.str : '';
    if (!s.trim()) continue;
    const t = it.transform || [1, 0, 0, 1, 0, 0];
    const h = Number(it.height) || Math.abs(Number(t[3])) || 10;
    list.push({
      s,
      x: Number(t[4]) || 0,
      y: Number(t[5]) || 0,
      w: Number(it.width) || 0,
      h,
    });
  }
  if (!list.length) return [];
  const tol = clamp(median(list.map((i) => i.h)) * 0.85, 2.2, 6.5);
  list.sort((a, b) => b.y - a.y || b.x + b.w - (a.x + a.w));
  const rows = [];
  for (const it of list) {
    let row = rows.find((r) => Math.abs(r.y - it.y) <= tol);
    if (!row) {
      row = { y: it.y, items: [] };
      rows.push(row);
    }
    row.items.push(it);
  }
  rows.sort((a, b) => b.y - a.y);
  const lines = [];
  for (const r of rows) {
    r.items.sort((a, b) => b.x + b.w - (a.x + a.w));
    let s = '';
    let prevLeft = null;
    for (const it of r.items) {
      if (prevLeft !== null) {
        const gap = prevLeft - (it.x + it.w);
        if (gap > 1.8) s += ' | ';
        else if (gap > 0.25) s += ' ';
      }
      s += it.s;
      prevLeft = it.x;
    }
    const line = s.replace(/\s+/g, ' ').trim();
    if (line) lines.push(line);
  }
  return lines;
}

async function extractPdfBuffer(buf, options = {}) {
  if (!buf || !buf.length) throw new Error('ملف PDF فارغ');
  const maxPages = Math.max(1, Number(options.maxPages) || 100);
  const maxChars = Math.max(1000, Number(options.maxChars) || 200000);
  const pdfjs = getPdfjs();
  const cmaps = pdfAssetUrl('cmaps');
  const fonts = pdfAssetUrl('standard_fonts');
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(buf),
    useWorkerFetch: false,
    isEvalSupported: false,
    disableFontFace: true,
    verbosity: 0,
    ...(cmaps ? { cMapUrl: cmaps, cMapPacked: true } : {}),
    ...(fonts ? { standardFontDataUrl: fonts } : {}),
  });
  let doc;
  try {
    doc = await loadingTask.promise;
  } catch (err) {
    const name = err && err.name;
    const msg = String((err && err.message) || err || '');
    try {
      await loadingTask.destroy();
    } catch {
      /* تجاهل */
    }
    if (name === 'PasswordException' || /password/i.test(msg)) {
      throw new Error('ملف PDF محمي بكلمة مرور — أزل الحماية ثم أعد المحاولة');
    }
    if (name === 'InvalidPDFException' || /invalid pdf|missing pdf|pdf structure/i.test(msg)) {
      throw new Error('ملف PDF تالف أو ليس ملف PDF صالحاً');
    }
    throw new Error('تعذّر قراءة ملف PDF: ' + (msg || 'خطأ غير معروف'));
  }

  const totalPages = doc.numPages;
  const pageLimit = Math.min(totalPages, maxPages);
  const multi = totalPages > 1;
  const blocks = [];
  let chars = 0;
  let truncated = totalPages > pageLimit;
  let emptyPages = 0;
  try {
    for (let pn = 1; pn <= pageLimit; pn++) {
      if (chars >= maxChars) {
        truncated = true;
        break;
      }
      const page = await doc.getPage(pn);
      let tc;
      try {
        tc = await page.getTextContent({ normalizeWhitespace: false, disableCombineTextItems: false });
      } finally {
        try {
          page.cleanup();
        } catch {
          /* تجاهل */
        }
      }
      const lines = layoutPage((tc && tc.items) || []);
      if (!lines.length) {
        emptyPages++;
        if (multi) blocks.push(`=== صفحة ${pn} ===\n[لا يوجد نص قابل للاستخراج في هذه الصفحة — قد تكون صورة ممسوحة]`);
        continue;
      }
      let body = lines.join('\n');
      const remaining = maxChars - chars;
      if (body.length > remaining) {
        body = body.slice(0, remaining);
        truncated = true;
      }
      const block = multi ? `=== صفحة ${pn} ===\n${body}` : body;
      blocks.push(block);
      chars += body.length;
      if (chars >= maxChars) {
        if (pn < pageLimit) truncated = true;
        break;
      }
    }
  } finally {
    try {
      await doc.destroy();
    } catch {
      /* تجاهل */
    }
  }
  let text = blocks.join('\n\n').trim();
  if (truncated) text += `\n… (النص مقتطع — الملف يحتوي ${totalPages} صفحة)`;
  return {
    text,
    pages: totalPages,
    extractedPages: pageLimit,
    chars: text.length,
    empty: chars === 0,
    emptyPages,
    truncated,
  };
}

module.exports = { isPdf, isPdfBuffer, extractPdfBuffer };
