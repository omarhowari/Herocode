/* استخراج نص ملفات Word (.docx/.docm) بدون اعتماديات خارجية: فك ZIP ثم قراءة OOXML */
const fs = require('fs');
const zlib = require('zlib');

const MAX_XML_BYTES = 24 * 1024 * 1024;
const DOC_EXTS = new Set(['.docx', '.docm']);

function isDocx(file) {
  return DOC_EXTS.has(require('path').extname(String(file || '')).toLowerCase());
}

function readZipEntries(buf) {
  let eocd = -1;
  const min = Math.max(0, buf.length - 22 - 65535);
  for (let i = buf.length - 22; i >= min; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('الملف ليس أرشيف ZIP صالحاً (قد يكون ملف Word تالفاً)');
  const count = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  const map = new Map();
  for (let n = 0; n < count; n++) {
    if (off + 46 > buf.length || buf.readUInt32LE(off) !== 0x02014b50) break;
    const method = buf.readUInt16LE(off + 10);
    const compSize = buf.readUInt32LE(off + 20);
    const nameLen = buf.readUInt16LE(off + 28);
    const extraLen = buf.readUInt16LE(off + 30);
    const commentLen = buf.readUInt16LE(off + 32);
    const localOff = buf.readUInt32LE(off + 42);
    const name = buf.toString('utf8', off + 46, off + 46 + nameLen);
    if (localOff + 30 <= buf.length) {
      const lNameLen = buf.readUInt16LE(localOff + 26);
      const lExtraLen = buf.readUInt16LE(localOff + 28);
      const start = localOff + 30 + lNameLen + lExtraLen;
      const comp = buf.subarray(start, start + compSize);
      try {
        const data =
          method === 0
            ? Buffer.from(comp)
            : method === 8
              ? zlib.inflateRawSync(comp, { maxOutputLength: MAX_XML_BYTES })
              : null;
        if (data) map.set(name, data);
      } catch {
        /* تجاهل جزءاً تالفاً أو كبيراً */
      }
    }
    off += 46 + nameLen + extraLen + commentLen;
  }
  return map;
}

function xmlUnesc(s) {
  return String(s || '').replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (m, e) => {
    if (e === 'amp') return '&';
    if (e === 'lt') return '<';
    if (e === 'gt') return '>';
    if (e === 'quot') return '"';
    if (e === 'apos') return "'";
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return m;
  });
}

function cleanLine(text) {
  return String(text || '')
    .replace(/\u00a0/g, ' ')
    .replace(/[\u200b-\u200d\ufeff]/g, '')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

function docxXmlToText(xml) {
  const tokenRe = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<[^>]+>|[^<]+/g;
  const lines = [];
  const stack = [];
  let skipDepth = 0;

  const findOpen = (type) => {
    for (let i = stack.length - 1; i >= 0; i--) if (stack[i].type === type) return stack[i];
    return null;
  };
  const pushLine = (text) => {
    const ln = cleanLine(text);
    if (!ln) return;
    const cell = findOpen('tc');
    if (cell) cell.cell.paras.push(ln);
    else lines.push(ln);
  };
  const currentPara = () => {
    for (let i = stack.length - 1; i >= 0; i--) {
      if (stack[i].type === 'p') return stack[i];
      if (stack[i].type === 'tc' || stack[i].type === 'tr' || stack[i].type === 'tbl') return null;
    }
    return null;
  };

  let m;
  while ((m = tokenRe.exec(xml))) {
    const tok = m[0];
    if (tok.startsWith('<!--')) continue;
    if (tok.startsWith('<![CDATA[')) {
      if (!skipDepth) {
        const p = currentPara();
        if (p) p.parts.push(tok.slice(9, -3));
      }
      continue;
    }
    if (tok[0] !== '<') {
      if (skipDepth) continue;
      const p = currentPara();
      if (p) p.parts.push(xmlUnesc(tok));
      continue;
    }
    const close = tok[1] === '/';
    const self = /\/\s*>$/.test(tok);
    const nameMatch = /^<\/?\s*([^\s/>]+)/.exec(tok);
    if (!nameMatch) continue;
    const tag = nameMatch[1];
    const local = tag.includes(':') ? tag.slice(tag.indexOf(':') + 1) : tag;
    if (local === 'del' || local === 'moveFrom' || local === 'instrText' || local === 'delInstrText') {
      if (!close && !self) skipDepth++;
      if (close && skipDepth > 0) skipDepth--;
      continue;
    }
    if (skipDepth) continue;

    if (!close && !self) {
      if (local === 'tbl') stack.push({ type: 'tbl', rows: [] });
      else if (local === 'tr') {
        const tbl = findOpen('tbl');
        if (tbl) {
          const row = { cells: [] };
          tbl.rows.push(row);
          stack.push({ type: 'tr', row });
        }
      } else if (local === 'tc') {
        const tr = findOpen('tr');
        if (tr) {
          const cell = { paras: [] };
          tr.row.cells.push(cell);
          stack.push({ type: 'tc', cell });
        }
      } else if (local === 'p') {
        stack.push({ type: 'p', parts: [] });
      }
      continue;
    }

    if (!close) {
      if (tag === 'w:tab' || local === 'tab') {
        const p = currentPara();
        if (p) p.parts.push('\t');
      } else if (tag === 'w:br' || tag === 'w:cr' || local === 'br' || local === 'cr') {
        const p = currentPara();
        if (p) p.parts.push('\n');
      } else if (tag === 'w:noBreakHyphen') {
        const p = currentPara();
        if (p) p.parts.push('-');
      }
      continue;
    }

    if (local === 'p') {
      let idx = -1;
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i].type === 'p') {
          idx = i;
          break;
        }
      }
      if (idx >= 0) {
        const p = stack[idx];
        stack.length = idx;
        const text = p.parts.join('');
        for (const part of text.split('\n')) pushLine(part);
      }
    } else if (local === 'tc') {
      let idx = -1;
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i].type === 'tc') {
          idx = i;
          break;
        }
      }
      if (idx >= 0) stack.length = idx;
    } else if (local === 'tr') {
      let idx = -1;
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i].type === 'tr') {
          idx = i;
          break;
        }
      }
      if (idx >= 0) {
        stack.length = idx;
      }
    } else if (local === 'tbl') {
      let idx = -1;
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i].type === 'tbl') {
          idx = i;
          break;
        }
      }
      if (idx >= 0) {
        const tbl = stack[idx];
        stack.length = idx;
        const outerCell = findOpen('tc');
        const rows = tbl.rows.map((r) => r.cells.map((c) => c.paras.join(' ')));
        rows.forEach((cells, ri) => {
          const text = `| ${cells.filter(Boolean).join(' | ')} |`;
          if (outerCell) outerCell.cell.paras.push(text);
          else lines.push(text);
          if (ri === 0 && !outerCell) lines.push(`|${cells.map(() => ' --- ').join('|')}|`);
        });
        if (!outerCell) lines.push('');
      }
    }
  }
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

function extractDocxText(source) {
  const buf = Buffer.isBuffer(source) ? source : fs.readFileSync(source);
  const entries = readZipEntries(buf);
  const take = (name) => entries.get(name) || entries.get(name.replace(/^\/+/, '')) || null;
  const doc = take('word/document.xml');
  if (!doc) throw new Error('الملف لا يحتوي word/document.xml (قد يكون ملف Word قديم .doc أو تالفاً)');
  const text = docxXmlToText(doc.toString('utf8'));
  if (!text) throw new Error('ملف Word لا يحتوي نصاً قابلاً للقراءة');
  return text;
}

module.exports = { isDocx, extractDocxText, docxXmlToText };
