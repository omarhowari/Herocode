const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const SIZE = 256;

function crc32(buf) {
  const table = [];
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) crc = table[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

function encodePng(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0))]);
}

/* ------------------------------ الهندسة والرسم ------------------------------ */

const TILE = { x0: 10, y0: 10, x1: 246, y1: 246, r: 58 };
const RIM = 3.4;
const MED = { cx: 128, cy: 128, ring: 42, inner: 38.4 };
const BRACKET_HALF = 8.6;
const BRACKETS = [
  [[87, 68], [41, 128], [87, 188]],
  [[169, 68], [215, 128], [169, 188]],
];

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}
function lerp(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}
function mul(c, f) {
  return [c[0] * f, c[1] * f, c[2] * f];
}
function add(c, d) {
  return [c[0] + d[0], c[1] + d[1], c[2] + d[2]];
}
function round(c) {
  return [Math.round(clamp(c[0], 0, 255)), Math.round(clamp(c[1], 0, 255)), Math.round(clamp(c[2], 0, 255))];
}

function inRoundRect(x, y, x0, y0, x1, y1, r) {
  if (x < x0 || x > x1 || y < y0 || y > y1) return false;
  const cx = Math.min(Math.max(x, x0 + r), x1 - r);
  const cy = Math.min(Math.max(y, y0 + r), y1 - r);
  const dx = x - cx;
  const dy = y - cy;
  return dx * dx + dy * dy <= r * r;
}

function distSeg(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const t = clamp(((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy), 0, 1);
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function inPoly(px, py, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i];
    const [xj, yj] = pts[j];
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function inBracket(x, y, grow = 0) {
  const r = BRACKET_HALF + grow;
  for (const poly of BRACKETS) {
    for (let i = 0; i < poly.length - 1; i++) {
      if (distSeg(x, y, poly[i][0], poly[i][1], poly[i + 1][0], poly[i + 1][1]) <= r) return true;
    }
  }
  return false;
}

function makeStar(cx, cy, outer, inner) {
  const pts = [];
  for (let k = 0; k < 10; k++) {
    const ang = (-90 + k * 36) * (Math.PI / 180);
    const rad = k % 2 === 0 ? outer : inner;
    pts.push([cx + Math.cos(ang) * rad, cy + Math.sin(ang) * rad]);
  }
  return pts;
}
const STAR = makeStar(MED.cx, MED.cy, 25.2, 10.9);
const STAR_SHADOW = makeStar(MED.cx, MED.cy + 2.2, 25.2, 10.9);

function tileColor(x, y) {
  const diag = clamp(((x - TILE.x0) + (y - TILE.y0)) / 472, 0, 1);
  const top = [11, 96, 78];
  const mid = [5, 58, 48];
  const bot = [2, 24, 23];
  let c = diag < 0.55 ? lerp(top, mid, diag / 0.55) : lerp(mid, bot, (diag - 0.55) / 0.45);
  const gd = Math.hypot(x - 94, y - 70);
  const glow = Math.exp(-(gd * gd) / (2 * 92 * 92)) * 0.5;
  c = add(c, mul([22, 138, 110], glow));
  const sheen = Math.exp(-Math.pow((x * 0.62 + y * 0.78 - 118) / 38, 2)) * 0.055;
  c = add(c, [255, 255, 255].map((v) => v * sheen));
  const vd = Math.hypot((x - 128) / 132, (y - 126) / 132);
  if (vd > 0.84) c = mul(c, 1 - (vd - 0.84) * 0.5);
  return c;
}

function goldColor(x, y, brightness = 1) {
  const t = clamp(((x - TILE.x0) + (y - TILE.y0)) / 472, 0, 1);
  const a = [250, 230, 166];
  const b = [211, 179, 112];
  const c = [155, 121, 63];
  const col = t < 0.5 ? lerp(a, b, t / 0.5) : lerp(b, c, (t - 0.5) / 0.5);
  return mul(col, brightness);
}

function sampleColor(x, y) {
  // الهوية: أخضر سوري غامق + ذهبي + وسام عاجي يحمل نجمة حمراء
  if (!inRoundRect(x, y, TILE.x0, TILE.y0, TILE.x1, TILE.y1, TILE.r)) return null;

  const innerTile = inRoundRect(
    x,
    y,
    TILE.x0 + RIM,
    TILE.y0 + RIM,
    TILE.x1 - RIM,
    TILE.y1 - RIM,
    TILE.r - RIM
  );
  let c = tileColor(x, y);

  if (!innerTile) return round(goldColor(x, y, 0.95));

  // ظل ناعم خلف الأقواس والوسام
  const dxm = x - MED.cx;
  const dym = y - MED.cy;
  const dMed = Math.hypot(dxm, dym);
  if ((inBracket(x, y + 5, 4.5) && !inBracket(x, y)) || (Math.hypot(x - MED.cx, y - MED.cy - 5) <= MED.ring + 4 && dMed > MED.ring)) {
    c = mul(c, 0.52);
  }

  // الأقواس الذهبية < >
  if (inBracket(x, y)) return round(goldColor(x, y, 1.08));

  // إطار الوسام الذهبي
  if (dMed <= MED.ring && dMed > MED.inner) return round(goldColor(x, y, 0.9));

  // الوسام العاجي
  if (dMed <= MED.inner) {
    const t = clamp(0.45 + (dxm * 0.35 + dym * 0.5) / (MED.inner * 1.7), 0, 1);
    let ivory = lerp([255, 252, 240], [227, 215, 187], t);
    if (dMed > MED.inner - 3) ivory = mul(ivory, 0.92);
    if (inPoly(x, y, STAR_SHADOW) && !inPoly(x, y, STAR)) ivory = mul(ivory, 0.82);
    if (inPoly(x, y, STAR)) {
      const st = clamp((y - 102) / 52, 0, 1);
      return round(lerp([238, 42, 60], [174, 14, 35], st));
    }
    return round(ivory);
  }

  return round(c);
}

function renderRgba(size) {
  const ss = size <= 32 ? 6 : 4;
  const scale = SIZE / size;
  const buf = Buffer.alloc(size * size * 4);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const x = (px + (sx + 0.5) / ss) * scale;
          const y = (py + (sy + 0.5) / ss) * scale;
          const c = sampleColor(x, y);
          if (c) {
            r += c[0];
            g += c[1];
            b += c[2];
            a += 255;
          }
        }
      }
      const n = ss * ss;
      const i = (py * size + px) * 4;
      if (a > 0) {
        const cov = a / 255;
        buf[i] = Math.round(r / cov);
        buf[i + 1] = Math.round(g / cov);
        buf[i + 2] = Math.round(b / cov);
        buf[i + 3] = Math.round(a / n);
      }
    }
  }
  return buf;
}

