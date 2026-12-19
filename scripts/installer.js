/* بناء ملف تثبيت Windows (NSIS): HeroCode-Setup-vX.Y.Z-x64.exe
   يتطلب مجلد البناء release/HeroCode-win32-x64 (يُبنى تلقائياً عبر npm run package) و NSIS 3 مثبتاً.
   يضمّن معه أيضاً بوابة FreeLLMAPI المحلية (إن وُجدت في %LOCALAPPDATA%\Programs\freellmapi-desktop
   أو عبر FREELMAPI_DIR) حتى تعمل النماذج المجانية على جهاز جديد بدون أي إعداد.
   الاستخدام: node scripts/installer.js [--skip-build] */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.join(__dirname, '..');
const pkg = require(path.join(root, 'package.json'));
const releaseDir = path.join(root, 'release');
const appDir = path.join(releaseDir, 'HeroCode-win32-x64');
const icon = path.join(root, 'assets', 'icon.ico');
const outFile = path.join(releaseDir, `HeroCode-Setup-v${pkg.version}-x64.exe`);

const MAKENSIS_CANDIDATES = [
  process.env.MAKENSIS,
  'C:\\Program Files (x86)\\NSIS\\makensis.exe',
  'C:\\Program Files\\NSIS\\makensis.exe',
  'makensis',
].filter(Boolean);

function findMakensis() {
  for (const c of MAKENSIS_CANDIDATES) {
    if (c === 'makensis') {
      const r = spawnSync('makensis', ['/VERSION'], { encoding: 'utf8' });
      if (r.status === 0) return c;
    } else if (fs.existsSync(c)) {
      return c;
    }
  }
  return null;
}

function findGatewaySrc() {
  const candidates = [
    process.env.FREELMAPI_DIR,
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Programs', 'freellmapi-desktop') : null,
  ].filter(Boolean);
  for (const c of candidates) {
    try {
      if (fs.existsSync(path.join(c, 'FreeLLMAPI.exe')) && fs.existsSync(path.join(c, 'resources', 'app.asar'))) return c;
    } catch {
      /* تجاهل */
    }
  }
  return null;
}

function dirSizeKb(dir) {
  let n = 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) n += dirSizeKb(p);
    else n += fs.statSync(p).size;
  }
  return Math.round(n / 1024);
}

function nsiScript(estimatedKb) {
  return `\uFEFFUnicode True
!include "MUI2.nsh"

!define APPNAME "Hero Code"
!define APPEXE "HeroCode.exe"
!define REGKEY "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\HeroCode"

Name "\${APPNAME} \${APPVER}"
OutFile "\${OUTFILE}"
InstallDir "$LOCALAPPDATA\\Programs\\HeroCode"
InstallDirRegKey HKCU "Software\\HeroCode" "InstallDir"
RequestExecutionLevel user
SetCompressor /SOLID lzma
ShowInstDetails show
ShowUnInstDetails show

VIProductVersion "\${APPVER}.0"
VIAddVersionKey "ProductName" "\${APPNAME}"
VIAddVersionKey "FileDescription" "\${APPNAME} Installer"
VIAddVersionKey "FileVersion" "\${APPVER}.0"
VIAddVersionKey "ProductVersion" "\${APPVER}"
VIAddVersionKey "LegalCopyright" "\${APPNAME}"

!define MUI_ICON "\${ICON}"
!define MUI_UNICON "\${ICON}"
!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_RUN "$INSTDIR\\\${APPEXE}"
!define MUI_FINISHPAGE_RUN_TEXT "تشغيل Hero Code الآن"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "Arabic"
!insertmacro MUI_LANGUAGE "English"

Section "Hero Code" Main
  SectionIn RO
  ; نسخة قديمة مثبتة → أغلق التطبيق والبوابة قبل استبدال الملفات
  IfFileExists "$INSTDIR\\\${APPEXE}" 0 heroKillDone
    nsExec::ExecToLog 'taskkill /F /IM \${APPEXE} /T'
    !ifdef FREESTAGE
    nsExec::ExecToLog 'taskkill /F /IM FreeLLMAPI.exe /T'
    !endif
    Sleep 800
  heroKillDone:

  SetOutPath "$INSTDIR"
  SetOverwrite on
  File /r "\${STAGE}\\*"
  WriteUninstaller "$INSTDIR\\Uninstall.exe"

!ifdef FREESTAGE
  ; بوابة FreeLLMAPI المحلية للنماذج المجانية — تعمل تلقائياً بدون أي إعداد
  SetOutPath "$INSTDIR\\freellmapi"
  File /r "\${FREESTAGE}\\*"
  WriteRegStr HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Run" "FreeLLMAPI" '"$INSTDIR\\freellmapi\\FreeLLMAPI.exe"'
  IfFileExists "$APPDATA\\FreeLLMAPI\\config.json" gwCfgDone
    CreateDirectory "$APPDATA\\FreeLLMAPI"
    FileOpen $0 "$APPDATA\\FreeLLMAPI\\config.json" w
    FileWrite $0 '{"launchDashboardShown": true}'
    FileClose $0
  gwCfgDone:
!endif

  CreateDirectory "$SMPROGRAMS\\Hero Code"
  CreateShortcut "$SMPROGRAMS\\Hero Code\\Hero Code.lnk" "$INSTDIR\\\${APPEXE}" "" "$INSTDIR\\\${APPEXE}" 0
  CreateShortcut "$SMPROGRAMS\\Hero Code\\Uninstall Hero Code.lnk" "$INSTDIR\\Uninstall.exe"
  CreateShortcut "$DESKTOP\\Hero Code.lnk" "$INSTDIR\\\${APPEXE}" "" "$INSTDIR\\\${APPEXE}" 0

  WriteRegStr HKCU "Software\\HeroCode" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "\${REGKEY}" "DisplayName" "\${APPNAME}"
  WriteRegStr HKCU "\${REGKEY}" "DisplayVersion" "\${APPVER}"
  WriteRegStr HKCU "\${REGKEY}" "Publisher" "\${APPNAME}"
  WriteRegStr HKCU "\${REGKEY}" "DisplayIcon" "$INSTDIR\\\${APPEXE},0"
  WriteRegStr HKCU "\${REGKEY}" "UninstallString" '"$INSTDIR\\Uninstall.exe"'
  WriteRegStr HKCU "\${REGKEY}" "QuietUninstallString" '"$INSTDIR\\Uninstall.exe" /S'
  WriteRegStr HKCU "\${REGKEY}" "InstallLocation" "$INSTDIR"
  WriteRegDWORD HKCU "\${REGKEY}" "NoModify" 1
  WriteRegDWORD HKCU "\${REGKEY}" "NoRepair" 1
  WriteRegDWORD HKCU "\${REGKEY}" "EstimatedSize" \${ESTIMATED_KB}
SectionEnd

Section "Uninstall"
  nsExec::ExecToLog 'taskkill /F /IM \${APPEXE} /T'
  !ifdef FREESTAGE
  nsExec::ExecToLog 'taskkill /F /IM FreeLLMAPI.exe /T'
  !endif
  Sleep 600
  ReadRegStr $0 HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Run" "FreeLLMAPI"
  StrCmp $0 '"$INSTDIR\\freellmapi\\FreeLLMAPI.exe"' 0 +2
    DeleteRegValue HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Run" "FreeLLMAPI"
  Delete "$DESKTOP\\Hero Code.lnk"
  RMDir /r "$SMPROGRAMS\\Hero Code"
  RMDir /r /REBOOTOK "$INSTDIR"
  DeleteRegKey HKCU "\${REGKEY}"
  DeleteRegKey HKCU "Software\\HeroCode"
SectionEnd
`;
}

