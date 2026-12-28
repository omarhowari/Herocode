/* بناء تطبيق أندرويد (HeroCode-Mobile-vX.Y.Z.apk) بدون Gradle أو Android Studio.
   يحتاج أدوات في مجلد خارج المشروع (افتراضياً C:\Users\Ammar\AndroidBuild):
   JDK 17 + android.jar (platform) + build-tools (aapt2, d8.jar, zipalign, apksigner.jar).
   الاستخدام: node scripts/android.js */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const root = path.join(__dirname, '..');
const pkg = require(path.join(root, 'package.json'));
const androidDir = path.join(root, 'android');
const buildDir = path.join(androidDir, 'build');
const releaseDir = path.join(root, 'release');
const outFile = path.join(releaseDir, `HeroCode-Mobile-v${pkg.version}.apk`);
const toolRoot = process.env.ANDROID_BUILD_DIR || 'C:\\Users\\Ammar\\AndroidBuild';
const ksDir = path.join(toolRoot, 'keystore');
const ksFile = path.join(ksDir, 'herocod.jks');
const ksPassFile = path.join(ksDir, 'pass.txt');
const KS_ALIAS = 'herocode';

function findFile(dir, name, depth) {
  if (depth > 8) return null;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return null;
  }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isFile() && e.name.toLowerCase() === name.toLowerCase()) return p;
  }
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    if (e.name === 'node_modules' || e.name === 'release' || e.name === 'build' || e.name === '.git') continue;
    const r = findFile(path.join(dir, e.name), name, depth + 1);
    if (r) return r;
  }
  return null;
}

function findAny(dir, names) {
  for (const n of names) {
    const p = findFile(dir, n, 0);
    if (p) return p;
  }
  return null;
}

function walk(dir, out) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

