const { app, BrowserWindow, ipcMain, dialog, shell, session, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const store = require('./lib/store');
const { getCatalog } = require('./lib/catalog');
const { ensureGateway } = require('./lib/gateway');
const { runAgent } = require('./lib/agent');
const { defaultOutputDir } = require('./lib/tools');
const { transcribe, synthesizeSpeech } = require('./lib/speech');
const permissions = require('./lib/permissions');
const { readAttachments } = require('./lib/attach');
const { checkForUpdate, installUpdate } = require('./lib/updater');
const { createRemote } = require('./lib/remote');
const memory = require('./lib/memory');
const auth = require('./lib/auth');

const APP_VERSION = (() => {
  try {
    return require('../package.json').version || app.getVersion();
  } catch {
    return app.getVersion();
  }
})();
const UPDATE_INTERVAL = 6 * 60 * 60 * 1000;
auth.setVersion(APP_VERSION);
store.setUserResolver(() => {
  try {
    const st = auth.getState();
    return st && st.session ? st.session.email : '';
  } catch {
    return '';
  }
});

// مجلد بيانات مستقل لتفادي التعارض مع أي نسخة أخرى
app.setPath('userData', process.env.HERO_USERDATA || path.join(app.getPath('appData'), 'HeroCode'));

let mainWindow = null;
let remote = null;
const activeRuns = new Map(); // sessionId -> AbortController
const pendingApprovals = new Map(); // approvalId -> { resolve, sessionId, sender, scope, workspace, label }
const sessionGrants = new Map(); // sessionId -> Set(ruleKey) للسماح طوال الجلسة

function syncRemoteAccount() {
  if (!remote) return;
  try {
    const st = auth.getState();
    const email = (st.session && st.session.email) || '';
    if (email) remote.ensureEmailAccount(email);
  } catch {
    /* خادم الهاتف اختياري */
  }
}

function sendEvent(sender, ev) {
  try {
    if (sender && !sender.isDestroyed()) sender.send('chat:event', ev);
  } catch {
    /* النافذة أُغلقت */
  }
  if (remote) remote.broadcast(ev);
}

function fmtShort(bytes) {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)}M`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)}K`;
  return `${bytes}B`;
}

/* تصغير صور الفواتير الملتقطة بالهاتف وتحويلها إلى JPEG أنسب للرؤية (حد 2048px) قبل إرسالها للنموذج */
function optimizeAttachments(list) {
  if (!Array.isArray(list)) return list;
  return list.map((a) => {
    if (!a || a.kind !== 'image' || !a.dataUrl) return a;
    try {
      const comma = a.dataUrl.indexOf(',');
      if (comma < 0) return a;
      const buf = Buffer.from(a.dataUrl.slice(comma + 1), 'base64');
      const img = nativeImage.createFromBuffer(buf);
      if (img.isEmpty()) return a;
      const { width, height } = img.getSize();
      const maxDim = 2048;
      const scale = Math.min(1, maxDim / Math.max(width || 1, height || 1));
      const needsResize = scale < 1;
      const heavy = buf.length > 900 * 1024;
      if (!needsResize && !heavy) return a;
      const out = needsResize
        ? img.resize({ width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)), quality: 'best' })
        : img;
      const jpeg = out.toJPEG(86);
      if (!jpeg || !jpeg.length) return a;
      if (!needsResize && buf.length <= jpeg.length) return a;
      return {
        ...a,
        mime: 'image/jpeg',
        dataUrl: `data:image/jpeg;base64,${jpeg.toString('base64')}`,
        optimized: true,
        sizeLabel: `${a.sizeLabel} → ${fmtShort(jpeg.length)}`,
      };
    } catch {
      return a;
    }
  });
}

async function readAttachmentFiles(paths) {
  return optimizeAttachments(await readAttachments(paths, store.getSettings().workspace));
}

