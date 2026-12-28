/* خادم الهاتف (التحكم عن بُعد): حساب واحد + جلسات مشتركة مع سطح المكتب.
   يعمل على 127.0.0.1 فقط ويُعرَض للإنترنت عبر نفق Cloudflare، والتنفيذ يبقى على هذا الكمبيوتر. */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const permissions = require('./permissions');
const authConfig = require('./auth-config');
const { readAttachments, buildUserMessage, MAX_FILES } = require('./attach');

const PORT = 31417;
const MAX_BODY = 1024 * 1024;
const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;
const TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const PAIR_TTL_MS = 5 * 60 * 1000;
const MOBILE_DIR = path.join(__dirname, '..', 'mobile');
const SESSION_ID_RE = /^[A-Za-z0-9_-]{1,80}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const RELAY_BASE = 'https://ntfy.sh';
const RELAY_PREFIX = 'herocode-';
const RELAY_REPUBLISH_MS = 3 * 60 * 60 * 1000;
const RELAY_RETRY_MS = 10 * 60 * 1000;

function normalizeEmail(email) {
  const e = String(email || '').trim().toLowerCase();
  return EMAIL_RE.test(e) && e.length <= 254 ? e : '';
}

function googleClientId() {
  return String(process.env.HERO_GOOGLE_CLIENT_ID || authConfig.googleClientId || '').trim();
}

function googleClientSecret() {
  return String(process.env.HERO_GOOGLE_CLIENT_SECRET || authConfig.googleClientSecret || '').trim();
}

function googleConfigured() {
  return Boolean(googleClientId() && googleClientSecret());
}

function tokenInfoUrl(idToken) {
  const base = process.env.HERO_TEST_TOKENINFO_URL || 'https://oauth2.googleapis.com/tokeninfo';
  const u = new URL(base);
  u.searchParams.set('id_token', idToken);
  return u.toString();
}

function googleTokenEndpoint() {
  return process.env.HERO_TEST_GOOGLE_TOKEN_URL || 'https://oauth2.googleapis.com/token';
}

// تبادل رمز التفويض مع Google من الكمبيوتر (الهاتف قد يفشل في الوصول إلى oauth2.googleapis.com)
async function exchangeGoogleCodeForTokens({ code, redirectUri, codeVerifier }) {
  const cid = googleClientId();
  const secret = googleClientSecret();
  if (!cid || !secret) return { error: 'تسجيل الدخول بحساب Google غير مفعّل على الكمبيوتر', code: 400 };
  const redirect = String(redirectUri || '');
  if (!/^http:\/\/127\.0\.0\.1:\d{1,5}\/callback$/.test(redirect)) {
    return { error: 'طلب تسجيل دخول غير صالح', code: 400 };
  }
  const c = String(code || '').trim();
  const v = String(codeVerifier || '').trim();
  if (!c || c.length > 4000 || v.length < 20 || v.length > 300) {
    return { error: 'طلب تسجيل دخول غير صالح', code: 400 };
  }
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 15000);
  try {
    const res = await fetch(googleTokenEndpoint(), {
      method: 'POST',
      signal: ac.signal,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code: c,
        client_id: cid,
        client_secret: secret,
        redirect_uri: redirect,
        grant_type: 'authorization_code',
        code_verifier: v,
      }).toString(),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.id_token) {
      const desc = data.error_description || data.error || 'رفض خادم Google الطلب';
      return { error: `فشل تسجيل الدخول مع Google: ${desc}`, code: 400 };
    }
    return { idToken: String(data.id_token) };
  } catch {
    return { error: 'تعذّر الاتصال بخادم Google من الكمبيوتر — تحقق من الإنترنت', code: 502 };
  } finally {
    clearTimeout(timer);
  }
}

function sha256(s) {
  return crypto.createHash('sha256').update(String(s)).digest('hex');
}

// قناة اكتشاف عامة مشتقة من البريد: الهاتف يعرف بريده فيستنتج نفس القناة ويجد رابط الكمبيوتر
function relayTopicForEmail(email) {
  const e = normalizeEmail(email);
  if (!e) return '';
  return RELAY_PREFIX + sha256('herocode-link-v1|' + e).slice(0, 40);
}

function scryptHash(password, saltHex) {
  return crypto.scryptSync(String(password), Buffer.from(saltHex, 'hex'), 64, { N: 16384, r: 8, p: 1 }).toString('hex');
}

