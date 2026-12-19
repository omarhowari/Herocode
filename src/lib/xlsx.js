/* مولّد ملفات Excel (.xlsx) بدون اعتماديات خارجية: ZIP + OOXML مبسّط مع دعم RTL وتنسيق عربي */
const fs = require('fs');
const zlib = require('zlib');

const MAX_SHEETS = 10;
const MAX_ROWS = 20000;
const MAX_COLS = 100;

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function zipBuffer(files) {
  const chunks = [];
  const central = [];
  let offset = 0;
  for (const f of files) {
    const nameBuf = Buffer.from(f.name, 'utf8');
    const data = Buffer.isBuffer(f.data) ? f.data : Buffer.from(f.data, 'utf8');
    const comp = zlib.deflateRawSync(data, { level: 9 });
    const useDeflate = comp.length < data.length;
    const payload = useDeflate ? comp : data;
    const method = useDeflate ? 8 : 0;
    const crc = crc32(data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0x21, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(payload.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    chunks.push(local, nameBuf, payload);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0x0800, 8);
    cd.writeUInt16LE(method, 10);
    cd.writeUInt16LE(0, 12);
    cd.writeUInt16LE(0x21, 14);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(payload.length, 20);
    cd.writeUInt32LE(data.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt32LE(offset, 42);
    central.push(cd, nameBuf);
    offset += local.length + nameBuf.length + payload.length;
  }
  const centralBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...chunks, centralBuf, end]);
}

