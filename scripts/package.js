const path = require('path');
const fs = require('fs');

function copyDir(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  }
}

async function main() {
  let packager;
  try {
    ({ packager } = require('@electron/packager'));
  } catch {
    console.error('ثبّت الاعتماديات أولاً: npm install');
    process.exit(1);
  }
  const root = path.join(__dirname, '..');
  const pkg = require(path.join(root, 'package.json'));
  const ver4 = `${pkg.version}.0`.split('.').slice(0, 4).join('.');
  const iconIco = path.join(root, 'assets', 'icon.ico');
  const tmpOut = path.join(root, `release-tmp-${Date.now()}`);
  const finalOut = path.join(root, 'release');
  try {
    fs.rmSync(tmpOut, { recursive: true, force: true });
  } catch {
    /* تجاهل */
  }
  const appPaths = await packager({
    dir: root,
    out: tmpOut,
    name: 'HeroCode',
    executableName: 'HeroCode',
    platform: 'win32',
    arch: process.arch === 'arm64' ? 'arm64' : 'x64',
    overwrite: true,
    asar: true,
    prune: true,
    appVersion: pkg.version,
    win32metadata: {
      CompanyName: 'Hero Code',
      FileDescription: 'Hero Code — وكيل برمجة عربي',
      ProductName: 'Hero Code',
      InternalName: 'HeroCode',
      OriginalFilename: 'HeroCode.exe',
      FileVersion: ver4,
      ProductVersion: ver4,
    },
    electronVersion: String(pkg.devDependencies.electron).replace(/[^0-9.]/g, ''),
    ignore: [
      /^\/dist($|\/)/,
      /^\/release($|\/)/,
      /^\/release-tmp[^/]*($|\/)/,
      /^\/scripts($|\/)/,
      /^\/android($|\/)/,
      /^\/bin($|\/)/,
      /^\/\.installer($|\/)/,
      /^\/node_modules\/(?!pdfjs-dist($|\/))/,
      /^\/node_modules\/pdfjs-dist\/(build|web|types|image_decoders)($|\/)/,
      /^\/node_modules\/pdfjs-dist\/legacy\/web($|\/)/,
      /^\/node_modules\/pdfjs-dist\/legacy\/build\/.*\.map$/,
      /^\/node_modules\/pdfjs-dist\/legacy\/build\/pdf\.sandbox[^/]*$/,
      /^\/node_modules\/pdfjs-dist\/legacy\/build\/pdf\.(worker\.)?min\.js$/,
      /^\/\.smoke($|\/)/,
      /^\/\.git($|\/)/,
      /^\/opencode-desktop-win-x64\.exe$/,
      /^\/README\.md$/,
    ],
    ...(fs.existsSync(iconIco) ? { icon: iconIco } : {}),
  });

  const built = appPaths[0];
  const folderName = path.basename(built);
  const target = path.join(finalOut, folderName);
  // إن كانت نسخة سابقة قيد التشغيل فقد يفشل الحذف؛ ننسخ فوق الملفات مباشرة كحل بديل
  try {
    fs.rmSync(target, { recursive: true, force: true });
  } catch {
    /* سنستبدل الملفات ملفاً ملفاً */
  }
  copyDir(built, target);

  const cloudflared = path.join(root, 'bin', 'cloudflared.exe');
  if (fs.existsSync(cloudflared)) {
    fs.mkdirSync(path.join(target, 'resources'), { recursive: true });
    fs.copyFileSync(cloudflared, path.join(target, 'resources', 'cloudflared.exe'));
    console.log('Bundled cloudflared:', path.join(target, 'resources', 'cloudflared.exe'));
  } else {
    console.warn('تنبيه: bin/cloudflared.exe غير موجود — ميزة الهاتف من أي مكان لن تعمل');
  }

  for (let i = 0; i < 5; i++) {
    try {
      fs.rmSync(tmpOut, { recursive: true, force: true });
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
  console.log('Packed to:', target);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
