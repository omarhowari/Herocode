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

function inEllipse(x, y, cx, cy, rx, ry) {
  const dx = (x - cx) / rx;
  const dy = (y - cy) / ry;
  return dx * dx + dy * dy <= 1;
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

function sampleQuad(p0, p1, p2, n) {
  const pts = [];
  for (let i = 0; i <= n; i++) pts.push(quadAt(p0, p1, p2, i / n));
  return pts;
}

function distToSegment(px, py, a, b) {
  const vx = b[0] - a[0];
  const vy = b[1] - a[1];
  const wx = px - a[0];
  const wy = py - a[1];
  const len2 = vx * vx + vy * vy;
  const t = len2 > 0 ? clamp((wx * vx + wy * vy) / len2, 0, 1) : 0;
  return Math.hypot(px - (a[0] + vx * t), py - (a[1] + vy * t));
}

function distToPolyline(px, py, pts) {
  let d = Infinity;
  for (let i = 0; i < pts.length - 1; i++) d = Math.min(d, distToSegment(px, py, pts[i], pts[i + 1]));
  return d;
}

function inStroke(px, py, pts, width) {
  return distToPolyline(px, py, pts) <= width / 2;
}

/* ------------------------------ عناصر البطل ------------------------------ */

// العباءة الحمراء خلف الكتفين
function buildCape() {
  const pts = [[100, 141]];
  const seg = (fn, n) => {
    for (let i = 1; i <= n; i++) pts.push(fn(i / n));
  };
  seg((t) => cubicAt([100, 141], [72, 132], [48, 152], [44, 196], t), 16);
  seg((t) => cubicAt([44, 196], [40, 211], [48, 227], [66, 225], t), 12);
  seg((t) => cubicAt([66, 225], [82, 238], [98, 235], [110, 227], t), 12);
  seg((t) => quadAt([110, 227], [128, 238], [146, 227], t), 10);
  seg((t) => cubicAt([146, 227], [158, 235], [174, 238], [190, 225], t), 12);
  seg((t) => cubicAt([190, 225], [208, 227], [216, 211], [212, 196], t), 12);
  seg((t) => cubicAt([212, 196], [208, 152], [184, 132], [156, 141], t), 16);
  return pts;
}
const CAPE = buildCape();
const CAPE_FOLDS = [
  sampleQuad([82, 150], [64, 176], [52, 214], 14),
  sampleQuad([174, 150], [192, 176], [204, 214], 14),
];

const TORSO = { x0: 62, y0: 148, x1: 194, y1: 228, r: 30 };
function inTorso(x, y) {
  return inRoundRect(x, y, TORSO.x0, TORSO.y0, TORSO.x1, TORSO.y1, TORSO.r);
}
function inTorsoCore(x, y) {
  return inRoundRect(x, y, TORSO.x0 + 2.6, TORSO.y0 + 2.6, TORSO.x1 - 2.6, TORSO.y1 - 2.6, TORSO.r - 2.6);
}

function buildHair() {
  const pts = [];
  for (let i = 0; i <= 30; i++) {
    const ang = (188 + (i / 30) * (352 - 188)) * (Math.PI / 180);
    pts.push([128 + 36 * Math.cos(ang), 97 + 43 * Math.sin(ang)]);
  }
  const seg = (fn, n) => {
    for (let i = 1; i <= n; i++) pts.push(fn(i / n));
  };
  seg((t) => quadAt([163.6, 91], [156, 82], [147, 83], t), 8);
  seg((t) => quadAt([147, 83], [138, 90], [128, 87], t), 8);
  seg((t) => quadAt([128, 87], [116, 80], [105, 85], t), 8);
  seg((t) => quadAt([105, 85], [98, 88], [92.4, 91], t), 8);
  return pts;
}
const HAIR = buildHair();

const STAR = makeStar(128, 189, 18.5, 7.8);
const STAR_SHADOW = makeStar(128, 191.6, 18.5, 7.8);

const COLLAR_L = sampleQuad([110, 148], [119, 159], [128, 167], 8);
const COLLAR_R = sampleQuad([146, 148], [137, 159], [128, 167], 8);

const BROW_L = sampleQuad([104.5, 95], [112, 90.5], [121.5, 95.5], 10);
const BROW_R = sampleQuad([134.5, 95.5], [144, 90.5], [151.5, 95], 10);
const SMILE = sampleQuad([117.5, 121.5], [128, 131.5], [138.5, 121.5], 14);
const NOSE = sampleQuad([127.5, 109.5], [130, 114], [126.8, 116.6], 8);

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

function goldColor(x, y) {
  const t = clamp((y - 146) / 86, 0, 1);
  const a = [255, 241, 190];
  const b = [226, 190, 112];
  const c = [160, 120, 56];
  let col = t < 0.44 ? lerp(a, b, t / 0.44) : lerp(b, c, (t - 0.44) / 0.56);
  const sheen = Math.exp(-Math.pow((x - 100) / 24, 2)) * 0.14;
  col = add(col, [255, 250, 230].map((v) => v * sheen));
  col = mul(col, 1 - clamp((x - 128) / 64, 0, 1) * 0.12);
  return col;
}

function skinColor(x, y) {
  const t = clamp(0.42 + ((x - 128) * 0.3 + (y - 102) * 0.55) / 80, 0, 1);
  let c = lerp([255, 236, 208], [222, 178, 140], t);
  const glow = Math.exp(-(Math.pow(x - 118, 2) + Math.pow(y - 94, 2)) / (2 * 22 * 22));
  c = add(c, [255, 255, 255].map((v) => v * glow * 0.1));
  return c;
}

function capeColor(x, y) {
  const t = clamp((y - 140) / 96, 0, 1);
  let c = lerp([242, 48, 62], [148, 12, 30], t);
  for (let i = 0; i < CAPE_FOLDS.length; i++) {
    const d = distToPolyline(x, y, CAPE_FOLDS[i]);
    c = mul(c, 0.82 + 0.18 * clamp((d - 2) / 10, 0, 1));
  }
  const sheen = Math.exp(-Math.pow((x - 56) / 14, 2)) * 0.16 * clamp((y - 146) / 40, 0, 1);
  c = add(c, [255, 140, 140].map((v) => v * sheen));
  return c;
}

function hairColor(x, y) {
  const sheen = clamp(1 - Math.hypot(x - 110, y - 76) / 42, 0, 1);
  let c = lerp([28, 24, 34], [68, 56, 68], sheen * 0.7);
  c = lerp(c, [36, 28, 36], clamp((y - 74) / 24, 0, 1));
  return c;
}

function sampleColor(x, y) {
  // الهوية: البطل نفسه — وجه وعباءة حمراء وصدر ذهبي بنجمة حمراء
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
  if (!innerTile) return round(goldColor(x, y).map((v) => v * 0.95));

  let c = tileColor(x, y);

  if (inPoly(x, y, CAPE)) c = capeColor(x, y);

  // الرقبة
  if (inRoundRect(x, y, 115, 126, 141, 156, 9)) {
    const shade = clamp((144 - y) / 12, 0, 1);
    let nc = skinColor(x, y);
    nc = mul(nc, 0.88 - shade * 0.14);
    c = nc;
  }

  // الجذع الذهبي
  if (inTorso(x, y)) {
    let gc = goldColor(x, y);
    if (inPoly(x, y + 2.6, STAR) && !inPoly(x, y, STAR)) gc = mul(gc, 0.76);
    if (!inTorsoCore(x, y)) gc = mul(gc, 0.88);
    if (inStroke(x, y, COLLAR_L, 3.4) || inStroke(x, y, COLLAR_R, 3.4)) {
      return round(lerp([10, 68, 55], [4, 38, 33], clamp((y - 148) / 20, 0, 1)));
    }
    if (inPoly(x, y, STAR)) {
      const st = clamp((y - 170) / 38, 0, 1);
      return round(lerp([248, 54, 70], [166, 12, 32], st));
    }
    return round(gc);
  }

  // الأذنان ثم الرأس
  const earL = inEllipse(x, y, 94.5, 107, 6.5, 8.5);
  const earR = inEllipse(x, y, 161.5, 107, 6.5, 8.5);
  if (earL || earR) {
    let ec = skinColor(x, y);
    ec = mul(ec, earL ? 0.86 : 0.8);
    if (inEllipse(x, y, earL ? 95.5 : 160.5, 107, 3, 4.6)) ec = mul(ec, 0.86);
    return round(ec);
  }

  if (inEllipse(x, y, 128, 102, 32, 36)) {
    let sc = skinColor(x, y);
    if (inPoly(x, y, HAIR)) return round(hairColor(x, y));
    if (inStroke(x, y, BROW_L, 3.1) || inStroke(x, y, BROW_R, 3.1)) {
      return round([38, 28, 34]);
    }
    if (inEllipse(x, y, 113.5, 107, 4.4, 5.6) || inEllipse(x, y, 142.5, 107, 4.4, 5.6)) {
      if (inEllipse(x, y, 112, 105.2, 1.7, 1.9) || inEllipse(x, y, 141, 105.2, 1.7, 1.9)) {
        return round([255, 255, 255]);
      }
      return round([24, 32, 38]);
    }
    if (inStroke(x, y, SMILE, 2.7)) return round([108, 50, 42]);
    if (inStroke(x, y, NOSE, 1.7)) return round(lerp(sc, [188, 140, 108], 0.55));
    return round(sc);
  }

  // خصلات الشعر تلسع فوق الجبهة خارج حدود الوجه
  if (inPoly(x, y, HAIR)) return round(hairColor(x, y));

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