function xmlEsc(s) {
  return String(s ?? '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function colName(i) {
  let n = i + 1;
  let s = '';
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function coerceValue(v) {
  if (typeof v === 'number' && Number.isFinite(v)) return { t: 'n', v: String(v) };
  if (typeof v === 'boolean') return { t: 's', v: v ? 'TRUE' : 'FALSE' };
  const raw = v == null ? '' : String(v);
  const s = raw.trim();
  if (!s) return { t: 's', v: '' };
  if (/^-?(0|[1-9]\d{0,14})(\.\d+)?$/.test(s)) return { t: 'n', v: s };
  if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) {
    const num = s.replace(/,/g, '');
    if (num.replace('-', '').replace('.', '').length <= 15) return { t: 'n', v: num };
  }
  return { t: 's', v: raw };
}

function cleanSheetName(name, used) {
  const base =
    String(name || '')
      .replace(/[\\/?*[\]:]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 31) || 'ورقة';
  let candidate = base;
  let i = 2;
  while (used.has(candidate.toLowerCase())) {
    const suffix = ` (${i++})`;
    candidate = base.slice(0, 31 - suffix.length) + suffix;
  }
  used.add(candidate.toLowerCase());
  return candidate;
}

function normalizeSheets(input) {
  const list = Array.isArray(input) ? input.filter((s) => s && typeof s === 'object') : [];
  const used = new Set();
  const out = [];
  for (const sheet of list.slice(0, MAX_SHEETS)) {
    let headers = Array.isArray(sheet.headers) ? sheet.headers.map((h) => (h == null ? '' : String(h))) : [];
    let rows = Array.isArray(sheet.rows) ? sheet.rows.slice() : [];
    if (rows.length && !Array.isArray(rows[0]) && typeof rows[0] === 'object') {
      if (!headers.length) {
        const seen = new Set();
        for (const r of rows) {
          for (const k of Object.keys(r || {})) {
            if (!seen.has(k)) {
              seen.add(k);
              headers.push(k);
            }
          }
        }
      }
      rows = rows.map((r) => headers.map((h) => (r && typeof r === 'object' ? r[h] : '')));
    }
    let truncated = false;
    if (rows.length > MAX_ROWS) {
      rows = rows.slice(0, MAX_ROWS);
      truncated = true;
    }
    rows = rows.map((r) => {
      const arr = Array.isArray(r) ? r.map((v) => (v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : v)) : [];
      if (arr.length > MAX_COLS) {
        truncated = true;
        return arr.slice(0, MAX_COLS);
      }
      return arr;
    });
    const headersTrim = headers.slice(0, MAX_COLS);
    if (headers.length > MAX_COLS) {
      headers = headersTrim;
      truncated = true;
    }
    const widths = Array.isArray(sheet.widths)
      ? sheet.widths.map((w) => Math.max(6, Math.min(80, Number(w) || 12)))
      : null;
    out.push({
      name: cleanSheetName(sheet.name || sheet.sheet_name || sheet.title || `ورقة${out.length + 1}`, used),
      headers,
      rows,
      widths,
      rtl: sheet.rtl !== false,
      truncated,
    });
  }
  if (!out.length) out.push({ name: 'ورقة1', headers: [], rows: [], widths: null, rtl: true, truncated: false });
  return out;
}

function autoWidths(sheet, colCount) {
  if (sheet.widths && sheet.widths.length) {
    const w = sheet.widths.slice(0, colCount);
    while (w.length < colCount) w.push(12);
    return w;
  }
  const widths = new Array(colCount).fill(9);
  const consider = (ci, val) => {
    const len = String(val ?? '').length;
    widths[ci] = Math.max(widths[ci], Math.min(55, len + 3));
  };
  sheet.headers.forEach((h, i) => consider(i, h));
  for (const row of sheet.rows.slice(0, 300)) {
    if (!Array.isArray(row)) continue;
    row.forEach((v, i) => consider(i, v));
  }
  return widths.map((w) => Math.max(9, Math.round(w * 1.05)));
}

function cellXml(r, c, value, style, forceText) {
  const ref = `${colName(c)}${r}`;
  if (value === null || value === undefined || value === '') return `<c r="${ref}" s="${style}"/>`;
  const cv = forceText ? { t: 's', v: String(value) } : coerceValue(value);
  if (cv.t === 'n') return `<c r="${ref}" s="${style}"><v>${cv.v}</v></c>`;
  const text = String(cv.v);
  const preserve = /^\s|\s$|\n/.test(text) ? ' xml:space="preserve"' : '';
  return `<c r="${ref}" s="${style}" t="inlineStr"><is><t${preserve}>${xmlEsc(text)}</t></is></c>`;
}

function sheetXml(sheet) {
  const colCount = Math.max(
    sheet.headers.length,
    ...sheet.rows.map((r) => (Array.isArray(r) ? r.length : 0)),
    1
  );
  const headerRows = sheet.headers.length ? 1 : 0;
  const totalRows = Math.max(1, sheet.rows.length + headerRows);
  const widths = autoWidths(sheet, colCount);
  const dim = `A1:${colName(colCount - 1)}${totalRows}`;

  const rowsXml = [];
  let r = 1;
  if (sheet.headers.length) {
    let cells = '';
    for (let c = 0; c < sheet.headers.length; c++) cells += cellXml(r, c, sheet.headers[c], 1, true);
    rowsXml.push(`<row r="${r}" ht="24" customHeight="1">${cells}</row>`);
    r++;
  }
  for (const row of sheet.rows) {
    const arr = Array.isArray(row) ? row : [];
    let cells = '';
    for (let c = 0; c < arr.length; c++) {
      const cell = cellXml(r, c, arr[c], 2, false);
      if (cell) cells += cell;
    }
    rowsXml.push(`<row r="${r}">${cells}</row>`);
    r++;
  }

  const colsXml = `<cols>${widths
    .map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`)
    .join('')}</cols>`;
  const pane = headerRows
    ? '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/>'
    : '';
  const view = `<sheetViews><sheetView${sheet.rtl ? ' rightToLeft="1"' : ''} workbookViewId="0">${pane}</sheetView></sheetViews>`;
  const filter = sheet.headers.length ? `<autoFilter ref="${dim}"/>` : '';

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="${dim}"/>${view}<sheetFormatPr defaultRowHeight="16"/>${colsXml}<sheetData>${rowsXml.join('')}</sheetData>${filter}</worksheet>`;
}

const STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/><family val="2"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF054239"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color rgb="FFB7C4BF"/></left><right style="thin"><color rgb="FFB7C4BF"/></right><top style="thin"><color rgb="FFB7C4BF"/></top><bottom style="thin"><color rgb="FFB7C4BF"/></bottom><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

