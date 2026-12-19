const fs = require('fs');
const path = require('path');
const { app } = require('electron');
const authConfig = require('./auth-config');
const permissions = require('./permissions');

let baseDir = null;
let userResolver = null;

function dataDir() {
  if (!baseDir) {
    baseDir = app.getPath('userData');
    fs.mkdirSync(baseDir, { recursive: true });
  }
  return baseDir;
}

function cacheDir() {
  const dir = path.join(dataDir(), 'cache');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function setUserResolver(fn) {
  userResolver = typeof fn === 'function' ? fn : null;
}

function currentUser() {
  try {
    const email = userResolver ? userResolver() : '';
    return String(email || '').trim().toLowerCase();
  } catch {
    return '';
  }
}

function userRoot(email) {
  const safe = String(email || '').trim().toLowerCase().replace(/[^a-z0-9@._+-]/g, '_');
  return path.join(dataDir(), 'users', safe || '_');
}

function userStatePath(email) {
  return path.join(userRoot(email), 'state.json');
}

function readUserState(email) {
  try {
    const s = JSON.parse(fs.readFileSync(userStatePath(email), 'utf8'));
    return s && typeof s === 'object' ? s : {};
  } catch {
    return {};
  }
}

function writeUserState(email, patch) {
  const next = { ...readUserState(email), ...(patch || {}) };
  fs.mkdirSync(userRoot(email), { recursive: true });
  fs.writeFileSync(userStatePath(email), JSON.stringify(next, null, 2), 'utf8');
  return next;
}

/* نقل جلسات الإصدارات السابقة (قبل تعدد المستخدمين) إلى حساب الأدمن مرة واحدة */
function migrateLegacyForAdmin(email) {
  const admin = String(authConfig.adminEmail || '').trim().toLowerCase();
  if (!email || email !== admin) return;
  const legacy = path.join(dataDir(), 'sessions');
  if (!fs.existsSync(legacy)) return;
  const target = path.join(userRoot(email), 'sessions');
  try {
    const files = fs.readdirSync(legacy);
    if (files.some((f) => f.endsWith('.json'))) {
      fs.mkdirSync(target, { recursive: true });
      for (const file of files) {
        if (!file.endsWith('.json')) continue;
        const src = path.join(legacy, file);
        const dst = path.join(target, file);
        if (!fs.existsSync(dst)) {
          try {
            fs.renameSync(src, dst);
          } catch {
            fs.copyFileSync(src, dst);
            try {
              fs.unlinkSync(src);
            } catch {
              /* تجاهل */
            }
          }
        }
      }
    }
    if (fs.readdirSync(legacy).length === 0) {
      try {
        fs.rmdirSync(legacy);
      } catch {
        /* تجاهل */
      }
    }
  } catch {
    /* تجاهل */
  }
  const state = readUserState(email);
  if (!state.lastSessionId) {
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(dataDir(), 'settings.json'), 'utf8'));
      const last = raw && raw.lastSessionId;
      if (last && fs.existsSync(sessionFileIn(path.join(userRoot(email), 'sessions'), last))) {
        writeUserState(email, { lastSessionId: last });
      }
    } catch {
      /* تجاهل */
    }
  }
}

