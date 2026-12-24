/* فحص حي: يشغّل الوكيل ببيانات المستخدم الفعلية بدون أي مفاتيح API (يعتمد على FreeLLMAPI المحلي) */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'herocode-live-'));
process.env.HERO_USERDATA = path.join(tmp, 'userdata');

const { app } = require('electron');
const store = require('../src/lib/store');
const { getCatalog } = require('../src/lib/catalog');
const { runAgent } = require('../src/lib/agent');
const { rankModels } = require('../src/lib/router');
const { transcribe } = require('../src/lib/speech');
const { readAttachments } = require('../src/lib/attach');

/* صورة «خط يد» وهمية لفاتورة عربية — لاختبار القراءة والتحويل إلى Excel */
function makeHandwritingPng(outPng) {
  const ps = [
    "Add-Type -AssemblyName System.Drawing",
    "$bmp = New-Object System.Drawing.Bitmap 980, 700",
    "$g = [System.Drawing.Graphics]::FromImage($bmp)",
    "$g.Clear([System.Drawing.Color]::White)",
    "$font = New-Object System.Drawing.Font('Segoe Script', 22, [System.Drawing.FontStyle]::Regular)",
    "$brush = [System.Drawing.Brushes]::Black",
    "$lines = @('فاتورة محل النور', 'التاريخ 12/05/2026   رقم 4821', 'خبز 3 x 1500 = 4500', 'حليب 2 x 2500 = 5000', 'سكر 1 x 3000 = 3000', 'المجموع 12500')",
    "$y = 40",
    "foreach ($l in $lines) { $g.DrawString($l, $font, $brush, 40, $y); $y += 100 }",
    `$bmp.Save('${outPng.replace(/'/g, "''")}', [System.Drawing.Imaging.ImageFormat]::Png)`,
    "$g.Dispose(); $bmp.Dispose()",
  ].join('\n');
  const r = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', ps], { stdio: 'inherit' });
  return r.status === 0 && fs.existsSync(outPng);
}

async function run(history, label, settings, opts = {}) {
  const events = [];
  const out = await runAgent({
    sessionId: 'live-' + label,
    history,
    modelKey: null,
    workspace: settings.workspace || null,
    settings,
    emit: (ev) => {
      if (ev.type !== 'text-delta' && ev.type !== 'reasoning-delta') events.push(ev);
    },
    askApproval: async () => Boolean(opts.approve),
    signal: new AbortController().signal,
    autoRoute: true,
    autoFailover: true,
  });
  const last = [...out.messages].reverse().find((m) => m.role === 'assistant' && String(m.content || '').trim());
  console.log(`\n[${label}] stop=${out.stopReason} model=${out.model && out.model.key}`);
  for (const ev of events) console.log(`  event ${ev.type}: ${JSON.stringify(ev).slice(0, 220)}`);
  console.log(`  reply: ${String((last && last.content) || '(فارغ)').replace(/\s+/g, ' ').slice(0, 220)}`);
  return out;
}

app.whenReady().then(async () => {
  const base = store.getSettings();
  const settings = { ...base, apiKeys: {}, model: null, workspace: null, customProviders: [] };
  const cat = await getCatalog(settings);
  const fl = cat.providers.find((p) => p.id === 'freellmapi');
  console.log('catalog stats:', JSON.stringify(cat.stats));
  console.log('freellmapi provider:', JSON.stringify({ configured: fl.configured, models: fl.modelCount, needsKey: fl.needsKey }));

  const chat = await rankModels(settings, { history: [{ role: 'user', content: 'صباح الخير' }] });
  console.log('\nchat task ->', chat.task.kind, '| top5:', chat.ranked.slice(0, 5).map((c) => `${c.key}(${c.score.toFixed(1)})`).join(', '));
  const code = await rankModels(settings, { history: [{ role: 'user', content: 'أضف دالة في ملف utils.js تحسب مجموع الأرقام واكتب لها اختبارات' }] });
  console.log('code task ->', code.task.kind, '| top5:', code.ranked.slice(0, 5).map((c) => `${c.key}(${c.score.toFixed(1)})`).join(', '));
  for (const tier of ['efficient', 'fast', 'ultimate']) {
    const r = await rankModels({ ...settings, routeTier: tier }, { history: [{ role: 'user', content: 'أضف دالة في ملف utils.js' }] });
    console.log(`tier ${tier} -> top3:`, r.ranked.slice(0, 3).map((c) => `${c.key}(${c.score.toFixed(1)})`).join(', '));
  }

  await run([{ role: 'user', content: 'صباح الخير! ما اسمك؟ أجب بجملة واحدة قصيرة.' }], 'greeting', settings);
  await run([{ role: 'user', content: 'اكتب دالة جافاسكربت تحسب الأعداد الأولية حتى n، ثم اشرحها بسطر واحد.' }], 'code', settings);
  await run(
    [
      {
        role: 'user',
        content: 'لخّص الملف المرفق بجملة واحدة.\n\n--- ملف مرفق: notes.txt ---\nالرمز السري للمشروع هو BANANA-42.\n--- نهاية الملف ---',
        display: 'لخّص الملف المرفق',
        files: [{ name: 'notes.txt', kind: 'text', sizeLabel: '40B' }],
      },
    ],
    'attach',
    settings
  );

  try {
    const res = await transcribe({ audio: Buffer.from([1, 2, 3, 4, 5, 6]), mime: 'audio/webm', settings });
    console.log('\ntranscribe (بيانات صوتية وهمية):', JSON.stringify(res).slice(0, 160));
  } catch (err) {
    console.log('\ntranscribe error:', String(err.message).slice(0, 260));
  }

  // قراءة فاتورة مكتوبة بخط اليد وتحويلها إلى ملف Excel حقيقي
  const outDir = path.join(tmp, 'out');
  fs.mkdirSync(outDir, { recursive: true });
  const png = path.join(outDir, 'invoice-photo.png');
  const made = makeHandwritingPng(png);
  console.log('\nhandwriting png generated:', made, made ? fs.statSync(png).size + ' bytes' : '');
  if (made) {
    const [att] = await readAttachments([png], outDir);
    const visionRank = await rankModels(settings, {
      history: [{ role: 'user', content: 'حوّل هذه الفاتورة إلى Excel', attachments: [att] }],
    });
    console.log('invoice task ->', visionRank.task.kind, '| vision top5:', visionRank.ranked.filter((c) => c.vision).slice(0, 5).map((c) => `${c.key}(${c.score.toFixed(1)})`).join(', '));
    const inv = await run(
      [
        {
          role: 'user',
          content: 'حوّل هذه الفاتورة إلى ملف Excel باسم invoice.xlsx بهذه الأعمدة: الصنف، الكمية، السعر، الإجمالي',
          display: 'حوّل صورة الفاتورة إلى Excel',
          files: [{ name: att.name, kind: 'image', sizeLabel: att.sizeLabel }],
          attachments: [att],
        },
      ],
      'invoice',
      { ...settings, workspace: outDir },
      { approve: true }
    );
    const xlsx = path.join(outDir, 'invoice.xlsx');
    const tools = inv.messages.filter((m) => m.role === 'tool').map((m) => String(m.content).slice(0, 160));
    console.log('  tool results:', JSON.stringify(tools, null, 1));
    console.log('  invoice.xlsx exists:', fs.existsSync(xlsx), fs.existsSync(xlsx) ? fs.statSync(xlsx).size + ' bytes' : '', '→', xlsx);
  }

  app.exit(0);
});