function buildIco(entries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(entries.length, 4);
  const dirs = [];
  let offset = 6 + entries.length * 16;
  for (const { size, png } of entries) {
    const e = Buffer.alloc(16);
    e[0] = size >= 256 ? 0 : size;
    e[1] = size >= 256 ? 0 : size;
    e[2] = 0;
    e[3] = 0;
    e.writeUInt16LE(1, 4);
    e.writeUInt16LE(32, 6);
    e.writeUInt32LE(png.length, 8);
    e.writeUInt32LE(offset, 12);
    dirs.push(e);
    offset += png.length;
  }
  return Buffer.concat([header, ...dirs, ...entries.map((e) => e.png)]);
}

const cache = new Map();
function iconPng(size) {
  if (!cache.has(size)) cache.set(size, encodePng(size, size, renderRgba(size)));
  return cache.get(size);
}

const outDir = path.join(__dirname, '..', 'assets');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'icon.png'), iconPng(256));

const icoSizes = [16, 24, 32, 48, 64, 128, 256];
const ico = buildIco(icoSizes.map((size) => ({ size, png: iconPng(size) })));
fs.writeFileSync(path.join(outDir, 'icon.ico'), ico);

const androidDensities = [
  ['mdpi', 48],
  ['hdpi', 72],
  ['xhdpi', 96],
  ['xxhdpi', 144],
  ['xxxhdpi', 192],
];
for (const [density, size] of androidDensities) {
  const dir = path.join(__dirname, '..', 'android', 'res', `mipmap-${density}`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'ic_launcher.png'), iconPng(size));
}

console.log('icons written:', path.join(outDir, 'icon.png'), path.join(outDir, 'icon.ico'), 'android mipmaps:', androidDensities.length);