function legacySessionsDir() {
  const dir = path.join(dataDir(), 'sessions');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function sessionsDir(email) {
  const user = String(email != null ? email : currentUser()).trim().toLowerCase();
  if (!user) return legacySessionsDir();
  migrateLegacyForAdmin(user);
  const dir = path.join(userRoot(user), 'sessions');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

const DEFAULT_SETTINGS = {
  apiKeys: {},
  model: null,
  workspace: null,
  ollamaUrl: 'http://localhost:11434',
  lmstudioUrl: 'http://127.0.0.1:1234',
  freeLlmUrl: 'http://127.0.0.1:31415/v1',
  updateUrl: '',
  autoApproveEdits: false,
  approvalRules: { allow: [], deny: [] },
  autoModel: true,
  autoFailover: true,
  routeTier: 'auto',
  useMemory: true,
  learnRouting: true,
  speakReplies: false,
  voiceLang: 'ar-SA',
  theme: 'dark',
  customProviders: [],
  lastSessionId: null,
};

function settingsPath() {
  return path.join(dataDir(), 'settings.json');
}

function getSettings() {
  let raw = {};
  try {
    raw = JSON.parse(fs.readFileSync(settingsPath(), 'utf8')) || {};
  } catch {
    raw = {};
  }
  const merged = {
    ...DEFAULT_SETTINGS,
    ...raw,
    apiKeys: { ...(raw.apiKeys || {}) },
    customProviders: Array.isArray(raw.customProviders) ? raw.customProviders : [],
    approvalRules: permissions.sanitizeRules(raw.approvalRules),
  };
  const user = currentUser();
  if (user) {
    migrateLegacyForAdmin(user);
    const state = readUserState(user);
    if (state.lastSessionId) merged.lastSessionId = state.lastSessionId;
    else {
      const items = listSessions(user);
      merged.lastSessionId = items.length ? items[0].id : null;
    }
  }
  return merged;
}

function saveSettings(patch) {
  const user = currentUser();
  const incoming = { ...(patch || {}) };
  if (user && Object.prototype.hasOwnProperty.call(incoming, 'lastSessionId')) {
    try {
      writeUserState(user, { lastSessionId: incoming.lastSessionId || null });
    } catch {
      /* تجاهل */
    }
    delete incoming.lastSessionId;
  }
  const next = { ...getSettings(), ...incoming };
  if (incoming.apiKeys) next.apiKeys = { ...incoming.apiKeys };
  next.approvalRules = permissions.sanitizeRules(next.approvalRules);
  fs.writeFileSync(settingsPath(), JSON.stringify(next, null, 2), 'utf8');
  return next;
}

function sessionFileIn(dir, id) {
  const safe = String(id).replace(/[^a-zA-Z0-9_-]/g, '');
  return path.join(dir, `${safe}.json`);
}

function sessionFile(id, email) {
  return sessionFileIn(sessionsDir(email), id);
}

function listSessions(email) {
  const dir = sessionsDir(email);
  const items = [];
  for (const file of fs.readdirSync(dir)) {
    if (!file.endsWith('.json')) continue;
    try {
      const s = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
      const msgCount = Array.isArray(s.messages) ? s.messages.length : 0;
      if (!msgCount) continue;
      items.push({
        id: s.id,
        title: s.title || 'جلسة جديدة',
        createdAt: s.createdAt || 0,
        updatedAt: s.updatedAt || 0,
        model: s.model || null,
        workspace: s.workspace || null,
        count: msgCount,
      });
    } catch {
      /* تجاهل الملفات التالفة */
    }
  }
  items.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  return items;
}

function getSession(id, email) {
  try {
    return JSON.parse(fs.readFileSync(sessionFile(id, email), 'utf8'));
  } catch {
    return null;
  }
}

function saveSession(session, email) {
  if (!session || !session.id) throw new Error('جلسة غير صالحة');
  const clean = {
    id: session.id,
    title: session.title || 'جلسة جديدة',
    createdAt: session.createdAt || Date.now(),
    updatedAt: session.updatedAt || Date.now(),
    model: session.model || null,
    workspace: session.workspace || null,
    messages: Array.isArray(session.messages) ? session.messages : [],
  };
  fs.writeFileSync(sessionFile(session.id, email), JSON.stringify(clean, null, 2), 'utf8');
  return clean;
}

function deleteSession(id, email) {
  try {
    fs.unlinkSync(sessionFile(id, email));
    return true;
  } catch {
    return false;
  }
}

module.exports = {
  dataDir,
  cacheDir,
  sessionsDir,
  setUserResolver,
  DEFAULT_SETTINGS,
  getSettings,
  saveSettings,
  listSessions,
  getSession,
  saveSession,
  deleteSession,
};
