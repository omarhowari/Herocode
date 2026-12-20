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
const SHIELD_CX = 128;
const SHIELD_CY = 132;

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

function quadAt(p0, p1, p2, t) {
  const a = (1 - t) * (1 - t);
  const b = 2 * (1 - t) * t;
  const c = t * t;
  return [a * p0[0] + b * p1[0] + c * p2[0], a * p0[1] + b * p1[1] + c * p2[1]];
}
function cubicAt(p0, p1, p2, p3, t) {
  const a = (1 - t) * (1 - t) * (1 - t);
  const b = 3 * (1 - t) * (1 - t) * t;
  const c = 3 * (1 - t) * t * t;
  const d = t * t * t;
  return [
    a * p0[0] + b * p1[0] + c * p2[0] + d * p3[0],
    a * p0[1] + b * p1[1] + c * p2[1] + d * p3[1],
  ];
}

function buildShieldPoly(scale = 1) {
  const pts = [];
  const push = (p) => pts.push([SHIELD_CX + (p[0] - SHIELD_CX) * scale, SHIELD_CY + (p[1] - SHIELD_CY) * scale]);
  push([70, 52]);
  push([186, 52]);
  for (let i = 0; i <= 10; i++) push(quadAt([186, 52], [196, 52], [196, 62], i / 10));
  push([196, 118]);
  for (let i = 0; i <= 22; i++) push(cubicAt([196, 118], [196, 158], [172, 186], [128, 210], i / 22));
  for (let i = 0; i <= 22; i++) push(cubicAt([128, 210], [84, 186], [60, 158], [60, 118], i / 22));
  push([60, 62]);
  for (let i = 0; i <= 10; i++) push(quadAt([60, 62], [60, 52], [70, 52], i / 10));
  return pts;
}

const SHIELD_SCALE = 1.08;
const SHIELD = buildShieldPoly(SHIELD_SCALE);
const SHIELD_INNER = buildShieldPoly(SHIELD_SCALE * 0.84);
const SHIELD_GLINT = buildShieldPoly(SHIELD_SCALE * 0.9);

function inPoly(px, py, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i];
    const [xj, yj] = pts[j];
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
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

const STAR = makeStar(SHIELD_CX, 126, 40.5, 17.2);
const STAR_SHADOW = makeStar(SHIELD_CX, 128.8, 40.5, 17.2);

function tileColor(x, y) {
  const diag = clamp((x - TILE.x0 + (y - TILE.y0)) / 472, 0, 1);
  const top = [12, 102, 82];
  const mid = [5, 58, 48];
  const bot = [2, 24, 23];
  let c = diag < 0.55 ? lerp(top, mid, diag / 0.55) : lerp(mid, bot, (diag - 0.55) / 0.45);
  const gd = Math.hypot(x - 96, y - 72);
  const glow = Math.exp(-(gd * gd) / (2 * 90 * 90)) * 0.45;
  c = add(c, mul([22, 138, 110], glow));
  const sheen = Math.exp(-Math.pow((x * 0.62 + y * 0.78 - 118) / 36, 2)) * 0.055;
  c = add(c, [255, 255, 255].map((v) => v * sheen));
  const vd = Math.hypot((x - 128) / 132, (y - 126) / 132);
  if (vd > 0.84) c = mul(c, 1 - (vd - 0.84) * 0.5);
  return c;
}

function goldColor(x, y, brightness = 1) {
  const t = clamp((y - TILE.y0) / (TILE.y1 - TILE.y0), 0, 1);
  const a = [255, 240, 186];
  const b = [222, 188, 113];
  const c = [158, 122, 61];
  const col = t < 0.46 ? lerp(a, b, t / 0.46) : lerp(b, c, (t - 0.46) / 0.54);
  return mul(col, brightness);
}

function ivoryColor(x, y) {
  const t = clamp(0.45 + ((x - 128) * 0.35 + (y - 128) * 0.5) / 120, 0, 1);
  let c = lerp([255, 253, 245], [231, 218, 190], t);
  if (inPoly(x, y, STAR_SHADOW) && !inPoly(x, y, STAR)) c = mul(c, 0.82);
  return c;
}

function sampleColor(x, y) {
  // الهوية: درع البطل الذهبي بنجمة حمراء على خلفية سمرّدية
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
  if (!innerTile) return round(goldColor(x, y, 0.95));

  let c = tileColor(x, y);

  // ظل ناعم خلف الدرع
  if (inPoly(x, y + 6, SHIELD) && !inPoly(x, y, SHIELD)) c = mul(c, 0.48);

  if (inPoly(x, y, SHIELD)) {
    if (inPoly(x, y, SHIELD_INNER)) {
      let col = ivoryColor(x, y);
      if (inPoly(x, y, SHIELD_INNER) && !inPoly(x, y, SHIELD_GLINT)) col = mul(col, 0.91);
      if (inPoly(x, y, STAR)) {
        const st = clamp((y - 96) / 60, 0, 1);
        return round(lerp([244, 48, 65], [170, 13, 34], st));
      }
      return round(col);
    }
    return round(goldColor(x, y, 1.04));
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