function buildFromNormalized(sheets) {
  const iso = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  const anyRtl = sheets.some((s) => s.rtl);
  const sheetOverrides = sheets
    .map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`)
    .join('');
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheetOverrides}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`;
  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>`;
  const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView${anyRtl ? ' rightToLeft="1"' : ''}/></bookViews><sheets>${sheets
    .map((s, i) => `<sheet name="${xmlEsc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
    .join('')}</sheets></workbook>`;
  const stylesRelId = sheets.length + 1;
  const workbookRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets
    .map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`)
    .join('')}<Relationship Id="rId${stylesRelId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`;
  const core = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:creator>Hero Code</dc:creator><cp:lastModifiedBy>Hero Code</cp:lastModifiedBy><dcterms:created xsi:type="dcterms:W3CDTF">${iso}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${iso}</dcterms:modified></cp:coreProperties>`;
  const app = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><Application>Hero Code</Application></Properties>`;

  const files = [
    { name: '[Content_Types].xml', data: contentTypes },
    { name: '_rels/.rels', data: rootRels },
    { name: 'xl/workbook.xml', data: workbook },
    { name: 'xl/_rels/workbook.xml.rels', data: workbookRels },
    { name: 'xl/styles.xml', data: STYLES_XML },
    ...sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: sheetXml(s) })),
    { name: 'docProps/core.xml', data: core },
    { name: 'docProps/app.xml', data: app },
  ];
  return zipBuffer(files);
}

function buildWorkbook(sheets) {
  return buildFromNormalized(normalizeSheets(sheets));
}

function writeWorkbook(filePath, sheets) {
  const norm = normalizeSheets(sheets);
  const buf = buildFromNormalized(norm);
  fs.writeFileSync(filePath, buf);
  return {
    path: filePath,
    size: buf.length,
    sheets: norm.map((s) => ({
      name: s.name,
      cols: Math.max(s.headers.length, ...s.rows.map((r) => (Array.isArray(r) ? r.length : 0)), 0),
      dataRows: s.rows.length,
      hasHeaders: s.headers.length > 0,
      truncated: s.truncated,
    })),
  };
}

function xmlUnesc(s) {
  return String(s || '')
    .replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (m, e) => {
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

function attrOf(tag, name) {
  const m = tag.match(new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`)) || tag.match(new RegExp(`\\b${name}\\s*=\\s*'([^']*)'`));
  return m ? xmlUnesc(m[1]) : '';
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
  if (eocd < 0) throw new Error('الملف ليس أرشيف ZIP صالحاً (xlsx تالف؟)');
  const count = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  const map = new Map();
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(off) !== 0x02014b50) break;
    const method = buf.readUInt16LE(off + 10);
    const compSize = buf.readUInt32LE(off + 20);
    const nameLen = buf.readUInt16LE(off + 28);
    const extraLen = buf.readUInt16LE(off + 30);
    const commentLen = buf.readUInt16LE(off + 32);
    const localOff = buf.readUInt32LE(off + 42);
    const name = buf.toString('utf8', off + 46, off + 46 + nameLen);
    const lNameLen = buf.readUInt16LE(localOff + 26);
    const lExtraLen = buf.readUInt16LE(localOff + 28);
    const start = localOff + 30 + lNameLen + lExtraLen;
    const comp = buf.subarray(start, start + compSize);
    try {
      const data = method === 0 ? Buffer.from(comp) : method === 8 ? zlib.inflateRawSync(comp) : null;
      if (data) map.set(name, data);
    } catch {
      /* تجاهل جزءاً تالفاً */
    }
    off += 46 + nameLen + extraLen + commentLen;
  }
  return map;
}

