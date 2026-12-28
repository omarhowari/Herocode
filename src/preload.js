const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('api', {
  appInfo: () => ipcRenderer.invoke('app:info'),
  authState: () => ipcRenderer.invoke('auth:state'),
  authLogin: () => ipcRenderer.invoke('auth:login'),
  authLogout: () => ipcRenderer.invoke('auth:logout'),
  authUsers: () => ipcRenderer.invoke('auth:users'),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (patch) => ipcRenderer.invoke('settings:set', patch),
  getCatalog: (opts) => ipcRenderer.invoke('catalog:get', opts || {}),
  pickFolder: () => ipcRenderer.invoke('dialog:pickFolder'),
  pickFiles: () => ipcRenderer.invoke('dialog:pickFiles'),
  pickAttachFolder: () => ipcRenderer.invoke('dialog:pickAttachFolder'),
  readFiles: (paths) => ipcRenderer.invoke('files:read', paths),
  openFile: (relPath) => ipcRenderer.invoke('files:open', relPath),
  revealFile: (relPath) => ipcRenderer.invoke('files:reveal', relPath),
  rateMessage: (payload) => ipcRenderer.invoke('feedback:rate', payload),
  getMemory: () => ipcRenderer.invoke('memory:get'),
  openMemory: () => ipcRenderer.invoke('memory:open'),
  memoryStats: () => ipcRenderer.invoke('memory:stats'),
  resetMemory: () => ipcRenderer.invoke('memory:reset'),
  listSessions: () => ipcRenderer.invoke('sessions:list'),
  getSession: (id) => ipcRenderer.invoke('sessions:get', id),
  saveSession: (session) => ipcRenderer.invoke('sessions:save', session),
  saveSessionSync: (session) => ipcRenderer.sendSync('sessions:save-sync', session),
  deleteSession: (id) => ipcRenderer.invoke('sessions:delete', id),
  openExternal: (url) => ipcRenderer.invoke('shell:openExternal', url),
  setWindowTheme: (dark) => ipcRenderer.invoke('window:theme', Boolean(dark)),
  startChat: (payload) => ipcRenderer.invoke('chat:start', payload),
  stopChat: (sessionId) => ipcRenderer.invoke('chat:stop', { sessionId }),
  transcribe: (payload) => ipcRenderer.invoke('speech:transcribe', payload),
  synthesizeSpeech: (payload) => ipcRenderer.invoke('speech:tts', payload || {}),
  respondApproval: (approvalId, decision) => ipcRenderer.invoke('approval:respond', { approvalId, decision }),
  remoteStatus: () => ipcRenderer.invoke('remote:status'),
  remoteSetup: (payload) => ipcRenderer.invoke('remote:setup', payload || {}),
  remoteLogoutAll: () => ipcRenderer.invoke('remote:logoutAll'),
  remoteRestartTunnel: () => ipcRenderer.invoke('remote:restartTunnel'),
  remotePairing: () => ipcRenderer.invoke('remote:pairing'),
  onSessionsRefresh: (cb) => {
    const listener = () => cb();
    ipcRenderer.on('sessions:refresh', listener);
    return () => ipcRenderer.removeListener('sessions:refresh', listener);
  },
  checkUpdate: () => ipcRenderer.invoke('update:check'),
  updateState: () => ipcRenderer.invoke('update:state'),
  installUpdate: () => ipcRenderer.invoke('update:install'),
  onUpdateEvent: (cb) => {
    const listener = (_event, ev) => cb(ev);
    ipcRenderer.on('update:event', listener);
    return () => ipcRenderer.removeListener('update:event', listener);
  },
  onChatEvent: (cb) => {
    const listener = (_event, ev) => cb(ev);
    ipcRenderer.on('chat:event', listener);
    return () => ipcRenderer.removeListener('chat:event', listener);
  },
});

// سحب الملفات وإفلاتها: تحويل كائنات File إلى مسارات حقيقية ثم إبلاغ الصفحة بها
window.addEventListener(
  'drop',
  (e) => {
    const files = e.dataTransfer && e.dataTransfer.files ? Array.from(e.dataTransfer.files) : [];
    if (!files.length) return;
    e.preventDefault();
    const paths = [];
    for (const f of files) {
      try {
        const p = webUtils.getPathForFile(f);
        if (p) paths.push(p);
      } catch {
        /* ملف بدون مسار */
      }
    }
    if (paths.length) window.dispatchEvent(new CustomEvent('hero:drop-files', { detail: paths }));
  },
  true
);
