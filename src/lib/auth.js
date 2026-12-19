const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const store = require('./store');
const config = require('./auth-config');

const ENDPOINTS = {
  auth: 'https://accounts.google.com/o/oauth2/v2/auth',
  token: 'https://oauth2.googleapis.com/token',
  userinfo: 'https://openidconnect.googleapis.com/v1/userinfo',
};

function endpoint(name) {
  return process.env[`HERO_TEST_${name.toUpperCase()}_URL`] || ENDPOINTS[name];
}

function openExternal(url) {
  const { shell } = require('electron');
  return shell.openExternal(url);
}

const SESSION_FILE = 'auth.json';
const LOGIN_TIMEOUT_MS = 5 * 60 * 1000;
let appVersion = '';

function setVersion(v) {
  appVersion = String(v || '');
}

function clientId() {
  return String(process.env.HERO_GOOGLE_CLIENT_ID || config.googleClientId || '').trim();
}

function clientSecret() {
  return String(process.env.HERO_GOOGLE_CLIENT_SECRET || config.googleClientSecret || '').trim();
}

function webhookUrl() {
  return String(process.env.HERO_AUTH_WEBHOOK || config.webhookUrl || '').trim();
}

function webhookKey() {
  return String(process.env.HERO_AUTH_KEY || config.webhookKey || '');
}

function adminEmail() {
  return String(config.adminEmail || '').trim().toLowerCase();
}

function isConfigured() {
  return Boolean(clientId());
}

function sessionPath() {
  return path.join(store.dataDir(), SESSION_FILE);
}

function readSession() {
  try {
    const s = JSON.parse(fs.readFileSync(sessionPath(), 'utf8'));
    if (!s || !s.email) return null;
    return s;
  } catch {
    return null;
  }
}

function writeSession(session) {
  try {
    fs.writeFileSync(sessionPath(), JSON.stringify(session, null, 2), 'utf8');
  } catch {
    /* لا نُفشل تسجيل الدخول إذا تعذّر الحفظ */
  }
}

function clearSession() {
  try {
    fs.unlinkSync(sessionPath());
  } catch {
    /* غير موجود */
  }
}

function roleFor(email) {
  return String(email || '').trim().toLowerCase() === adminEmail() ? 'admin' : 'user';
}

function getState() {
  const configured = isConfigured();
  return {
    configured,
    enforced: configured,
    adminEmail: config.adminEmail,
    session: readSession(),
  };
}

function b64url(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function escapeHtmlText(s) {
  return String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function callbackPage(ok, title, message) {
  const color = ok ? '#0a7a45' : '#b3261e';
  return `<!doctype html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>${escapeHtmlText(title)}</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#071412;color:#e9efe9;font-family:"Segoe UI","Tahoma",sans-serif}
  .card{max-width:420px;margin:20px;padding:34px 28px;border-radius:16px;background:#0a1a17;border:1px solid #1d3831;text-align:center;box-shadow:0 18px 60px rgba(0,20,16,.6)}
  .ic{width:54px;height:54px;border-radius:50%;margin:0 auto 16px;display:flex;align-items:center;justify-content:center;background:${color}22;color:${color};font-size:28px;font-weight:700;border:1px solid ${color}55}
  h1{font-size:19px;margin:0 0 8px}
  p{font-size:14px;line-height:1.7;color:#a2b7ae;margin:0}
</style></head>
<body><div class="card"><div class="ic">${ok ? '✓' : '!'}</div><h1>${escapeHtmlText(title)}</h1><p>${escapeHtmlText(message)}</p></div></body></html>`;
}

async function fetchWithTimeout(url, options, ms) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), ms || 15000);
  try {
    return await fetch(url, { ...(options || {}), signal: ac.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function postRegister(session, idToken) {
  const url = webhookUrl();
  if (!url) return { ok: false, skipped: true };
  try {
    const res = await fetchWithTimeout(
      url,
      {
        method: 'POST',
        redirect: 'follow',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          key: webhookKey(),
          action: 'register',
          email: session.email,
          name: session.name || '',
          sub: session.sub || '',
          version: appVersion,
          id_token: idToken || '',
          client_id: clientId(),
        }),
      },
      12000
    );
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok && data.ok !== false, data };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
}

async function fetchUsers(email) {
  const url = webhookUrl();
  if (!url) throw new Error('لم تُربط قائمة المستخدمين بعد');
  const u = new URL(url);
  u.searchParams.set('action', 'users');
  u.searchParams.set('key', webhookKey());
  u.searchParams.set('email', String(email || '').toLowerCase());
  const res = await fetchWithTimeout(u.toString(), { redirect: 'follow' }, 15000);
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false) throw new Error(data.error || 'تعذّر جلب قائمة المستخدمين');
  const users = Array.isArray(data.users) ? data.users : [];
  return { ok: true, users };
}

