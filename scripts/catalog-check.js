const fs = require('fs');
const os = require('os');
const path = require('path');
const { app } = require('electron');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'herocode-cat-'));
app.setPath('userData', tmp);
app.whenReady().then(async () => {
  const { getCatalog } = require('../src/lib/catalog');
  const store = require('../src/lib/store');
  const t0 = Date.now();
  try {
    const cat = await getCatalog(store.getSettings(), { refresh: true });
    console.log('elapsed_ms', Date.now() - t0);
    console.log('stats', JSON.stringify(cat.stats));
    const counts = {};
    for (const m of cat.models) counts[m.provider] = (counts[m.provider] || 0) + 1;
    console.log('byProvider', JSON.stringify(counts));
    for (const p of cat.providers) {
      if (p.modelCount) console.log(`  ${p.id} (${p.name}): ${p.modelCount} models, free=${p.freeModelCount}, configured=${p.configured}`);
    }
    console.log('sample free:');
    for (const m of cat.models.filter((m) => m.free).slice(0, 25)) {
      console.log(`  ${m.key} | ${m.name} | tools=${m.tools} ctx=${m.context || '-'} src=${m.source}`);
    }
    console.log('OpenCode Zen (external provider) free:');
    for (const m of cat.models.filter((m) => m.provider === 'opencode')) console.log(`  ${m.id} | ${m.name} | tools=${m.tools} reasoning=${m.reasoning} ctx=${m.context}`);
  } catch (e) {
    console.error('ERR', e);
  }
  app.exit(0);
});