function main() {
  const skipBuild = process.argv.includes('--skip-build');
  const makensis = findMakensis();
  if (!makensis) {
    console.error('NSIS غير مثبت. نزّله من https://nsis.sourceforge.io ثم أعد المحاولة (أو اضبط متغير البيئة MAKENSIS).');
    process.exit(1);
  }
  if (!fs.existsSync(icon)) {
    console.error('أيقونة التثبيت مفقودة: assets/icon.ico — شغّل node scripts/make-icon.js');
    process.exit(1);
  }

  if (!skipBuild || !fs.existsSync(path.join(appDir, 'HeroCode.exe'))) {
    console.log('1/3 بناء النسخة المحمولة…');
    const r = spawnSync(process.execPath, [path.join(__dirname, 'package.js')], { stdio: 'inherit', cwd: root });
    if (r.status !== 0) throw new Error('فشل البناء (package.js)');
  } else {
    console.log('1/3 استخدام البناء الموجود في release/HeroCode-win32-x64');
  }
  if (!fs.existsSync(path.join(appDir, 'HeroCode.exe'))) throw new Error('لم يُعثر على HeroCode.exe داخل release/HeroCode-win32-x64');

  const gatewaySrc = findGatewaySrc();
  if (gatewaySrc) console.log(`    البوابة المجانية FreeLLMAPI مضمّنة من: ${gatewaySrc}`);
  else console.log('    تنبيه: لم يُعثر على FreeLLMAPI — سيُبنى المثبّت بدون البوابة المجانية.');

  console.log('2/3 كتابة سكربت NSIS…');
  const scriptDir = path.join(root, '.installer');
  fs.mkdirSync(scriptDir, { recursive: true });
  const nsiPath = path.join(scriptDir, 'HeroCode.nsi');
  const estimatedKb = dirSizeKb(appDir) + (gatewaySrc ? dirSizeKb(gatewaySrc) : 0);
  fs.writeFileSync(nsiPath, nsiScript(estimatedKb), 'utf8');

  console.log('3/3 ضغط وبناء ملف التثبيت…');
  try {
    fs.rmSync(outFile, { force: true });
  } catch {
    /* تجاهل */
  }
  const defines = [
    '/V2',
    `/DAPPVER=${pkg.version}`,
    `/DESTIMATED_KB=${estimatedKb}`,
    `/DSTAGE=${appDir}`,
    `/DOUTFILE=${outFile}`,
    `/DICON=${icon}`,
  ];
  if (gatewaySrc) defines.push(`/DFREESTAGE=${gatewaySrc}`);
  defines.push(nsiPath);
  const r = spawnSync(makensis, defines, { stdio: 'inherit', cwd: root });
  if (r.status !== 0 || !fs.existsSync(outFile)) throw new Error('فشل بناء ملف التثبيت (makensis)');

  console.log(`\n=== تم بناء ملف التثبيت ===\nالملف: ${outFile} (${(fs.statSync(outFile).size / 1024 / 1024).toFixed(1)} MB)\nالتثبيت لكل مستخدم في: %LOCALAPPDATA%\\Programs\\HeroCode`);
}

try {
  main();
} catch (err) {
  console.error('INSTALLER ERROR:', (err && err.message) || err);
  process.exit(1);
}
