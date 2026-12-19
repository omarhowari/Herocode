const fs = require('fs');
const path = require('path');
const { app } = require('electron');

let baseDir = null;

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

function sessionsDir() {
  const dir = path.join(dataDir(), 'sessions');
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
  try {
    const raw = JSON.parse(fs.readFileSync(settingsPath(), 'utf8'));
    return {
      ...DEFAULT_SETTINGS,
      ...raw,
      apiKeys: { ...(raw.apiKeys || {}) },
      customProviders: Array.isArray(raw.customProviders) ? raw.customProviders : [],
    };
  } catch {
    return { ...DEFAULT_SETTINGS, apiKeys: {}, customProviders: [] };
  }
}

function saveSettings(patch) {
  const next = { ...getSettings(), ...patch };
  if (patch && patch.apiKeys) next.apiKeys = { ...patch.apiKeys };
  fs.writeFileSync(settingsPath(), JSON.stringify(next, null, 2), 'utf8');
  return next;
}

function sessionFile(id) {
  const safe = String(id).replace(/[^a-zA-Z0-9_-]/g, '');
  return path.join(sessionsDir(), `${safe}.json`);
}

function listSessions() {
  const dir = sessionsDir();
  const items = [];
  for (const file of fs.readdirSync(dir)) {
    if (!file.endsWith('.json')) continue;
    try {
      const s = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
      items.push({
        id: s.id,
        title: s.title || 'جلسة جديدة',
        createdAt: s.createdAt || 0,
        updatedAt: s.updatedAt || 0,
        model: s.model || null,
        workspace: s.workspace || null,
        count: Array.isArray(s.messages) ? s.messages.length : 0,
      });
    } catch {
      /* تجاهل الملفات التالفة */
    }
  }
  items.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  return items;
}

function getSession(id) {
  try {
    return JSON.parse(fs.readFileSync(sessionFile(id), 'utf8'));
  } catch {
    return null;
  }
}

function saveSession(session) {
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
  fs.writeFileSync(sessionFile(session.id), JSON.stringify(clean, null, 2), 'utf8');
  return clean;
}

function deleteSession(id) {
  try {
    fs.unlinkSync(sessionFile(id));
    return true;
  } catch {
    return false;
  }
}

module.exports = {
  dataDir,
  cacheDir,
  DEFAULT_SETTINGS,
  getSettings,
  saveSettings,
  listSessions,
  getSession,
  saveSession,
  deleteSession,
};
