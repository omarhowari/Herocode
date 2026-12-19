/**
 * Hero Code — سكربت تسجيل المستخدمين وإشعارات الأدمن (Google Apps Script)
 *
 * طريقة الاستخدام:
 * 1) افتح https://script.google.com وأنشئ مشروعاً جديداً.
 * 2) الصق هذا الكود كاملاً مكان الموجود.
 * 3) اضغط Deploy (نشر) ← New deployment ← اختر النوع "Web app".
 *    - Execute as: Me
 *    - Who has access: Anyone
 *    ثم Deploy ثم Authorize access (اختر حساب الأدمن واسمح بالصلاحيات).
 * 4) انسخ رابط الـ Web app (ينتهي بـ /exec) وضعه في webhookUrl بملف src/lib/auth-config.js.
 *
 * عند أول تسجيل دخول لأي مستخدم جديد:
 *  - يُحفظ المستخدم في خصائص المشروع (PropertiesService) دون الحاجة إلى Drive
 *  - يوصلك بريد إشعار على ADMIN_EMAIL باسم المستخدم وبريده
 */

var ADMIN_EMAIL = 'amarhore.1991@gmail.com';
// هذا الملف مرجعي فقط — ضع القيم الحقيقية عند لصقه في محرر Apps Script
var GOOGLE_CLIENT_ID = 'PASTE_GOOGLE_CLIENT_ID';
var SECRET = 'PASTE_WEBHOOK_SECRET';
var CHUNK_PREFIX = 'USERS_';
var CHUNK_SIZE = 7000;

function verifyGoogleToken_(idToken, email, expectedClientId) {
  if (!idToken) return false;
  var res = UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(idToken), { muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) return false;
  var info = JSON.parse(res.getContentText() || '{}');
  var expected = GOOGLE_CLIENT_ID;
  if (!expected || expected.indexOf('PASTE_') === 0) {
    expected = expectedClientId;
  }
  if (String(info.aud || '') !== String(expected || '')) return false;
  if (String(info.email || '').toLowerCase() !== String(email || '').toLowerCase()) return false;
  if (info.email_verified !== 'true' && info.email_verified !== true) return false;
  return true;
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function now_() {
  return Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm');
}

function readUsers_() {
  var props = PropertiesService.getScriptProperties().getProperties();
  var keys = Object.keys(props).filter(function (k) { return k.indexOf(CHUNK_PREFIX) === 0; });
  keys.sort(function (a, b) { return Number(a.slice(CHUNK_PREFIX.length)) - Number(b.slice(CHUNK_PREFIX.length)); });
  var raw = '';
  for (var i = 0; i < keys.length; i++) raw += props[keys[i]];
  if (!raw) return [];
  try {
    var arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch (e) {
    return [];
  }
}

function writeUsers_(users) {
  var props = PropertiesService.getScriptProperties();
  var all = props.getProperties();
  var oldKeys = Object.keys(all).filter(function (k) { return k.indexOf(CHUNK_PREFIX) === 0; });
  var raw = JSON.stringify(users);
  var updates = {};
  var count = 0;
  for (var i = 0; i < raw.length; i += CHUNK_SIZE) {
    updates[CHUNK_PREFIX + count] = raw.slice(i, i + CHUNK_SIZE);
    count++;
  }
  if (count === 0) updates[CHUNK_PREFIX + '0'] = '[]';
  props.setProperties(updates, false);
  for (var j = 0; j < oldKeys.length; j++) {
    if (!updates.hasOwnProperty(oldKeys[j])) props.deleteProperty(oldKeys[j]);
  }
}

function registerUser_(body) {
  var email = String(body.email || '').trim().toLowerCase();
  if (!email || email.indexOf('@') < 1) return { ok: false, error: 'invalid email' };
  if (!verifyGoogleToken_(body.id_token, email, body.client_id)) {
    return { ok: false, error: 'google verification failed' };
  }
  var name = String(body.name || '').trim();
  var sub = String(body.sub || '');
  var version = String(body.version || '');
  var stamp = now_();
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  var isNew = false;
  var total = 0;
  try {
    var users = readUsers_();
    var existing = null;
    for (var i = 0; i < users.length; i++) {
      if (String(users[i].email || '').toLowerCase() === email) { existing = users[i]; break; }
    }
    if (existing) {
      if (name) existing.name = name;
      existing.lastLogin = stamp;
      if (version) existing.version = version;
      existing.logins = Number(existing.logins || 0) + 1;
    } else {
      isNew = true;
      users.push({
        email: email,
        name: name,
        sub: sub,
        firstLogin: stamp,
        lastLogin: stamp,
        version: version,
        logins: 1
      });
    }
    total = users.length;
    writeUsers_(users);
  } finally {
    lock.releaseLock();
  }
  if (isNew) {
    try {
      MailApp.sendEmail({
        to: ADMIN_EMAIL,
        subject: 'مستخدم جديد في Hero Code: ' + (name || email),
        body:
          'تم تسجيل مستخدم جديد في تطبيق Hero Code.\n\n' +
          'الاسم: ' + (name || '—') + '\n' +
          'البريد: ' + email + '\n' +
          'الإصدار: ' + (version || '—') + '\n' +
          'الوقت: ' + stamp + '\n' +
          'عدد المستخدمين الكلي: ' + total + '\n'
      });
    } catch (mailErr) {
      // لا نُفشل التسجيل إذا تعذّر إرسال البريد
    }
  }
  return {
    ok: true,
    isNew: isNew,
    role: email === ADMIN_EMAIL.toLowerCase() ? 'admin' : 'user'
  };
}

function listUsers_(email) {
  if (String(email || '').trim().toLowerCase() !== ADMIN_EMAIL.toLowerCase()) {
    return { ok: false, error: 'admin only' };
  }
  var users = readUsers_();
  users.sort(function (a, b) { return String(b.lastLogin || '').localeCompare(String(a.lastLogin || '')); });
  return { ok: true, users: users };
}

function doPost(e) {
  try {
    var body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    if (body.key !== SECRET) return json_({ ok: false, error: 'unauthorized' });
    if (body.action === 'register') return json_(registerUser_(body));
    return json_({ ok: false, error: 'unknown action' });
  } catch (err) {
    return json_({ ok: false, error: String(err) });
  }
}

function doGet(e) {
  try {
    var p = (e && e.parameter) || {};
    if (p.key !== SECRET) return json_({ ok: false, error: 'unauthorized' });
    if (p.action === 'users') return json_(listUsers_(p.email));
    if (p.action === 'ping') return json_({ ok: true, pong: true });
    return json_({ ok: false, error: 'unknown action' });
  } catch (err) {
    return json_({ ok: false, error: String(err) });
  }
}