function safeEqualHex(a, b) {
  const ba = Buffer.from(String(a || ''), 'hex');
  const bb = Buffer.from(String(b || ''), 'hex');
  if (!ba.length || ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function findCloudflared() {
  const cands = [
    process.env.HERO_CLOUDFLARED,
    process.resourcesPath ? path.join(process.resourcesPath, 'cloudflared.exe') : null,
    path.join(__dirname, '..', '..', 'bin', 'cloudflared.exe'),
    path.join(path.dirname(process.execPath), 'cloudflared.exe'),
  ].filter(Boolean);
  for (const c of cands) {
    try {
      if (fs.existsSync(c)) return c;
    } catch {
      /* تجاهل */
    }
  }
  return null;
}

function trimText(s, max) {
  const str = String(s || '');
  return str.length > max ? str.slice(0, max) + '\n… (مقتطع)' : str;
}

function sanitizeStep(m) {
  if (!m || typeof m !== 'object') return m;
  if (m.role === 'tool') return { role: 'tool', tool_call_id: m.tool_call_id, content: trimText(m.content, 1200) };
  const out = { role: m.role || 'assistant', content: trimText(m.content, 24000) };
  if (m.reasoning) out.reasoning = trimText(m.reasoning, 4000);
  if (m.model) out.model = m.model;
  if (Array.isArray(m.tool_calls)) out.tool_calls = m.tool_calls.map((tc) => ({ id: tc.id, function: { name: String((tc.function && tc.function.name) || '') } }));
  return out;
}

function newLive() {
  return {
    running: true,
    startedAt: Date.now(),
    text: '',
    reasoning: '',
    steps: [],
    tools: {},
    approval: null,
    resolved: [],
    notices: [],
    errors: [],
    activeModel: null,
    taskKind: null,
    done: null,
  };
}

function createRemote({ dataDir, version, store, startRun, stopRun, resolveApproval, isRunning, onSessionsChange, getCatalog, getEmail, processAttachmentFiles, port = PORT }) {
  const notifySessions = () => {
    try {
      if (typeof onSessionsChange === "function") onSessionsChange();
    } catch {
      /* تجاهل */
    }
  };
  const accountFile = path.join(dataDir, 'remote-account.json');
  const infoFile = path.join(dataDir, 'remote-info.json');
  const failLock = { count: 0, until: 0 };
  const live = new Map();
  const pending = new Map(); // sessionId -> { steer: [], queue: [] }
  const uploads = new Map(); // sessionId -> Map(uploadId -> attachment)
  const saveWaiters = new Map(); // sessionId -> timer for desktop-saved sessions
  let server = null;
  let serverError = '';
  const tunnel = { proc: null, url: '', status: 'off', error: '', stopping: false, timer: null };
  const relay = { lastUrl: '', lastEmail: '', lastPublishAt: 0, status: 'off', error: '', timer: null, inflight: false };
  const pairings = new Map();

  /* ----------------------------- الحساب ----------------------------- */

  function readAccount() {
    try {
      const acc = JSON.parse(fs.readFileSync(accountFile, 'utf8'));
      if (!acc || !acc.username || !acc.salt || !acc.hash) return null;
      if (!Array.isArray(acc.tokens)) acc.tokens = [];
      return acc;
    } catch {
      return null;
    }
  }

  function writeAccount(acc) {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(accountFile, JSON.stringify(acc, null, 2), { encoding: 'utf8', mode: 0o600 });
  }

  function setupAccount(username, password, email) {
    const prev = readAccount();
    const linkEmail = normalizeEmail(email) || normalizeEmail(username) || (prev && prev.email) || '';
    const rawUser = String(username || '').trim();
    const u = rawUser || linkEmail;
    const p = String(password || '');
    if (!u) throw new Error('البريد الإلكتروني مطلوب لربط حساب الهاتف');
    if (u.length < 2 || u.length > 254) throw new Error('اسم المستخدم أو البريد الإلكتروني غير صالح');
    if (u.includes('@') && !EMAIL_RE.test(u)) throw new Error('صيغة البريد الإلكتروني غير صحيحة');
    if (p.length < 6) throw new Error('كلمة المرور يجب أن تكون 6 أحرف على الأقل');
    if (p.length > 128) throw new Error('كلمة المرور طويلة جداً');
    const salt = crypto.randomBytes(16).toString('hex');
    writeAccount({
      username: u,
      email: linkEmail,
      salt,
      hash: scryptHash(p, salt),
      createdAt: prev ? prev.createdAt : Date.now(),
      updatedAt: Date.now(),
      tokens: [],
    });
    failLock.count = 0;
    failLock.until = 0;
    if (!tunnel.proc) startTunnel();
    return status();
  }

  // إنشاء حساب الهاتف تلقائياً بمجرد تسجيل الدخول على الكمبيوتر بحساب Google
  function ensureEmailAccount(email) {
    const em = normalizeEmail(email);
    if (!em) return status();
    let acc = readAccount();
    if (!acc) {
      const salt = crypto.randomBytes(16).toString('hex');
      acc = {
        username: em,
        email: em,
        salt,
        hash: scryptHash(crypto.randomBytes(32).toString('hex'), salt),
        createdAt: Date.now(),
        updatedAt: Date.now(),
        tokens: [],
      };
      writeAccount(acc);
      failLock.count = 0;
      failLock.until = 0;
    } else {
      const prevEmail = normalizeEmail(acc.email);
      if (prevEmail !== em) {
        acc.email = em;
        if (prevEmail && prevEmail !== em) acc.tokens = [];
        acc.updatedAt = Date.now();
        writeAccount(acc);
        if (relay.lastEmail !== em) {
          relay.lastEmail = '';
          relay.lastUrl = '';
          relay.lastPublishAt = 0;
        }
      }
    }
    if (server && server.listening && !tunnel.proc && !tunnel.timer) startTunnel();
    if (tunnel.status === 'online') Promise.resolve(triggerRelayPublish()).catch(() => {});
    return status();
  }

  function prunePairings() {
    const now = Date.now();
    for (const [code, entry] of pairings) {
      if (!entry || entry.expiresAt <= now) pairings.delete(code);
    }
  }

  function createPairing() {
    prunePairings();
    if (typeof getEmail === 'function') {
      try {
        linkEmailAddress(getEmail());
      } catch {
        /* تجاهل */
      }
    }
    const acc = readAccount();
    if (!acc) return { ok: false, error: 'سجّل الدخول بحساب Google على الكمبيوتر أولاً' };
    if (!tunnel.url || tunnel.status !== 'online') {
      return { ok: false, error: 'الرابط الآمن غير جاهز بعد — انتظر ثوانٍ ثم أعد المحاولة' };
    }
    let code = '';
    do {
      code = crypto.randomBytes(16).toString('hex');
    } while (pairings.has(code));
    const expiresAt = Date.now() + PAIR_TTL_MS;
    pairings.set(code, { expiresAt, email: normalizeEmail(acc.email) });
    if (pairings.size > 30) {
      const ordered = [...pairings.entries()].sort((a, b) => a[1].expiresAt - b[1].expiresAt);
      while (pairings.size > 20) pairings.delete(ordered.shift()[0]);
    }
    return {
      ok: true,
      code,
      url: tunnel.url,
      email: acc.email || '',
      expiresAt,
      qr: tunnel.url + '/pair/' + code,
    };
  }

  function claimPairing(rawCode) {
    prunePairings();
    const code = String(rawCode || '').trim().toLowerCase();
    if (!/^[a-f0-9]{32}$/.test(code)) return { error: 'رمز الربط غير صالح', code: 400 };
    const entry = pairings.get(code);
    if (!entry) {
      return { error: 'انتهت صلاحية رمز الربط أو تم استخدامه — أنشئ رمز QR جديداً من الكمبيوتر', code: 410 };
    }
    pairings.delete(code);
    if (typeof getEmail === 'function') {
      try {
        linkEmailAddress(getEmail());
      } catch {
        /* تجاهل */
      }
    }
    const acc = readAccount();
    if (!acc) return { error: 'فعّل الهاتف من إعدادات الكمبيوتر أولاً', code: 400 };
    const currentEmail = normalizeEmail(acc.email);
    if (entry.email && currentEmail && entry.email !== currentEmail) {
      return { error: 'تغيّر الحساب على الكمبيوتر — أنشئ رمز QR جديداً', code: 409 };
    }
    acc.updatedAt = Date.now();
    const r = issueToken(acc);
    if (!tunnel.proc) startTunnel();
    return r;
  }

  function htmlEscape(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function servePairPage(res, code) {
    prunePairings();
    const entry = /^[a-f0-9]{32}$/.test(code) ? pairings.get(code) : null;
    const active = Boolean(entry && entry.expiresAt > Date.now());
    const base = tunnel.url || '';
    const deep = active && base
      ? 'herocod://pair?url=' + encodeURIComponent(base) + '&code=' + encodeURIComponent(code)
      : '';
    const body = active
      ? `<div class="logo">Hero Code</div>
         <h1>ربط الهاتف بالكمبيوتر</h1>
         <p>افتح تطبيق <b>Hero Code</b> على الهاتف، اضغط <b>«ربط بالباركود»</b> ثم امسح رمز QR من شاشة الكمبيوتر.</p>
         <p>إذا فتحت هذه الصفحة من كاميرا الهاتف مباشرةً اضغط الزر التالي لفتح التطبيق وربطه تلقائياً:</p>
         <a class="btn" href="${htmlEscape(deep)}">فتح تطبيق Hero Code والربط</a>
         <p class="hint">الرمز صالح لخمس دقائق ولمرة واحدة فقط.</p>`
      : `<div class="logo">Hero Code</div>
         <h1>انتهت صلاحية الرمز</h1>
         <p>أنشئ رمز QR جديداً من الكمبيوتر: الإعدادات ← الهاتف (التحكم عن بُعد)، ثم امسحه من التطبيق.</p>`;
    const html = `<!doctype html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>ربط Hero Code</title>
<style>
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#071412;color:#e9efe9;font-family:system-ui,"Segoe UI",Tahoma,sans-serif;padding:24px}
main{max-width:420px;background:#0d1f1b;border:1px solid #1f3b34;border-radius:18px;padding:26px;text-align:center}
.logo{color:#35b06a;font-weight:800;font-size:22px;margin-bottom:8px}
h1{font-size:20px;margin:8px 0 14px}
p{color:#a2b7ae;line-height:1.8;font-size:15px;margin:10px 0}
.btn{display:inline-block;margin:14px 0 6px;padding:13px 20px;border-radius:12px;background:#35b06a;color:#06110e;font-weight:800;text-decoration:none}
.hint{font-size:13px;opacity:.8}
</style></head><body><main>${body}</main></body></html>`;
    const buf = Buffer.from(html, 'utf8');
    res.writeHead(active ? 200 : 410, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Length': buf.length,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    });
    res.end(buf);
  }

  function linkEmailAddress(email) {
    const linkEmail = normalizeEmail(email);
    if (!linkEmail) return;
    const acc = readAccount();
    if (!acc || acc.email === linkEmail) return;
    acc.email = linkEmail;
    writeAccount(acc);
  }

  function logoutAll() {
    const acc = readAccount();
    if (!acc) return status();
    acc.tokens = [];
    writeAccount(acc);
    return status();
  }

  function login(username, password) {
    const acc = readAccount();
    if (!acc) return { error: 'لم يُنشأ حساب بعد على الكمبيوتر — أنشئه من Hero Code ← الإعدادات ← الهاتف', code: 400 };
    const now = Date.now();
    if (failLock.until > now) return { error: 'محاولات كثيرة غير صحيحة — حاول بعد 5 دقائق', code: 429 };
    const ident = String(username || '').trim().toLowerCase();
    const okUser = ident === acc.username.toLowerCase() || Boolean(acc.email && ident === String(acc.email).toLowerCase());
    const okPass = safeEqualHex(scryptHash(String(password || ''), acc.salt), acc.hash);
    if (!okUser || !okPass) {
      failLock.count++;
      if (failLock.count >= 8) {
        failLock.until = now + 5 * 60 * 1000;
        failLock.count = 0;
      }
      return { error: 'البريد الإلكتروني أو كلمة المرور غير صحيحة', code: 401 };
    }
    failLock.count = 0;
    return issueToken(acc);
  }

  function issueToken(acc) {
    const now = Date.now();
    const token = crypto.randomBytes(32).toString('hex');
    acc.tokens = (acc.tokens || []).filter((t) => t.expiresAt > now);
    acc.tokens.push({ hash: sha256(token), createdAt: now, expiresAt: now + TOKEN_TTL_MS });
    if (acc.tokens.length > 20) acc.tokens = acc.tokens.slice(-20);
    writeAccount(acc);
    return { token, username: acc.username, email: acc.email || '', displayName: acc.email || acc.username };
  }

  async function verifyGoogleIdToken(idToken) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 12000);
    try {
      const res = await fetch(tokenInfoUrl(idToken), { signal: ac.signal });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data) return null;
      return data;
    } finally {
      clearTimeout(timer);
    }
  }

  async function loginWithGoogle(idToken) {
    const raw = String(idToken || '').trim();
    if (!raw || raw.length > 6000) return { error: 'رمز Google غير صالح', code: 400 };
    const cid = googleClientId();
    if (!cid || !googleClientSecret()) return { error: 'تسجيل الدخول بحساب Google غير مفعّل على الكمبيوتر', code: 400 };
    let info;
    try {
      info = await verifyGoogleIdToken(raw);
    } catch {
      info = null;
    }
    if (!info) {
      return { error: 'تعذّر التحقق من حساب Google — تأكد من اتصال الكمبيوتر بالإنترنت', code: 502 };
    }
    if (String(info.aud || '') !== cid) return { error: 'رمز Google غير صالح', code: 400 };
    const verified = info.email_verified === true || info.email_verified === 'true';
    const email = normalizeEmail(info.email);
    if (!email || !verified) return { error: 'حساب Google غير موثّق', code: 400 };
    if (info.exp && Number(info.exp) * 1000 < Date.now()) {
      return { error: 'انتهت صلاحية تسجيل الدخول بحساب Google — أعد المحاولة', code: 400 };
    }
    const desktopEmail = typeof getEmail === 'function' ? normalizeEmail(getEmail()) : '';
    if (desktopEmail) linkEmailAddress(desktopEmail);
    const prev = readAccount();
    const expected = desktopEmail || (prev && normalizeEmail(prev.email)) || '';
    if (!expected) {
      return { error: 'سجّل الدخول بحساب Google على الكمبيوتر أولاً ثم أعد المحاولة من الهاتف', code: 409 };
    }
    if (email !== expected) {
      return { error: 'هذا الحساب غير مربوط بهذا الكمبيوتر — استخدم نفس حساب Google المسجّل على الكمبيوتر', code: 403 };
    }
    let acc = prev;
    if (!acc) {
      const salt = crypto.randomBytes(16).toString('hex');
      acc = {
        username: expected,
        email: expected,
        salt,
        hash: scryptHash(crypto.randomBytes(32).toString('hex'), salt),
        createdAt: Date.now(),
        updatedAt: Date.now(),
        tokens: [],
      };
    }
    if (acc.email !== expected) acc.email = expected;
    acc.updatedAt = Date.now();
    failLock.count = 0;
    failLock.until = 0;
    const r = issueToken(acc);
    if (!tunnel.proc) startTunnel();
    return r;
  }

  function checkAuth(req) {
    const h = String(req.headers.authorization || '');
    const m = h.match(/^Bearer\s+([a-f0-9]{64})$/i);
    if (!m) return null;
    const acc = readAccount();
    if (!acc) return null;
    const hash = sha256(m[1].toLowerCase());
    const now = Date.now();
    return acc.tokens.some((t) => t.hash === hash && t.expiresAt > now) ? acc : null;
  }

  /* --------------------------- حالة التنفيذ الحية --------------------------- */

  function getOrCreateLive(sessionId) {
    let l = live.get(sessionId);
    if (!l) {
      l = newLive();
      live.set(sessionId, l);
    }
    return l;
  }

  function broadcast(ev) {
    if (!ev || !ev.sessionId || !ev.type) return;
    const t = ev.type;
    if (!live.has(ev.sessionId)) {
      if (t === 'approval-resolved') return;
      live.set(ev.sessionId, newLive());
    }
    const l = live.get(ev.sessionId);
    switch (t) {
      case 'text-delta':
        l.text += ev.delta || '';
        break;
      case 'reasoning-delta':
        l.reasoning += ev.delta || '';
        break;
      case 'assistant-complete':
        l.steps.push(sanitizeStep(ev.message));
        l.text = '';
        l.reasoning = '';
        break;
      case 'tool-start':
        if (ev.call && ev.call.id) {
          l.tools[ev.call.id] = {
            id: ev.call.id,
            name: String(ev.call.name || ''),
            arguments: trimText(ev.call.arguments, 1500),
            status: 'running',
          };
        }
        break;
      case 'tool-complete': {
        const msg = ev.message || {};
        if (msg.tool_call_id && l.tools[msg.tool_call_id]) l.tools[msg.tool_call_id].status = 'done';
        l.steps.push(sanitizeStep(msg));
        break;
      }
      case 'approval-request':
        l.approval = ev.approval || null;
        break;
      case 'approval-resolved': {
        if (l.approval && l.approval.id === ev.approvalId) {
          l.resolved.push({
            tcId: l.approval.toolCallId,
            approved: Boolean(ev.approved),
            decision: ev.decision || (ev.approved ? 'once' : 'reject'),
          });
          l.approval = null;
        }
        break;
      }
      case 'model-use':
        l.activeModel = ev.model || null;
        break;
      case 'model-switch':
        l.text = '';
        l.reasoning = '';
        l.activeModel = {
          key: ev.to && ev.to.key,
          name: (ev.to && (ev.to.name || ev.to.key)) || '',
          providerName: (ev.to && ev.to.providerName) || '',
        };
        l.notices.push(`توقّف «${(ev.from && ev.from.name) || 'النموذج'}» — تبديل تلقائي إلى «${l.activeModel.name}»`);
        break;
      case 'notice':
        l.notices.push(String(ev.notice || ''));
        break;
      case 'error':
        l.errors.push(String(ev.error || ''));
        break;
      case 'task-route':
        l.taskKind = ev.task || null;
        break;
      default:
        break;
    }
  }

  function drainPending(sessionId) {
    const p = pending.get(sessionId);
    if (!p) return;
    if (isSessionBusy(sessionId)) return;
    const next = p.steer.shift() || p.queue.shift();
    if (!next) {
      pending.delete(sessionId);
      return;
    }
    if (!p.steer.length && !p.queue.length) pending.delete(sessionId);
    const session = store.getSession(sessionId);
    if (!session) return;
    const settings = store.getSettings();
    if (!Array.isArray(session.messages)) session.messages = [];
    if (!session.title || session.title === 'جلسة جديدة') {
      const seed = next.display || (next.files && next.files[0] && next.files[0].name) || 'مرفقات';
      session.title = String(seed).slice(0, 46).replace(/\s+/g, ' ');
    }
    session.messages.push(next.message);
    session.updatedAt = Date.now();
    store.saveSession(session);
    notifySessions();
    live.set(sessionId, newLive());
    const reqModel = typeof next.modelKey === 'string' ? next.modelKey.trim().slice(0, 200) : '';
    const modelKey = reqModel || session.model || settings.model || null;
    const workspace = session.workspace || settings.workspace || null;
    runChatRemote(sessionId, session.messages.slice(), modelKey, workspace, next.extra || {});
  }

  function runDone(sessionId, result, opts) {
    const o = opts || {};
    let l = live.get(sessionId);
    if (!l) {
      if (!pendingCount(sessionId)) return;
      l = newLive();
      live.set(sessionId, l);
    }
    l.running = false;
    l.text = '';
    l.reasoning = '';
    l.approval = null;
    l.steps = [];
    l.tools = {};
    l.done = {
      stopReason: (result && result.stopReason) || 'complete',
      at: Date.now(),
      model: result && result.model ? { key: result.model.key, name: result.model.name } : null,
    };
    if (o.deferDrain && pendingCount(sessionId) > 0) {
      clearTimeout(saveWaiters.get(sessionId));
      const t = setTimeout(() => {
        saveWaiters.delete(sessionId);
        drainPending(sessionId);
      }, 2500);
      if (t.unref) t.unref();
      saveWaiters.set(sessionId, t);
      return;
    }
    drainPending(sessionId);
  }

  function notifySessionSaved(sessionId) {
    const t = saveWaiters.get(sessionId);
    if (!t) return;
    clearTimeout(t);
    saveWaiters.delete(sessionId);
    if (!isSessionBusy(sessionId)) drainPending(sessionId);
  }

  function cleanupPendingFiles(p) {
    if (!p) return;
    const root = path.resolve(dataDir, 'remote-uploads');
    for (const item of [...p.steer, ...p.queue]) {
      const files = item && item.message && Array.isArray(item.message.files) ? item.message.files : [];
      for (const f of files) {
        if (!f || typeof f.path !== 'string' || !f.path) continue;
        const rel = path.relative(root, path.resolve(f.path));
        if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) continue;
        try {
          fs.unlinkSync(f.path);
        } catch {
          /* تجاهل */
        }
      }
    }
  }

  function clearPending(sessionId) {
    const p = pending.get(sessionId);
    const count = p ? p.steer.length + p.queue.length : 0;
    cleanupPendingFiles(p);
    pending.delete(sessionId);
    const t = saveWaiters.get(sessionId);
    if (t) {
      clearTimeout(t);
      saveWaiters.delete(sessionId);
    }
    return count;
  }

  function pendingList(sessionId) {
    const p = pending.get(sessionId);
    return p ? [...p.steer, ...p.queue] : [];
  }

  function pendingSummary(sessionId) {
    return pendingList(sessionId).map((item) => ({
      id: item.id,
      mode: item.mode || 'queue',
      display: item.display || '',
      files: item.files || [],
      createdAt: item.createdAt || 0,
    }));
  }

  function pendingCount(sessionId) {
    return pendingList(sessionId).length;
  }

  function isSessionBusy(sessionId) {
    const l = live.get(sessionId);
    if (l && l.running) return true;
    if (typeof isRunning === 'function' && isRunning(sessionId)) return true;
    return false;
  }

  function snapshot(sessionId) {
    const l = live.get(sessionId);
    if (!l) return null;
    return {
      running: l.running,
      startedAt: l.startedAt,
      text: l.text,
      reasoning: l.reasoning,
      steps: l.steps,
      tools: Object.values(l.tools),
      approval: l.approval,
      resolved: l.resolved,
      notices: l.notices,
      errors: l.errors,
      activeModel: l.activeModel,
      taskKind: l.taskKind,
      done: l.done,
      pending: pendingSummary(sessionId),
    };
  }

  /* ------------------------------- النفق ------------------------------- */

  function resetRelay() {
    clearTimeout(relay.timer);
    relay.timer = null;
    relay.lastUrl = '';
    relay.lastEmail = '';
    relay.lastPublishAt = 0;
    relay.status = 'off';
    relay.error = '';
  }

  function scheduleRelayRefresh(delay) {
    clearTimeout(relay.timer);
    relay.timer = setTimeout(() => {
      relay.timer = null;
      Promise.resolve(triggerRelayPublish()).catch(() => {});
    }, delay);
    if (relay.timer.unref) relay.timer.unref();
  }

  async function publishRelay() {
    if (process.env.HERO_NO_RELAY === '1') return;
    if (!tunnel.url || tunnel.status !== 'online') return;
    const email = typeof getEmail === 'function' ? normalizeEmail(getEmail()) : '';
    const acc = readAccount();
    const targetEmail = email || normalizeEmail(acc && acc.email);
    const topic = relayTopicForEmail(targetEmail);
    if (!topic) return;
    const now = Date.now();
    if (relay.lastUrl === tunnel.url && relay.lastEmail === targetEmail && now - relay.lastPublishAt < RELAY_REPUBLISH_MS - 60000) return;
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 9000);
    relay.inflight = true;
    try {
      const res = await fetch(RELAY_BASE + '/' + topic, {
        method: 'POST',
        signal: ac.signal,
        headers: { 'Content-Type': 'text/plain; charset=utf-8', 'User-Agent': 'HeroCode/' + (version || '0') },
        body: JSON.stringify({ app: 'hero-code', url: tunnel.url, ts: now, version: version || '' }),
      });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      relay.lastUrl = tunnel.url;
      relay.lastEmail = targetEmail;
      relay.lastPublishAt = Date.now();
      relay.status = 'published';
      relay.error = '';
    } catch (err) {
      relay.status = 'error';
      relay.error = String((err && err.message) || err);
    } finally {
      clearTimeout(timer);
      relay.inflight = false;
    }
  }

  async function triggerRelayPublish() {
    if (tunnel.status !== 'online' || relay.inflight) return;
    const email = typeof getEmail === 'function' ? normalizeEmail(getEmail()) : '';
    const acc = readAccount();
    const targetEmail = email || normalizeEmail(acc && acc.email);
    if (!targetEmail) return;
    const now = Date.now();
    if (relay.lastUrl === tunnel.url && relay.lastEmail === targetEmail && now - relay.lastPublishAt < RELAY_REPUBLISH_MS - 60000) {
      if (!relay.timer) scheduleRelayRefresh(Math.max(60000, RELAY_REPUBLISH_MS - (now - relay.lastPublishAt)));
      return;
    }
    clearTimeout(relay.timer);
    relay.timer = null;
    await publishRelay();
    if (tunnel.status === 'online') {
      scheduleRelayRefresh(relay.status === 'published' ? RELAY_REPUBLISH_MS : RELAY_RETRY_MS);
    }
  }

  function writeInfo() {
    try {
      fs.mkdirSync(dataDir, { recursive: true });
      fs.writeFileSync(
        infoFile,
        JSON.stringify({ url: tunnel.url, status: tunnel.status, error: tunnel.error, relay: { status: relay.status, error: relay.error, lastPublishedAt: relay.lastPublishAt }, updatedAt: Date.now() }, null, 2),
        'utf8'
      );
    } catch {
      /* معلومات اختيارية */
    }
  }

  function scheduleTunnelRestart() {
    clearTimeout(tunnel.timer);
    tunnel.timer = setTimeout(() => {
      tunnel.timer = null;
      if (readAccount()) startTunnel();
    }, 6000);
  }

  function startTunnel() {
    if (tunnel.proc) return;
    if (!server || !server.listening) return;
    if (process.env.HERO_NO_TUNNEL === '1') {
      tunnel.status = 'off';
      return;
    }
    const exe = findCloudflared();
    if (!exe) {
      tunnel.status = 'missing-binary';
      tunnel.error = 'ملف cloudflared.exe غير موجود — ثبّت نسخة أحدث من Hero Code';
      resetRelay();
      writeInfo();
      return;
    }
    resetRelay();
    tunnel.status = 'starting';
    tunnel.url = '';
    tunnel.error = '';
    writeInfo();
    let proc;
    try {
      proc = spawn(exe, ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${actualPort}`], {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      tunnel.status = 'error';
      tunnel.error = String((err && err.message) || err);
      resetRelay();
      writeInfo();
      scheduleTunnelRestart();
      return;
    }
    tunnel.proc = proc;
    let buf = '';
    const onData = (d) => {
      buf = (buf + d.toString('utf8')).slice(-12000);
      const m = buf.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
      if (m && m[0] !== tunnel.url) {
        tunnel.url = m[0];
        tunnel.status = 'online';
        tunnel.error = '';
        writeInfo();
        Promise.resolve(triggerRelayPublish()).catch(() => {});
      }
    };
    proc.stdout.on('data', onData);
    proc.stderr.on('data', onData);
    proc.on('error', (err) => {
      tunnel.error = String((err && err.message) || err);
    });
    proc.on('exit', () => {
      if (tunnel.proc === proc) tunnel.proc = null;
      if (tunnel.stopping) return;
      tunnel.status = 'restarting';
      tunnel.url = '';
      resetRelay();
      writeInfo();
      scheduleTunnelRestart();
    });
  }

  function stopTunnel() {
    tunnel.stopping = true;
    clearTimeout(tunnel.timer);
    tunnel.timer = null;
    if (tunnel.proc) {
      try {
        tunnel.proc.kill();
      } catch {
        /* تجاهل */
      }
      tunnel.proc = null;
    }
    tunnel.stopping = false;
    tunnel.status = 'off';
    tunnel.url = '';
    resetRelay();
  }

  function restartTunnel() {
    stopTunnel();
    if (!readAccount()) return status();
    writeInfo();
    startTunnel();
    return status();
  }

  /* ----------------------------- HTTP helpers ----------------------------- */

  function json(res, code, obj) {
    const body = Buffer.from(JSON.stringify(obj), 'utf8');
    res.writeHead(code, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': body.length,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(body);
  }

  function readBody(req) {
    return new Promise((resolve, reject) => {
      let size = 0;
      const chunks = [];
      req.on('data', (c) => {
        size += c.length;
        if (size > MAX_BODY) {
          reject(Object.assign(new Error('too-large'), { statusCode: 413 }));
          req.destroy();
        } else {
          chunks.push(c);
        }
      });
      req.on('end', () => {
        if (!chunks.length) return resolve({});
        try {
          const v = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          resolve(v && typeof v === 'object' ? v : {});
        } catch {
          reject(Object.assign(new Error('bad-json'), { statusCode: 400 }));
        }
      });
      req.on('error', reject);
    });
  }

  function readRawBody(req, limit) {
    return new Promise((resolve, reject) => {
      let size = 0;
      const chunks = [];
      let done = false;
      req.on('data', (c) => {
        if (done) return;
        size += c.length;
        if (size > limit) {
          done = true;
          reject(Object.assign(new Error('too-large'), { statusCode: 413 }));
          try {
            req.resume();
          } catch {
            /* تجاهل */
          }
        } else {
          chunks.push(c);
        }
      });
      req.on('end', () => {
        if (done) return;
        done = true;
        resolve(Buffer.concat(chunks));
      });
      req.on('error', (err) => {
        if (done) return;
        done = true;
        reject(err);
      });
    });
  }

  function cleanUploadName(raw, mime) {
    let name = '';
    try {
      name = decodeURIComponent(String(raw || ''));
    } catch {
      name = String(raw || '');
    }
    name = name.replace(/[\\/]/g, '_').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 180);
    if (!name || name === '.' || name === '..') name = 'ملف';
    if (!path.extname(name)) {
      const mt = String(mime || '').toLowerCase();
      const ext =
        mt === 'image/png' ? '.png' : mt === 'image/jpeg' ? '.jpg' : mt === 'image/gif' ? '.gif' : mt === 'image/webp' ? '.webp' : mt === 'application/pdf' ? '.pdf' : '';
      if (ext) name += ext;
    }
    return name;
  }

  function serveMobileFile(res, name, type) {
    let data;
    try {
      data = fs.readFileSync(path.join(MOBILE_DIR, name));
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('غير موجود');
      return;
    }
    res.writeHead(200, {
      'Content-Type': type,
      'Content-Length': data.length,
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy':
        "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    });
    res.end(data);
  }

  /* ------------------------------ المسارات ------------------------------ */

  async function runChatRemote(sessionId, history, modelKey, workspace, extra) {
    try {
      const result = await startRun({ sessionId, history, modelKey, workspace, ...(extra || {}) });
      const session = store.getSession(sessionId);
      if (session) {
        session.messages = result && Array.isArray(result.messages) ? result.messages : history;
        if (result && result.model && result.model.key) session.model = result.model.key;
        session.updatedAt = Date.now();
        store.saveSession(session);
      }
      runDone(sessionId, result);
      notifySessions();
    } catch (err) {
      const l = live.get(sessionId);
      if (l) {
        l.running = false;
        l.text = '';
        l.reasoning = '';
        l.approval = null;
        l.errors.push(String((err && err.message) || err));
        l.done = { stopReason: 'error', at: Date.now(), model: null };
      }
      drainPending(sessionId);
    }
  }

  async function route(req, res) {
    const u = new URL(req.url, 'http://127.0.0.1');
    const p = u.pathname;
    const method = req.method || 'GET';

    if (method === 'GET' && (p === '/' || p === '/m' || p === '/m/')) {
      if (p === '/') {
        res.writeHead(302, { Location: '/m' });
        res.end();
        return;
      }
      serveMobileFile(res, 'index.html', 'text/html; charset=utf-8');
      return;
    }
    if (method === 'GET' && p === '/m/app.js') return serveMobileFile(res, 'app.js', 'application/javascript; charset=utf-8');
    if (method === 'GET' && p === '/m/style.css') return serveMobileFile(res, 'style.css', 'text/css; charset=utf-8');

    if (method === 'GET' && p.startsWith('/pair/')) {
      servePairPage(res, p.slice('/pair/'.length));
      return;
    }

    if (p === '/api/ping' && method === 'GET') {
      return json(res, 200, { app: 'hero-code', ok: true, version, needsSetup: !readAccount(), google: googleConfigured() });
    }

    if (p === '/api/google/token' && method === 'POST') {
      const body = await readBody(req);
      const r = await loginWithGoogle(body.idToken);
      if (r.error) return json(res, r.code || 400, { error: r.error });
      return json(res, 200, { token: r.token, username: r.username, email: r.email, displayName: r.displayName, version });
    }

    if (p === '/api/google/code' && method === 'POST') {
      const body = await readBody(req);
      const ex = await exchangeGoogleCodeForTokens({
        code: body.code,
        redirectUri: body.redirectUri,
        codeVerifier: body.codeVerifier,
      });
      if (ex.error) return json(res, ex.code || 400, { error: ex.error });
      const r = await loginWithGoogle(ex.idToken);
      if (r.error) return json(res, r.code || 400, { error: r.error });
      return json(res, 200, {
        token: r.token,
        username: r.username,
        email: r.email,
        displayName: r.displayName,
        version,
        idToken: ex.idToken,
      });
    }

    if (p === '/api/login' && method === 'POST') {
      const body = await readBody(req);
      if (typeof getEmail === 'function') linkEmailAddress(getEmail());
      const r = login(body.username, body.password);
      if (r.error) return json(res, r.code || 400, { error: r.error });
      return json(res, 200, { token: r.token, username: r.username, email: r.email, displayName: r.displayName, version });
    }

    if (p === '/api/pair/claim' && method === 'POST') {
      const body = await readBody(req);
      const r = claimPairing(body.code);
      if (r.error) return json(res, r.code || 400, { error: r.error });
      return json(res, 200, r);
    }

    const acc = checkAuth(req);
    if (!acc) return json(res, 401, { error: 'انتهت الجلسة — سجّل الدخول من جديد' });

    if (p === '/api/logout' && method === 'POST') {
      const h = String(req.headers.authorization || '');
      const m = h.match(/^Bearer\s+([a-f0-9]{64})$/i);
      if (m) {
        const hash = sha256(m[1].toLowerCase());
        const fresh = readAccount();
        if (fresh) {
          fresh.tokens = fresh.tokens.filter((t) => t.hash !== hash);
          writeAccount(fresh);
        }
      }
      return json(res, 200, { ok: true });
    }

    if (p === '/api/me' && method === 'GET') {
      const settings = store.getSettings();
      return json(res, 200, {
        username: acc.email || acc.username,
        email: acc.email || '',
        version,
        workspace: settings.workspace ? path.basename(settings.workspace) : '',
        running: [...live.entries()].filter(([, l]) => l.running).map(([id]) => id),
      });
    }

    if (p === '/api/status' && method === 'GET') return json(res, 200, status());

    if (p === '/api/models' && method === 'GET') {
      try {
        const cat =
          typeof getCatalog === 'function'
            ? await getCatalog()
            : await require('./catalog').getCatalog(store.getSettings());
        const providers = (cat.providers || []).map((x) => ({
          id: x.id,
          name: x.name,
          tagline: String(x.tagline || '').slice(0, 180),
          configured: Boolean(x.configured),
          local: Boolean(x.local),
          freeTier: Boolean(x.freeTier),
          needsKey: Boolean(x.needsKey),
          curated: Boolean(x.curated),
          order: Number(x.order) || 99,
          modelCount: Number(x.modelCount) || 0,
          freeModelCount: Number(x.freeModelCount) || 0,
        }));
        const models = (cat.models || []).map((m) => ({
          key: m.key,
          provider: m.provider,
          providerName: m.providerName || '',
          id: m.id,
          name: m.name,
          label: m.label || null,
          description: String(m.description || '').slice(0, 400),
          free: Boolean(m.free),
          local: Boolean(m.local),
          vision: Boolean(m.vision),
          tools: m.tools !== false,
          reasoning: Boolean(m.reasoning),
          context: Number(m.context) || null,
          available: m.available !== false,
          via: m.via || null,
          source: m.source || '',
        }));
        const settings = store.getSettings();
        return json(res, 200, {
          providers,
          models,
          stats: cat.stats || null,
          updatedAt: cat.updatedAt || null,
          activeModelKey: settings.model || null,
          routeTier: settings.routeTier || 'auto',
        });
      } catch (err) {
        return json(res, 502, { error: `تعذّر تحميل قائمة النماذج: ${String((err && err.message) || err)}` });
      }
    }

    if (p === '/api/sessions' && method === 'GET') return json(res, 200, { sessions: store.listSessions() });

    if (p === '/api/sessions' && method === 'POST') {
      const body = await readBody(req);
      const now = Date.now();
      const id = `s-${now.toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
      const title = String(body.title || 'جلسة جديدة').slice(0, 60) || 'جلسة جديدة';
      const session = store.saveSession({ id, title, createdAt: now, updatedAt: now, model: null, workspace: store.getSettings().workspace || null, messages: [] });
      notifySessions();
      return json(res, 200, { session });
    }

    const m = p.match(/^\/api\/sessions\/([A-Za-z0-9_-]+)(?:\/(chat|stop|approval|uploads)(?:\/([A-Za-z0-9_-]+))?)?$/);
    if (m) {
      const sid = m[1];
      const action = m[2] || '';
      const subId = m[3] || '';
      if (!SESSION_ID_RE.test(sid)) return json(res, 400, { error: 'معرّف جلسة غير صالح' });

      if (!action && method === 'GET') {
        const session = store.getSession(sid);
        if (!session) return json(res, 404, { error: 'الجلسة غير موجودة' });
        return json(res, 200, { session, live: snapshot(sid) });
      }

      if (!action && method === 'DELETE') {
        clearPending(sid);
        uploads.delete(sid);
        try {
          fs.rmSync(path.join(dataDir, 'remote-uploads', sid), { recursive: true, force: true });
        } catch {
          /* تجاهل */
        }
        try {
          stopRun(sid);
        } catch {
          /* تجاهل */
        }
        live.delete(sid);
        store.deleteSession(sid);
        notifySessions();
        return json(res, 200, { ok: true });
      }

      if (action === 'uploads' && method === 'DELETE' && subId) {
        const map = uploads.get(sid);
        const att = map && map.get(subId);
        if (map) map.delete(subId);
        if (att && att.path) {
          try {
            fs.unlinkSync(att.path);
          } catch {
            /* تجاهل */
          }
        }
        return json(res, 200, { ok: true });
      }

      if (action === 'uploads' && method === 'POST') {
        const session = store.getSession(sid);
        if (!session) return json(res, 404, { error: 'الجلسة غير موجودة' });
        let map = uploads.get(sid);
        if (!map) {
          map = new Map();
          uploads.set(sid, map);
        }
        if (map.size >= MAX_FILES) return json(res, 400, { error: `الحد الأقصى ${MAX_FILES} مرفقات` });
        const name = cleanUploadName(req.headers['x-file-name'] || u.searchParams.get('name'), req.headers['content-type']);
        let raw = null;
        try {
          raw = await readRawBody(req, MAX_UPLOAD_BYTES);
        } catch (err) {
          const tooBig = err && err.statusCode === 413;
          return json(res, tooBig ? 413 : 400, {
            error: tooBig ? 'حجم الملف يتجاوز الحد (15 ميغابايت)' : 'تعذّر رفع الملف',
          });
        }
        if (!raw || !raw.length) return json(res, 400, { error: 'الملف فارغ' });
        const id = `up-${crypto.randomBytes(9).toString('hex')}`;
        const dir = path.join(dataDir, 'remote-uploads', sid);
        fs.mkdirSync(dir, { recursive: true });
        const filePath = path.join(dir, `${id}-${name}`);
        fs.writeFileSync(filePath, raw);
        let list = null;
        try {
          const workspace = store.getSettings().workspace || null;
          list = typeof processAttachmentFiles === 'function' ? await processAttachmentFiles([filePath]) : await readAttachments([filePath], workspace);
        } catch (err) {
          try {
            fs.unlinkSync(filePath);
          } catch {
            /* تجاهل */
          }
          return json(res, 400, { error: `تعذّر معالجة الملف: ${String((err && err.message) || err)}` });
        }
        const att = Array.isArray(list) ? list[0] : null;
        if (!att || att.kind === 'error') {
          try {
            fs.unlinkSync(filePath);
          } catch {
            /* تجاهل */
          }
          return json(res, 400, { error: (att && (att.note || att.error)) || 'نوع الملف غير مدعوم' });
        }
        att.id = id;
        att.name = name;
        map.set(id, att);
        return json(res, 200, {
          ok: true,
          attachment: {
            id,
            name: att.name,
            kind: att.kind,
            sizeLabel: att.sizeLabel || '',
            pdf: Boolean(att.pdf),
            truncated: Boolean(att.truncated),
            note: att.note || '',
          },
        });
      }

      if (action === 'chat' && method === 'POST') {
        const body = await readBody(req);
        const text = String(body.text || '').trim();
        if (text.length > 20000) return json(res, 400, { error: 'الطلب طويل جداً (الحد 20000 حرف)' });
        const session = store.getSession(sid);
        if (!session) return json(res, 404, { error: 'الجلسة غير موجودة' });
        const umap = uploads.get(sid);
        const rawIds = Array.isArray(body.attachmentIds) ? body.attachmentIds : [];
        const ids = [];
        for (const x of rawIds) {
          if (typeof x === 'string' && x && !ids.includes(x)) ids.push(x);
        }
        if (ids.length > MAX_FILES) return json(res, 400, { error: `الحد الأقصى ${MAX_FILES} مرفقات` });
        const atts = [];
        for (const id of ids) {
          const a = umap && umap.get(id);
          if (!a) return json(res, 400, { error: 'بعض المرفقات غير متوفرة — أعد إرفاق الملف ثم أرسل' });
          atts.push(a);
        }
        if (!text && !atts.length) return json(res, 400, { error: 'الرسالة فارغة' });
        const built = buildUserMessage(text, atts);
        const display = text;
        const imgBytes = built.images.reduce((n, im) => n + Math.ceil(((im.dataUrl || '').length * 3) / 4), 0);
        if (imgBytes > 30 * 1024 * 1024) return json(res, 400, { error: 'حجم الصور المرفقة كبير جداً' });
        const message = { role: 'user', content: built.content, display, files: built.files };
        if (built.images.length) message.attachments = built.images;
        if (umap) for (const id of ids) umap.delete(id);
        const settings = store.getSettings();
        const reqModel = typeof body.modelKey === 'string' ? body.modelKey.trim().slice(0, 200) : '';
        const extra = {};
        if (typeof body.autoRoute === 'boolean') extra.autoRoute = body.autoRoute;
        if (typeof body.autoFailover === 'boolean') extra.autoFailover = body.autoFailover;
        const modeRaw = String(body.mode || 'queue').toLowerCase();
        const isSteer = modeRaw === 'steer' || modeRaw === 'interrupt' || modeRaw === 'now';
        if (isSessionBusy(sid) || pendingCount(sid) > 0) {
          const l = live.get(sid) || newLive();
          if (!live.has(sid)) live.set(sid, l);
          const p = pending.get(sid) || { steer: [], queue: [] };
          pending.set(sid, p);
          const item = {
            id: `p-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
            mode: isSteer ? 'steer' : 'queue',
            display,
            files: built.files,
            message,
            modelKey: reqModel,
            extra,
            createdAt: Date.now(),
          };
          if (isSteer) p.steer.push(item);
          else p.queue.push(item);
          if (isSteer) {
            try {
              stopRun(sid);
            } catch {
              /* تجاهل */
            }
          }
          return json(res, 202, { ok: true, queued: true, mode: isSteer ? 'steer' : 'queue', position: (isSteer ? p.steer.length : p.queue.length) });
        }
        if (!Array.isArray(session.messages)) session.messages = [];
        if (!session.title || session.title === 'جلسة جديدة') {
          const seed = text || (atts[0] && atts[0].name) || 'مرفقات';
          session.title = seed.slice(0, 46).replace(/\s+/g, ' ');
        }
        session.updatedAt = Date.now();
        session.messages.push(message);
        store.saveSession(session);
        notifySessions();
        live.set(sid, newLive());
        const history = session.messages.slice();
        const modelKey = reqModel || session.model || settings.model || null;
        const workspace = session.workspace || settings.workspace || null;
        json(res, 202, { ok: true, started: true });
        runChatRemote(sid, history, modelKey, workspace, extra);
        return;
      }

      if (action === 'stop' && method === 'POST') {
        const cleared = clearPending(sid);
        try {
          stopRun(sid);
        } catch {
          /* تجاهل */
        }
        return json(res, 200, { ok: true, cleared });
      }

      if (action === 'approval' && method === 'POST') {
        const body = await readBody(req);
        const approvalId = String(body.approvalId || '');
        if (!approvalId) return json(res, 400, { error: 'طلب غير صالح' });
        const rawDecision = body.decision !== undefined ? body.decision : body.approved;
        const decision = permissions.normalizeDecision(rawDecision);
        if (!decision) return json(res, 400, { error: 'خيار موافقة غير صالح' });
        const approved = permissions.decisionApproved(decision);
        const cbValue = decision === 'once' ? true : decision === 'reject' ? false : decision;
        let ok = false;
        try {
          ok = Boolean(resolveApproval(approvalId, cbValue));
        } catch {
          ok = false;
        }
        if (ok) broadcast({ type: 'approval-resolved', sessionId: sid, approvalId, approved, decision });
        return json(res, ok ? 200 : 404, ok ? { ok: true, decision, approved } : { error: 'انتهت صلاحية طلب الموافقة' });
      }
    }

    return json(res, 404, { error: 'غير موجود' });
  }

  /* ------------------------------- التشغيل ------------------------------- */

  let actualPort = PORT;

  function start() {
    return new Promise((resolve) => {
      if (server) return resolve(true);
      server = http.createServer((req, res) => {
        route(req, res).catch((err) => {
          const code = (err && err.statusCode) || 500;
          try {
            if (!res.headersSent) json(res, code, { error: code === 413 ? 'الطلب كبير جداً' : code === 400 ? 'طلب غير صالح' : 'خطأ داخلي' });
            else res.end();
          } catch {
            /* تجاهل */
          }
        });
      });
      server.on('error', (err) => {
        serverError = String((err && err.message) || err);
        resolve(false);
      });
      server.listen(port, '127.0.0.1', () => {
        actualPort = server.address().port;
        serverError = '';
        const startEmail = typeof getEmail === 'function' ? normalizeEmail(getEmail()) : '';
        if (startEmail) ensureEmailAccount(startEmail);
        else if (readAccount()) startTunnel();
        resolve(true);
      });
    });
  }

  function stop() {
    stopTunnel();
    if (server) {
      try {
        server.close();
      } catch {
        /* تجاهل */
      }
      server = null;
    }
  }

  function status() {
    if (typeof getEmail === 'function') {
      try {
        linkEmailAddress(getEmail());
      } catch {
        /* تجاهل */
      }
    }
    const acc = readAccount();
    const now = Date.now();
    return {
      configured: Boolean(acc),
      username: acc ? acc.username : '',
      email: acc ? acc.email || '' : '',
      devices: acc ? acc.tokens.filter((t) => t.expiresAt > now).length : 0,
      port: actualPort,
      serverRunning: Boolean(server && server.listening),
      serverError,
      tunnel: { status: tunnel.status, url: tunnel.url, error: tunnel.error },
      relay: { status: relay.status, error: relay.error, lastPublishedAt: relay.lastPublishAt },
      cloudflaredFound: Boolean(findCloudflared()),
      version,
    };
  }

  return {
    start,
    stop,
    status,
    setupAccount,
    ensureEmailAccount,
    createPairing,
    logoutAll,
    restartTunnel,
    broadcast,
    runDone,
    notifySessionSaved,
    getOrCreateLive,
  };
}

module.exports = { createRemote, PORT, findCloudflared, relayTopicForEmail };
