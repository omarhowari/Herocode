// يكتب src/lib/auth-config.js وقت البناء في CI من أسرار GitHub
const fs = require('fs');
const path = require('path');

const values = {
  adminEmail: 'amarhore.1991@gmail.com',
  googleClientId: process.env.HERO_GOOGLE_CLIENT_ID || '',
  googleClientSecret: process.env.HERO_GOOGLE_CLIENT_SECRET || '',
  webhookUrl: process.env.HERO_AUTH_WEBHOOK || '',
  webhookKey: process.env.HERO_AUTH_KEY || '',
};

const required = ['googleClientId', 'googleClientSecret', 'webhookUrl', 'webhookKey'];
const missing = required.filter((k) => !values[k]);
if (missing.length) {
  console.error('Missing build-time auth secrets:', missing.join(', '));
  process.exit(1);
}

const out = path.join(__dirname, '..', 'src', 'lib', 'auth-config.js');
fs.writeFileSync(out, 'module.exports = ' + JSON.stringify(values, null, 2) + ';\n', 'utf8');
console.log('auth-config.js written from build secrets');