/* الملفات الناتجة تُحل بالنسبة لمجلد المشروع، أو مساراً مطلقاً اختاره المستخدم، أو مجلد المخرجات الافتراضي إن تغيّر المجلد بعد إنشاء الملف */
function resolveWorkspaceFile(relPath) {
  const rel = String(relPath || '');
  if (path.isAbsolute(rel)) {
    const target = path.resolve(rel);
    if (!fs.existsSync(target)) throw new Error('الملف غير موجود');
    return target;
  }
  const roots = [store.getSettings().workspace, defaultOutputDir()].filter(Boolean);
  const seen = new Set();
  let first = null;
  for (const rootRaw of roots) {
    const root = path.resolve(rootRaw);
    if (seen.has(root.toLowerCase())) continue;
    seen.add(root);
    const target = path.resolve(root, rel);
    const inner = path.relative(root, target);
    if (!inner || inner.startsWith('..') || path.isAbsolute(inner)) continue;
    if (!first) first = target;
    if (fs.existsSync(target)) return target;
  }
  if (!first) throw new Error('المسار خارج مجلد العمل');
  return first;
}

let lastUpdate = null;

function sendUpdateEvent(ev) {
  try {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('update:event', ev);
  } catch {
    /* النافذة أُغلقت */
  }
}

async function runUpdateCheck() {
  lastUpdate = await checkForUpdate(store.getSettings(), { current: APP_VERSION });
  if (lastUpdate.available) sendUpdateEvent({ type: 'available', update: lastUpdate });
  return lastUpdate;
}

function createWindow() {
  const iconPath = path.join(__dirname, '..', 'assets', 'icon.png');
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 980,
    minHeight: 640,
    backgroundColor: '#071412',
    title: 'Hero Code',
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#071412', symbolColor: '#cdd9d2', height: 38 },
    ...(fs.existsSync(iconPath) ? { icon: iconPath } : {}),
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
    },
  });
  mainWindow.once('ready-to-show', () => mainWindow.show());
  // شريط المهام يبقى باسم التطبيق بغضّ النظر عن عنوان الصفحة
  mainWindow.on('page-title-updated', (e) => e.preventDefault());
  if (process.env.HERO_DEBUG) {
    mainWindow.webContents.on('console-message', (e) => {
      console.log('[renderer]', e.message, `(${e.sourceId}:${e.lineNumber})`);
    });
    mainWindow.webContents.on('did-fail-load', (_e, code, desc) => console.log('[did-fail-load]', code, desc));
    mainWindow.webContents.on('render-process-gone', (_e, d) => console.log('[render-gone]', d));
  }
  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function abortAll() {
  for (const [sessionId, ac] of activeRuns) {
    try {
      ac.abort();
    } catch {
      /* ignore */
    }
    activeRuns.delete(sessionId);
  }
  for (const [id, p] of pendingApprovals) {
    pendingApprovals.delete(id);
    try {
      p.resolve(false);
    } catch {
      /* ignore */
    }
  }
}

/* ------------------------------- IPC ------------------------------- */

ipcMain.handle('app:info', () => ({
  version: APP_VERSION,
  platform: process.platform,
  dataDir: store.dataDir(),
}));

ipcMain.handle('auth:state', () => auth.getState());
ipcMain.handle('auth:login', async () => {
  const res = await auth.login();
  syncRemoteAccount();
  return res;
});
ipcMain.handle('auth:logout', () => auth.logout());
ipcMain.handle('auth:users', () => auth.listUsers());

ipcMain.handle('update:check', async () => {  try {
    return await runUpdateCheck();
  } catch (err) {
    return { configured: false, available: false, error: String((err && err.message) || err) };
  }
});

ipcMain.handle('update:state', () => lastUpdate);

ipcMain.handle('update:install', async () => {
  if (!lastUpdate || !lastUpdate.available) throw new Error('لا يوجد تحديث متوفر الآن');
  let lastProgress = 0;
  const res = await installUpdate(lastUpdate, {
    onProgress: (received, total) => {
      const now = Date.now();
      const done = total && received >= total;
      if (!done && now - lastProgress < 150) return;
      lastProgress = now;
      sendUpdateEvent({ type: 'progress', received, total });
    },
  });
  setTimeout(() => {
    abortAll();
    app.quit();
  }, 700);
  return res;
});