function run(cmd, args, opts) {
  const o = opts || {};
  const r = spawnSync(cmd, args, {
    stdio: o.capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    encoding: 'utf8',
    env: o.env || process.env,
    windowsHide: true,
  });
  if (r.error) throw new Error(`${path.basename(cmd)}: ${r.error.message}`);
  if (r.status !== 0) {
    throw new Error(`${path.basename(cmd)} فشل (${r.status})${o.capture ? '\n' + (r.stderr || r.stdout || '') : ''}`);
  }
  return r;
}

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
  if (typeof zlib.crc32 === 'function') return zlib.crc32(buf) >>> 0;
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function readZip(buf) {
  let eocd = -1;
  const min = Math.max(0, buf.length - 22 - 65535);
  for (let i = buf.length - 22; i >= min; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('ZIP: end record not found');
  const count = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  const entries = [];
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(off) !== 0x02014b50) throw new Error('ZIP: bad central directory');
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
    const data = method === 0 ? Buffer.from(comp) : zlib.inflateRawSync(comp);
    entries.push({ name, data });
    off += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

function writeZip(entries, outPath) {
  const now = new Date();
  const dosTime = ((now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1)) & 0xffff;
  const dosDate = (((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()) & 0xffff;
  const chunks = [];
  const central = [];
  let offset = 0;
  for (const e of entries) {
    const nameBuf = Buffer.from(e.name, 'utf8');
    const crc = crc32(e.data);
    const deflated = e.store ? null : zlib.deflateRawSync(e.data, { level: 9 });
    const useStore = e.store || !deflated || deflated.length >= e.data.length;
    const body = useStore ? e.data : deflated;
    const method = useStore ? 0 : 8;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(dosTime, 10);
    local.writeUInt16LE(dosDate, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(e.data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    chunks.push(local, nameBuf, body);
    central.push({ nameBuf, method, crc, compSize: body.length, size: e.data.length, offset });
    offset += 30 + nameBuf.length + body.length;
  }
  const cdStart = offset;
  const cdChunks = [];
  for (const c of central) {
    const h = Buffer.alloc(46);
    h.writeUInt32LE(0x02014b50, 0);
    h.writeUInt16LE(20, 4);
    h.writeUInt16LE(20, 6);
    h.writeUInt16LE(0, 8);
    h.writeUInt16LE(c.method, 10);
    h.writeUInt16LE(dosTime, 12);
    h.writeUInt16LE(dosDate, 14);
    h.writeUInt32LE(c.crc, 16);
    h.writeUInt32LE(c.compSize, 20);
    h.writeUInt32LE(c.size, 24);
    h.writeUInt16LE(c.nameBuf.length, 28);
    h.writeUInt16LE(0, 30);
    h.writeUInt16LE(0, 32);
    h.writeUInt16LE(0, 34);
    h.writeUInt16LE(0, 36);
    h.writeUInt32LE(0, 38);
    h.writeUInt32LE(c.offset, 42);
    cdChunks.push(h, c.nameBuf);
    offset += 46 + c.nameBuf.length;
  }
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(central.length, 8);
  eocd.writeUInt16LE(central.length, 10);
  eocd.writeUInt32LE(offset - cdStart, 12);
  eocd.writeUInt32LE(cdStart, 16);
  eocd.writeUInt16LE(0, 20);
  fs.writeFileSync(outPath, Buffer.concat([...chunks, ...cdChunks, eocd]));
}

function loadGoogleSecrets() {
  let id = String(process.env.HERO_GOOGLE_CLIENT_ID || '').trim();
  let secret = String(process.env.HERO_GOOGLE_CLIENT_SECRET || '').trim();
  if (!id || !secret) {
    try {
      const cfg = require(path.join(root, 'src', 'lib', 'auth-config.js'));
      id = id || String(cfg.googleClientId || '').trim();
      secret = secret || String(cfg.googleClientSecret || '').trim();
    } catch {
      /* تجاهل */
    }
  }
  if (!id || !secret) {
    try {
      const asar = require('@electron/asar');
      const local = process.env.LOCALAPPDATA || path.join(process.env.USERPROFILE || '', 'AppData', 'Local');
      const asarPath = path.join(local, 'Programs', 'HeroCode', 'resources', 'app.asar');
      if (fs.existsSync(asarPath)) {
        const src = asar.extractFile(asarPath, 'src\\lib\\auth-config.js').toString('utf8');
        const json = JSON.parse(src.slice(src.indexOf('{'), src.lastIndexOf('}') + 1));
        id = id || String(json.googleClientId || '').trim();
        secret = secret || String(json.googleClientSecret || '').trim();
      }
    } catch {
      /* تجاهل */
    }
  }
  return { id, secret };
}

function javaString(s) {
  return '"' + String(s || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r/g, '\\r').replace(/\n/g, '\\n') + '"';
}

function writeAuthConfig(javaGenDir) {
  const { id, secret } = loadGoogleSecrets();
  const dir = path.join(javaGenDir, 'com', 'herocod', 'app');
  fs.mkdirSync(dir, { recursive: true });
  const source = `package com.herocod.app;\n\nfinal class AuthConfig {\n  static final String GOOGLE_CLIENT_ID = ${javaString(id)};\n  static final String GOOGLE_CLIENT_SECRET = ${javaString(secret)};\n}\n`;
  fs.writeFileSync(path.join(dir, 'AuthConfig.java'), source, 'utf8');
  return Boolean(id && secret);
}

function ensureKeystore(javaExe, keytoolExe) {
  fs.mkdirSync(ksDir, { recursive: true });
  if (fs.existsSync(ksFile) && fs.existsSync(ksPassFile)) return;
  const pass = crypto.randomBytes(15).toString('base64').replace(/[^a-zA-Z0-9]/g, '') + 'Hc7';
  fs.writeFileSync(ksPassFile, pass, 'utf8');
  console.log('    إنشاء مفتاح توقيع التطبيق…');
  run(keytoolExe, [
    '-genkeypair',
    '-keystore',
    ksFile,
    '-storetype',
    'PKCS12',
    '-alias',
    KS_ALIAS,
    '-keyalg',
    'RSA',
    '-keysize',
    '2048',
    '-validity',
    '10000',
    '-storepass',
    pass,
    '-keypass',
    pass,
    '-dname',
    'CN=Hero Code, O=Hero Code, C=SY',
  ]);
}

function main() {
  console.log('أدوات أندرويد من:', toolRoot);
  const javacExe = findFile(toolRoot, 'javac.exe', 0);
  const javaExe = findFile(toolRoot, 'java.exe', 0);
  const keytoolExe = findFile(toolRoot, 'keytool.exe', 0);
  const androidJar = findFile(toolRoot, 'android.jar', 0);
  const aapt2Exe = findFile(toolRoot, 'aapt2.exe', 0);
  const zipalignExe = findFile(toolRoot, 'zipalign.exe', 0);
  const d8Jar = findFile(toolRoot, 'd8.jar', 0);
  const apksignerJar = findFile(toolRoot, 'apksigner.jar', 0);
  const missing = [];
  if (!javacExe) missing.push('javac.exe (JDK)');
  if (!javaExe) missing.push('java.exe (JDK)');
  if (!keytoolExe) missing.push('keytool.exe (JDK)');
  if (!androidJar) missing.push('android.jar (platform)');
  if (!aapt2Exe) missing.push('aapt2.exe (build-tools)');
  if (!zipalignExe) missing.push('zipalign.exe (build-tools)');
  if (!d8Jar) missing.push('d8.jar (build-tools)');
  if (!apksignerJar) missing.push('apksigner.jar (build-tools)');
  if (missing.length) {
    throw new Error('أدوات ناقصة داخل ' + toolRoot + ':\n- ' + missing.join('\n- '));
  }
  if (!fs.existsSync(path.join(androidDir, 'AndroidManifest.xml'))) throw new Error('مجلد android غير موجود');

  ensureKeystore(javaExe, keytoolExe);

  const resDir = path.join(androidDir, 'res');
  const libsDir = path.join(androidDir, 'libs');
  const libJars = fs.existsSync(libsDir) ? walk(libsDir, []).filter((f) => f.toLowerCase().endsWith('.jar')) : [];
  const javaSrcDir = path.join(androidDir, 'java');
  const compiledRes = path.join(buildDir, 'compiled-res.zip');
  const baseApk = path.join(buildDir, 'base.apk');
  const genDir = path.join(buildDir, 'gen');
  const classesDir = path.join(buildDir, 'classes');
  const dexDir = path.join(buildDir, 'dex');
  const unsignedApk = path.join(buildDir, 'unsigned.apk');
  const alignedApk = path.join(buildDir, 'aligned.apk');

  fs.rmSync(buildDir, { recursive: true, force: true });
  fs.mkdirSync(genDir, { recursive: true });
  fs.mkdirSync(classesDir, { recursive: true });
  fs.mkdirSync(dexDir, { recursive: true });
  fs.mkdirSync(releaseDir, { recursive: true });

  console.log('1/6 aapt2 compile + link…');
  run(aapt2Exe, ['compile', '--dir', resDir, '-o', compiledRes]);
  run(aapt2Exe, [
    'link',
    '-o',
    baseApk,
    '-I',
    androidJar,
    '--manifest',
    path.join(androidDir, 'AndroidManifest.xml'),
    '-R',
    compiledRes,
    '--java',
    genDir,
    '--auto-add-overlay',
  ]);

  const googleReady = writeAuthConfig(genDir);
  console.log(googleReady ? 'Google sign-in: enabled in APK' : 'Google sign-in: disabled (missing credentials)');

  console.log('2/6 javac…');
  const javaFiles = walk(genDir, []).concat(walk(javaSrcDir, [])).filter((f) => f.endsWith('.java'));
  if (!javaFiles.length) throw new Error('لا توجد ملفات Java');
  const compileCp = [androidJar, ...libJars].join(path.delimiter);
  run(javacExe, ['-source', '8', '-target', '8', '-encoding', 'UTF-8', '-nowarn', '-classpath', compileCp, '-d', classesDir, ...javaFiles]);

  console.log('3/6 d8 (classes.dex)…');
  const classFiles = walk(classesDir, []).filter((f) => f.endsWith('.class'));
  run(javaExe, ['-cp', d8Jar, 'com.android.tools.r8.D8', '--release', '--lib', androidJar, '--min-api', '24', '--output', dexDir, ...classFiles, ...libJars]);
  const dexFile = path.join(dexDir, 'classes.dex');
  if (!fs.existsSync(dexFile)) throw new Error('لم يُنشأ classes.dex');

  console.log('4/6 تجميع APK…');
  const baseEntries = readZip(fs.readFileSync(baseApk));
  const entries = [];
  for (const e of baseEntries) {
    if (!e.name || e.name.endsWith('/')) continue;
    entries.push({ name: e.name, data: e.data, store: e.name === 'resources.arsc' });
  }
  entries.push({ name: 'classes.dex', data: fs.readFileSync(dexFile) });
  writeZip(entries, unsignedApk);

  console.log('5/6 zipalign + توقيع…');
  run(zipalignExe, ['-f', '-p', '4', unsignedApk, alignedApk]);
  try {
    fs.rmSync(outFile, { force: true });
  } catch {
    /* تجاهل */
  }
  const ksPass = fs.readFileSync(ksPassFile, 'utf8').trim();
  run(
    javaExe,
    [
      '-jar',
      apksignerJar,
      'sign',
      '--ks',
      ksFile,
      '--ks-key-alias',
      KS_ALIAS,
      '--ks-pass',
      'env:HERO_KS_PASS',
      '--key-pass',
      'env:HERO_KS_PASS',
      '--min-sdk-version',
      '24',
      '--out',
      outFile,
      alignedApk,
    ],
    { env: { ...process.env, HERO_KS_PASS: ksPass } }
  );

  console.log('6/6 التحقق من التوقيع…');
  run(javaExe, ['-jar', apksignerJar, 'verify', '--verbose', '--print-certs', outFile], { capture: true });

  const mb = (fs.statSync(outFile).size / 1024 / 1024).toFixed(2);
  console.log(`\n=== تم بناء تطبيق الهاتف ===\nالملف: ${outFile} (${mb} MB)`);
}

try {
  main();
} catch (err) {
  console.error('ANDROID BUILD ERROR:', (err && err.message) || err);
  process.exit(1);
}
