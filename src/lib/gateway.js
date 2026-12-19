/* تشغيل بوابة FreeLLMAPI المحلية تلقائياً إن كانت مضمّنة مع التطبيق أو مثبتة على الجهاز */
const fs = require('fs');
const path = require('path');
const net = require('net');
const { spawn } = require('child_process');

const DEFAULT_URL = 'http://127.0.0.1:31415/v1';

function gatewayTarget(settings) {
  const raw = String((settings && settings.freeLlmUrl) || DEFAULT_URL);
  try {
    const u = new URL(raw);
    const local = ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(u.hostname);
    const port = Number(u.port) || (u.protocol === 'https:' ? 443 : 80);
    return { local, host: u.hostname === 'localhost' ? '127.0.0.1' : u.hostname.replace(/^\[|\]$/g, ''), port };
  } catch {
    return { local: true, host: '127.0.0.1', port: 31415 };
  }
}

function isListening(host, port, timeout = 400) {
  return new Promise((resolve) => {
    let done = false;
    let socket = null;
    const finish = (v) => {
      if (done) return;
      done = true;
      try {
        if (socket) socket.destroy();
      } catch {
        /* ignore */
      }
      resolve(v);
    };
    socket = net.connect({ host, port });
    socket.setTimeout(timeout);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
  });
}

function findGatewayExe() {
  const candidates = [
    process.env.HERO_GATEWAY_EXE,
    path.join(path.dirname(process.execPath), 'freellmapi', 'FreeLLMAPI.exe'),
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Programs', 'freellmapi-desktop', 'FreeLLMAPI.exe') : null,
  ].filter(Boolean);
  for (const c of candidates) {
    try {
      if (fs.existsSync(c)) return c;
    } catch {
      /* تجاهل */
    }
  }
  return null;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let lastSpawnAt = 0;
let pending = null;

async function waitUp(t, ms) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    await sleep(350);
    if (await isListening(t.host, t.port, 300)) return true;
  }
  return false;
}

/* إن كانت البوابة محلية ومتوقفة نشغّلها وننتظر حتى تستمع (وإلا نرجع فوراً) */
async function ensureGateway(settings, { waitMs = 6000 } = {}) {
  const t = gatewayTarget(settings);
  if (!t.local) return { ok: true, local: false, running: false };
  if (await isListening(t.host, t.port)) return { ok: true, local: true, running: true };
  if (pending) return pending;
  const exe = findGatewayExe();
  if (!exe) return { ok: false, local: true, running: false, error: 'gateway-missing' };
  let spawned = false;
  if (Date.now() - lastSpawnAt > 15000) {
    lastSpawnAt = Date.now();
    try {
      const child = spawn(exe, [], { detached: true, stdio: 'ignore' });
      child.unref();
      spawned = true;
    } catch (err) {
      return { ok: false, local: true, running: false, error: String((err && err.message) || err) };
    }
  }
  pending = waitUp(t, waitMs)
    .then((up) => ({ ok: true, local: true, running: up, spawned, exe }))
    .finally(() => {
      pending = null;
    });
  return pending;
}

module.exports = { DEFAULT_URL, gatewayTarget, isListening, findGatewayExe, ensureGateway };