ipcMain.handle('settings:get', () => store.getSettings());

ipcMain.handle('settings:set', (_e, patch) => store.saveSettings(patch || {}));

ipcMain.handle('catalog:get', async (_e, opts) => {
  const settings = store.getSettings();
  try {
    await ensureGateway(settings);
  } catch {
    /* البوابة المحلية اختيارية */
  }
  return getCatalog(settings, { refresh: Boolean(opts && opts.refresh) });
});

ipcMain.handle('dialog:pickFolder', async () => {
  const win = BrowserWindow.getFocusedWindow() || mainWindow;
  const res = await dialog.showOpenDialog(win, {
    title: 'اختر مجلد المشروع',
    properties: ['openDirectory', 'createDirectory'],
  });
  if (res.canceled || !res.filePaths.length) return null;
  const dir = res.filePaths[0];
  store.saveSettings({ workspace: dir });
  return dir;
});

ipcMain.handle('dialog:pickFiles', async () => {
  const win = BrowserWindow.getFocusedWindow() || mainWindow;
  const res = await dialog.showOpenDialog(win, {
    title: 'أرفق ملفات للمحادثة (PDF أو Word أو صور أو نصوص)',
    buttonLabel: 'إرفاق',
    properties: ['openFile', 'multiSelections'],
    filters: [
      { name: 'كل الملفات', extensions: ['*'] },
      { name: 'مستندات PDF', extensions: ['pdf'] },
      { name: 'مستندات Word', extensions: ['docx', 'docm'] },
      { name: 'صور', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'] },
      { name: 'برمجية ونصوص', extensions: ['js', 'ts', 'tsx', 'jsx', 'py', 'go', 'rs', 'java', 'c', 'cpp', 'cs', 'php', 'html', 'css', 'json', 'md', 'txt', 'csv', 'yml', 'yaml', 'sh', 'ps1', 'sql'] },
    ],
  });
  if (res.canceled || !res.filePaths.length) return [];
  return await readAttachmentFiles(res.filePaths);
});

ipcMain.handle('dialog:pickAttachFolder', async () => {
  const win = BrowserWindow.getFocusedWindow() || mainWindow;
  const res = await dialog.showOpenDialog(win, {
    title: 'اختر مجلداً لإرفاق ملفاته (PDF أو Word أو صور أو نصوص)',
    buttonLabel: 'إرفاق المجلد',
    properties: ['openDirectory'],
  });
  if (res.canceled || !res.filePaths.length) return [];
  return await readAttachmentFiles(res.filePaths);
});

ipcMain.handle('files:read', async (_e, paths) => {
  const list = Array.isArray(paths) ? paths.slice(0, 20) : [];
  return await readAttachmentFiles(list);
});

ipcMain.handle('files:open', async (_e, relPath) => {
  try {
    const target = resolveWorkspaceFile(relPath);
    if (!fs.existsSync(target)) return { ok: false, error: 'الملف غير موجود' };
    const err = await shell.openPath(target);
    return { ok: !err, error: err || '' };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});

ipcMain.handle('files:reveal', (_e, relPath) => {
  try {
    const target = resolveWorkspaceFile(relPath);
    if (!fs.existsSync(target)) return { ok: false, error: 'الملف غير موجود' };
    shell.showItemInFolder(target);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});

ipcMain.handle('sessions:list', () => store.listSessions());
ipcMain.handle('sessions:get', (_e, id) => store.getSession(id));
ipcMain.handle('sessions:save', (_e, session) => {
  const saved = store.saveSession(session);
  if (remote && saved && saved.id) {
    try {
      remote.notifySessionSaved(saved.id);
    } catch {
      /* تجاهل */
    }
  }
  return saved;
});
ipcMain.on('sessions:save-sync', (e, session) => {
  try {
    const saved = store.saveSession(session);
    if (remote && saved && saved.id) {
      try {
        remote.notifySessionSaved(saved.id);
      } catch {
        /* تجاهل */
      }
    }
    e.returnValue = true;
  } catch {
    e.returnValue = false;
  }
});
ipcMain.handle('sessions:delete', (_e, id) => {
  sessionGrants.delete(id);
  return store.deleteSession(id);
});

/* ------------------------- الذاكرة والتعلّم ------------------------- */

function currentMemoryWorkspace() {
  return store.getSettings().workspace || defaultOutputDir();
}

ipcMain.handle('feedback:rate', (_e, payload) => {
  const { sessionId, index, rating, modelKey, task } = payload || {};
  const r = Number(rating) > 0 ? 1 : Number(rating) < 0 ? -1 : 0;
  if (!r) return { ok: false };
  try {
    memory.recordThumb({ modelKey, task, rating: r });
  } catch {
    /* إحصاءات اختيارية */
  }
  if (sessionId && Number.isInteger(index)) {
    const s = store.getSession(sessionId);
    if (s && Array.isArray(s.messages) && s.messages[index] && s.messages[index].role === 'assistant') {
      s.messages[index].rating = r;
      store.saveSession(s);
    }
  }
  return { ok: true };
});

ipcMain.handle('memory:get', async () => {
  const ws = currentMemoryWorkspace();
  const m = await memory.readMemory(ws);
  return { path: m.path, workspace: ws, exists: m.exists, counts: m.counts, sections: m.sections };
});

ipcMain.handle('memory:open', async () => {
  const ws = currentMemoryWorkspace();
  const p = memory.memoryPath(ws);
  if (!fs.existsSync(p)) return { ok: false, error: `لا يوجد ملف ${memory.MEMORY_FILE} بعد — سيُنشأ أول مرة يطلب Hero حفظ معلومة، أو أنشئه بنفسك.` };
  const err = await shell.openPath(p);
  return { ok: !err, error: err || '' };
});

ipcMain.handle('memory:stats', () => memory.statsSummary());
ipcMain.handle('memory:reset', () => memory.resetStats());

ipcMain.handle('shell:openExternal', (_e, url) => {
  const u = String(url || '');
  if (/^https?:\/\//i.test(u)) shell.openExternal(u);
});

ipcMain.handle('window:theme', (_e, dark) => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  try {
    mainWindow.setBackgroundColor(dark ? '#071412' : '#f7f4f0');
    mainWindow.setTitleBarOverlay({
      color: dark ? '#071412' : '#f7f4f0',
      symbolColor: dark ? '#cdd9d2' : '#0f231f',
      height: 38,
    });
  } catch {
    /* غير مدعوم على بعض الأنظمة */
  }
});

function saveApprovalRule(type, scope, label) {
  const rules = permissions.sanitizeRules(store.getSettings().approvalRules);
  const next = permissions.withRule(rules, type, scope, label);
  try {
    store.saveSettings({ approvalRules: next });
  } catch {
    /* تجاهل فشل الحفظ */
  }
  return next;
}

function grantSessionScope(sessionId, scope) {
  if (!sessionId || !scope) return;
  const key = permissions.ruleKey(scope);
  if (!key) return;
  let set = sessionGrants.get(sessionId);
  if (!set) {
    set = new Set();
    sessionGrants.set(sessionId, set);
  }
  set.add(key);
}

function resolveApprovalById(approvalId, decisionInput) {
  const p = pendingApprovals.get(approvalId);
  if (!p) return false;
  const decision = permissions.normalizeDecision(decisionInput) || 'reject';
  const approved = permissions.decisionApproved(decision);
  if (p.scope) {
    if (decision === 'always') {
      const broad =
        p.scope.kind === 'file'
          ? { kind: 'file', match: '*', cwd: '' }
          : { kind: 'command', match: '*', cwd: '*' };
      saveApprovalRule(
        'allow',
        broad,
        p.scope.kind === 'file' ? 'السماح الدائم لكل تعديلات الملفات' : 'السماح الدائم لكل أوامر الطرفية'
      );
    } else if (decision === 'deny') saveApprovalRule('deny', p.scope, p.label);
    else if (decision === 'session') grantSessionScope(p.sessionId, p.scope);
  }
  pendingApprovals.delete(approvalId);
  sendEvent(p.sender, { type: 'approval-resolved', sessionId: p.sessionId, approvalId, approved, decision });
  p.resolve(approved);
  return true;
}

function stopSession(sessionId) {
  if (!sessionId) return false;
  const ac = activeRuns.get(sessionId);
  if (ac) ac.abort();
  for (const [id, p] of pendingApprovals) {
    if (p.sessionId === sessionId) {
      pendingApprovals.delete(id);
      try {
        p.resolve(false);
      } catch {
        /* ignore */
      }
    }
  }
  return true;
}

ipcMain.handle('approval:respond', (_e, payload) => {
  const { approvalId, approved, decision } = payload || {};
  return resolveApprovalById(approvalId, decision !== undefined ? decision : approved);
});

ipcMain.handle('chat:stop', (_e, payload) => {
  const sessionId = payload && payload.sessionId;
  return stopSession(sessionId);
});

ipcMain.handle('speech:transcribe', async (_e, payload) => {
  const raw = payload && payload.audio;
  const audio = Buffer.isBuffer(raw) ? raw : Buffer.from(raw instanceof ArrayBuffer ? new Uint8Array(raw) : raw || []);
  return transcribe({ audio, mime: (payload && payload.mime) || 'audio/webm', settings: store.getSettings() });
});

ipcMain.handle('speech:tts', async (_e, payload) => {
  try {
    if (typeof synthesizeSpeech !== 'function') return { ok: false, error: 'TTS غير متاح' };
    const text = String((payload && payload.text) || '').trim();
    if (!text) return { ok: false, error: 'النص فارغ' };
    const lang = String((payload && payload.lang) || store.getSettings().voiceLang || 'ar-SA');
    const res = await synthesizeSpeech({ text: text.slice(0, 200), lang });
    return { ok: true, mime: res.mime, audio: res.audio };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});

async function runChat(payload, sender) {
  const { sessionId, history, modelKey, workspace } = payload || {};
  const reqAutoRoute = payload && typeof payload.autoRoute === 'boolean' ? payload.autoRoute : null;
  const reqAutoFailover = payload && typeof payload.autoFailover === 'boolean' ? payload.autoFailover : null;
  if (!sessionId || !Array.isArray(history)) throw new Error('طلب غير صالح');
  if (activeRuns.has(sessionId)) throw new Error('هناك طلب قيد التنفيذ بالفعل في هذه الجلسة');
  if (auth.isConfigured() && !(auth.getState().session)) {
    throw new Error('يجب تسجيل الدخول بحساب Google أولاً للمتابعة');
  }

  const settings = store.getSettings();
  try {
    await ensureGateway(settings);
  } catch {
    /* البوابة المحلية اختيارية */
  }
  const ac = new AbortController();
  activeRuns.set(sessionId, ac);

  const emit = (ev) => sendEvent(sender, ev);

  const runWorkspace = workspace || settings.workspace || defaultOutputDir();
  const askApproval = (req) =>
    new Promise((resolve) => {
      if (ac.signal.aborted) return resolve(false);
      const scope = permissions.scopeForRequest(req, runWorkspace);
      if (scope) {
        let hit = null;
        try {
          hit = permissions.matchRules(store.getSettings().approvalRules, scope);
        } catch {
          hit = null;
        }
        if (hit === 'deny') {
          emit({ type: 'notice', sessionId, notice: 'تم رفض هذا الطلب تلقائياً حسب صلاحياتك المحفوظة.' });
          return resolve(false);
        }
        if (hit === 'allow') return resolve(true);
        const grants = sessionGrants.get(sessionId);
        if (grants && grants.has(permissions.ruleKey(scope))) return resolve(true);
      }
      const approvalId = crypto.randomUUID();
      pendingApprovals.set(approvalId, {
        resolve,
        sessionId,
        sender,
        scope,
        workspace: runWorkspace,
        label: permissions.requestLabel(req, scope),
      });
      emit({ type: 'approval-request', sessionId, approval: { id: approvalId, ...req } });
    });

  try {
    return await runAgent({
      sessionId,
      history,
      modelKey,
      workspace: workspace || settings.workspace || null,
      settings,
      emit,
      askApproval,
      signal: ac.signal,
      autoRoute: reqAutoRoute !== null ? reqAutoRoute : settings.autoModel !== false,
      autoFailover: reqAutoFailover !== null ? reqAutoFailover : settings.autoFailover !== false,
    });
  } finally {
    activeRuns.delete(sessionId);
    for (const [id, p] of pendingApprovals) {
      if (p.sessionId === sessionId) {
        pendingApprovals.delete(id);
        try {
          p.resolve(false);
        } catch {
          /* ignore */
        }
      }
    }
  }
}

ipcMain.handle('chat:start', async (event, payload) => {
  const sessionId = payload && payload.sessionId;
  let result;
  try {
    result = await runChat(payload, event.sender);
  } catch (err) {
    if (remote && sessionId) remote.runDone(sessionId, { stopReason: 'error', messages: (payload && payload.history) || [] }, { deferDrain: true });
    throw err;
  }
  if (sessionId && result && Array.isArray(result.messages)) {
    try {
      const session = store.getSession(sessionId);
      if (session) {
        session.messages = result.messages;
        if (result.model && result.model.key) session.model = result.model.key;
        session.updatedAt = Date.now();
        store.saveSession(session);
      }
    } catch {
      /* تجاهل */
    }
  }
  if (remote && sessionId) remote.runDone(sessionId, result, { deferDrain: true });
  return result;
});

ipcMain.handle('remote:status', () => {
  if (!remote) return { configured: false, serverRunning: false };
  syncRemoteAccount();
  return remote.status();
});

ipcMain.handle('remote:setup', (_e, payload) => {
  if (!remote) throw new Error('خادم الهاتف غير جاهز');
  const session = auth.getState().session;
  const email = (session && session.email) || (payload && payload.email) || '';
  return remote.setupAccount(payload && payload.username, payload && payload.password, email);
});

ipcMain.handle('remote:logoutAll', () => (remote ? remote.logoutAll() : null));

ipcMain.handle('remote:restartTunnel', () => (remote ? remote.restartTunnel() : null));

ipcMain.handle('remote:pairing', () => {
  if (!remote) throw new Error('خادم الهاتف غير جاهز');
  syncRemoteAccount();
  return remote.createPairing();
});

/* ------------------------------- lifecycle ------------------------------- */

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    try {
      session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
        callback(permission === 'media' || permission === 'audioCapture' || permission === 'clipboard-sanitized-write');
      });
    } catch {
      /* غير مدعوم */
    }
    createWindow();
    remote = createRemote({
      dataDir: store.dataDir(),
      version: APP_VERSION,
      store,
      startRun: (payload) => runChat(payload, null),
      stopRun: (sessionId) => stopSession(sessionId),
      processAttachmentFiles: (paths) => readAttachmentFiles(paths),
      resolveApproval: (approvalId, decision) => resolveApprovalById(approvalId, decision),
      isRunning: (sessionId) => activeRuns.has(sessionId),
      getCatalog: async () => {
        const s = store.getSettings();
        try {
          await ensureGateway(s);
        } catch {
          /* البوابة المحلية اختيارية */
        }
        return getCatalog(s);
      },
      onSessionsChange: () => {
        try {
          if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('sessions:refresh');
        } catch {
          /* النافذة أُغلقت */
        }
      },
      getEmail: () => {
        try {
          const st = auth.getState();
          return (st.session && st.session.email) || '';
        } catch {
          return '';
        }
      },
    });
    remote.start()
      .then(() => syncRemoteAccount())
      .catch(() => {});
    ensureGateway(store.getSettings()).catch(() => {});
    setTimeout(() => {
      runUpdateCheck().catch(() => {});
    }, 4000);
    setInterval(() => {
      runUpdateCheck().catch(() => {});
    }, UPDATE_INTERVAL);
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('before-quit', () => {
    abortAll();
    if (remote) remote.stop();
  });

  app.on('window-all-closed', () => {
    abortAll();
    if (process.platform !== 'darwin') app.quit();
  });
}