function colIndexFromRef(ref) {
  const m = /^([A-Z]+)\d+$/i.exec(String(ref || ''));
  if (!m) return -1;
  let n = 0;
  for (const ch of m[1].toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

function textOfRuns(xml) {
  let out = '';
  const re = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
  let m;
  while ((m = re.exec(xml))) out += xmlUnesc(m[1]);
  return out;
}

function parseSharedStrings(xml) {
  const list = [];
  if (!xml) return list;
  const re = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
  let m;
  while ((m = re.exec(xml))) list.push(textOfRuns(m[1]));
  return list;
}

function parseSheetXml(xml, shared, maxRows, maxCols) {
  const rows = [];
  const rowRe = /<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g;
  let rm;
  while ((rm = rowRe.exec(xml))) {
    if (rows.length >= maxRows) break;
    const rowAttrs = rm[1] || '';
    const rowNum = parseInt(attrOf(rowAttrs, 'r'), 10);
    const targetIdx = Number.isFinite(rowNum) && rowNum > 0 ? rowNum - 1 : rows.length;
    while (rows.length < targetIdx && rows.length < maxRows) rows.push([]);
    if (rows.length >= maxRows) break;
    const cells = [];
    const inner = rm[2] || '';
    const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let cm;
    let seq = 0;
    while ((cm = cellRe.exec(inner))) {
      const attrs = cm[1] || '';
      const body = cm[2] || '';
      const ref = attrOf(attrs, 'r');
      let ci = colIndexFromRef(ref);
      if (ci < 0) ci = seq;
      seq = ci + 1;
      if (ci >= maxCols) continue;
      const t = attrOf(attrs, 't');
      let val = '';
      if (t === 'inlineStr') {
        const isM = /<is\b[^>]*>([\s\S]*?)<\/is>/.exec(body);
        val = isM ? textOfRuns(isM[1]) : '';
      } else {
        const vm = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(body);
        const raw = vm ? xmlUnesc(vm[1]) : '';
        if (t === 's') {
          const idx = parseInt(raw, 10);
          val = Number.isFinite(idx) && shared[idx] !== undefined ? shared[idx] : '';
        } else if (t === 'b') {
          val = raw === '1' ? 'TRUE' : raw === '0' ? 'FALSE' : raw;
        } else {
          val = raw;
        }
      }
      while (cells.length < ci) cells.push('');
      cells[ci] = val;
    }
    rows[targetIdx] = cells;
  }
  return rows;
}

/* قراءة مصنّف xlsx موجود (من مسار أو Buffer) وإرجاع أوراقه وصفوفه كنصوص */
function readWorkbook(source, { maxRows = 20000, maxCols = 100 } = {}) {
  const buf = Buffer.isBuffer(source) ? source : fs.readFileSync(source);
  const entries = readZipEntries(buf);
  const take = (name) => {
    const b = entries.get(name) || entries.get(name.replace(/^\/+/, ''));
    return b ? b.toString('utf8') : '';
  };
  const wbXml = take('xl/workbook.xml');
  if (!wbXml) throw new Error('ملف xlsx لا يحتوي xl/workbook.xml (قد يكون ملف Excel قديم .xls أو تالفاً)');
  const relsXml = take('xl/_rels/workbook.xml.rels');
  const relMap = new Map();
  const relRe = /<Relationship\b[^>]*>/g;
  let rm;
  while ((rm = relRe.exec(relsXml))) {
    const id = attrOf(rm[0], 'Id');
    const target = attrOf(rm[0], 'Target');
    if (id && target) relMap.set(id, target);
  }
  const shared = parseSharedStrings(take('xl/sharedStrings.xml'));
  const sheets = [];
  const sheetRe = /<sheet\b[^>]*>/g;
  let sm;
  while ((sm = sheetRe.exec(wbXml))) {
    const name = attrOf(sm[0], 'name') || `ورقة${sheets.length + 1}`;
    const rid = attrOf(sm[0], 'r:id');
    let target = relMap.get(rid) || '';
    if (target) {
      target = target.replace(/^\/+/, '');
      if (!target.startsWith('xl/')) target = `xl/${target}`;
    } else {
      target = `xl/worksheets/sheet${sheets.length + 1}.xml`;
    }
    const xml = take(target);
    const rows = xml ? parseSheetXml(xml, shared, maxRows, maxCols) : [];
    sheets.push({ name, rows: rows.map((r) => r || []) });
  }
  return { sheets };
}

module.exports = { buildWorkbook, writeWorkbook, readWorkbook, normalizeSheets, coerceValue, colName, MAX_SHEETS, MAX_ROWS, MAX_COLS };