function login() {
  const cid = clientId();
  if (!cid) return Promise.reject(new Error('تسجيل الدخول عبر Google غير مفعّل في هذا الإصدار بعد'));

  const verifier = b64url(crypto.randomBytes(32));
  const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
  const stateToken = crypto.randomBytes(16).toString('hex');

  return new Promise((resolve, reject) => {
    let settled = false;
    let timer = null;
    let server = null;

    const finish = (err, session) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      try {
        server && server.close();
      } catch {
        /* ignore */
      }
      if (err) reject(err);
      else resolve(session);
    };

    server = http.createServer(async (req, res) => {
      try {
        const u = new URL(req.url, 'http://127.0.0.1');
        if (u.pathname !== '/callback') {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Not found');
          return;
        }
        const errParam = u.searchParams.get('error');
        if (errParam) {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(callbackPage(false, 'تم إلغاء تسجيل الدخول', 'لم يتم تسجيل الدخول. يمكنك إغلاق هذه الصفحة والعودة إلى Hero Code والمحاولة مجدداً.'));
          finish(new Error(errParam === 'access_denied' ? 'تم إلغاء تسجيل الدخول' : `فشل تسجيل الدخول: ${errParam}`));
          return;
        }
        if (u.searchParams.get('state') !== stateToken) {
          res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(callbackPage(false, 'طلب غير صالح', 'انتهت صلاحية جلسة تسجيل الدخول. حاول مرة أخرى من التطبيق.'));
          return;
        }
        const code = u.searchParams.get('code');
        if (!code) {
          res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(callbackPage(false, 'طلب غير مكتمل', 'لم يصل رمز التفويض. حاول مرة أخرى من التطبيق.'));
          return;
        }
        const redirectUri = `http://127.0.0.1:${server.address().port}/callback`;
        const tokenRes = await fetch(endpoint('token'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            code,
            client_id: cid,
            client_secret: clientSecret(),
            redirect_uri: redirectUri,
            grant_type: 'authorization_code',
            code_verifier: verifier,
          }).toString(),
        });
        const tokenData = await tokenRes.json().catch(() => ({}));
        if (!tokenRes.ok || !tokenData.access_token) {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(callbackPage(false, 'تعذّر إكمال تسجيل الدخول', tokenData.error_description || tokenData.error || 'رفض خادم Google الطلب.'));
          finish(new Error(tokenData.error_description || tokenData.error || 'تعذّر تبادل رمز الدخول مع Google'));
          return;
        }
        const infoRes = await fetch(endpoint('userinfo'), {
          headers: { Authorization: `Bearer ${tokenData.access_token}` },
        });
        const info = await infoRes.json().catch(() => ({}));
        if (!infoRes.ok || !info.email) {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(callbackPage(false, 'تعذّر قراءة الحساب', 'لم نتمكن من قراءة بيانات حساب Google. حاول مرة أخرى.'));
          finish(new Error('تعذّر قراءة بيانات حساب Google'));
          return;
        }
        if (info.email_verified === false) {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(callbackPage(false, 'البريد غير موثّق', 'يجب استخدام حساب Google بريده موثّق لتسجيل الدخول.'));
          finish(new Error('يجب استخدام حساب Google بريده موثّق'));
          return;
        }
        const email = String(info.email).trim();
        const session = {
          email,
          name: String(info.name || email.split('@')[0] || ''),
          sub: String(info.sub || ''),
          role: roleFor(email),
          signedInAt: Date.now(),
          version: appVersion,
        };
        writeSession(session);
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(callbackPage(true, 'تم تسجيل الدخول بنجاح', 'يمكنك إغلاق هذه الصفحة والعودة إلى تطبيق Hero Code.'));
        const reg = await postRegister(session, tokenData.id_token);
        finish(null, { ...getState(), registerNotified: Boolean(reg && reg.ok) });
      } catch (err) {
        try {
          if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(callbackPage(false, 'حدث خطأ', 'تعذّر إتمام تسجيل الدخول. عد إلى التطبيق وحاول مرة أخرى.'));
        } catch {
          /* ignore */
        }
        finish(err);
      }
    });

    server.on('error', (err) => finish(err));
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      const redirectUri = `http://127.0.0.1:${port}/callback`;
      const auth = new URL(endpoint('auth'));
      auth.searchParams.set('client_id', cid);
      auth.searchParams.set('redirect_uri', redirectUri);
      auth.searchParams.set('response_type', 'code');
      auth.searchParams.set('scope', 'openid email profile');
      auth.searchParams.set('code_challenge', challenge);
      auth.searchParams.set('code_challenge_method', 'S256');
      auth.searchParams.set('state', stateToken);
      auth.searchParams.set('prompt', 'select_account');
      openExternal(auth.toString()).catch((err) => finish(err));
    });

    timer = setTimeout(() => {
      finish(new Error('انتهت مهلة تسجيل الدخول — حاول مرة أخرى'));
    }, LOGIN_TIMEOUT_MS);
  });
}

function logout() {
  clearSession();
  return getState();
}

async function listUsers() {
  const session = readSession();
  if (!session) throw new Error('يجب تسجيل الدخول أولاً');
  if (session.role !== 'admin') throw new Error('قائمة المستخدمين متاحة لحساب الأدمن فقط');
  return fetchUsers(session.email);
}

module.exports = {
  setVersion,
  isConfigured,
  getState,
  login,
  logout,
  listUsers,
};
