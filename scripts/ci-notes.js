const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const ver = require(path.join(root, 'package.json')).version;
const msg = String(process.env.COMMIT_MSG || '')
  .split('\n')[0]
  .trim()
  .replace(/\s*\[skip ci\]\s*/gi, '');
const lines = [`تحديث تلقائي v${ver}`, '', 'ما الجديد:', `- ${msg || 'تحسينات عامة'}`];
fs.writeFileSync(path.join(root, '.release-notes.md'), lines.join('\n') + '\n', 'utf8');
console.log('notes for v' + ver + ': ' + (msg || '(default)'));
