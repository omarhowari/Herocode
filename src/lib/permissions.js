/* صلاحيات الموافقة: السماح مرة واحدة / دائماً / للجلسة / الرفض / الرفض الدائم
   تُحفظ القواعد في settings.approvalRules وتُطابق مع كل طلب إذن جديد. */
const path = require('path');

const DECISIONS = ['once', 'always', 'session', 'reject', 'deny'];
const ALLOW = new Set(['once', 'always', 'session']);
const MAX_RULES = 200;

function normalizeDecision(value) {
  if (value === true) return 'once';
  if (value === false) return 'reject';
  if (value == null) return null;
  const s = String(value).trim().toLowerCase();
  if (DECISIONS.includes(s)) return s;
  if (s === 'true' || s === 'approve' || s === 'approved' || s === 'allow' || s === 'allow_once') return 'once';
  if (s === 'false' || s === 'reject_once' || s === 'rejected') return 'reject';
  if (s === 'allow_always' || s === 'always_allow') return 'always';
  if (s === 'allow_session' || s === 'session_allow') return 'session';
  if (s === 'deny_always' || s === 'always_deny' || s === 'block_always') return 'deny';
  return null;
}

function decisionApproved(decision) {
  return ALLOW.has(decision);
}

function normPath(p) {
  const normalized = path.normalize(String(p || ''));
  const trimmed = normalized.replace(/[\\/]+$/, '') || normalized;
  return process.platform === 'win32' ? trimmed.toLowerCase() : trimmed;
}

function normalizeWorkspace(workspace) {
  return workspace ? normPath(path.resolve(String(workspace))) : '';
}

function resolveTarget(workspace, p) {
  const raw = String(p || '').trim();
  if (!raw) return '';
  if (path.isAbsolute(raw)) return path.resolve(raw);
  if (!workspace) return path.resolve(raw);
  return path.resolve(String(workspace), raw);
}

function normalizeCommand(cmd) {
  return String(cmd || '').trim().replace(/\s+/g, ' ');
}

function hasShellMeta(text) {
  let quote = null;
  const s = String(text || '');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quote) {
      if (quote === '"' && ch === '\\' && i + 1 < s.length) i++;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === ';' || ch === '|' || ch === '\n' || ch === '\r' || ch === '`') return true;
    if (ch === '&' && s[i - 1] !== '>' && s[i - 1] !== '<') return true;
    if ((ch === '$' || ch === '<') && s[i + 1] === '(') return true;
  }
  return false;
}

function commandProgram(cmd) {
  const norm = normalizeCommand(cmd);
  if (!norm) return '';
  let token = '';
  let rest = '';
  if (norm[0] === '"' || norm[0] === "'") {
    const q = norm[0];
    const end = norm.indexOf(q, 1);
    if (end < 0) return '';
    token = norm.slice(1, end);
    rest = norm.slice(end + 1).trim();
  } else {
    const sp = norm.indexOf(' ');
    token = sp < 0 ? norm : norm.slice(0, sp);
    rest = sp < 0 ? '' : norm.slice(sp + 1).trim();
  }
  if (!token || hasShellMeta(rest)) return '';
  const base = token.replace(/\\/g, '/').split('/').pop().toLowerCase();
  const clean = base.replace(/\.(exe|cmd|bat|com)$/i, '');
  return /^[a-z0-9._-]+$/i.test(clean) ? clean : '';
}

function normalizeCwd(workspace, cwd) {
  const raw = String(cwd || '.').trim() || '.';
  return normPath(resolveTarget(workspace, raw));
}

function scopeForRequest(req, workspace) {
  if (!req || typeof req !== 'object') return null;
  if (req.kind === 'command') {
    const command = normalizeCommand(req.command);
    if (!command) return null;
    return { kind: 'command', match: command, cwd: normalizeCwd(workspace, req.cwd) };
  }
  if (req.kind === 'write' || req.kind === 'edit' || req.kind === 'xlsx') {
    if (!req.path) return null;
    const full = resolveTarget(workspace, req.path);
    if (!full) return null;
    return { kind: 'file', match: normPath(full) };
  }
  return null;
}

function ruleKey(rule) {
  if (!rule || !rule.kind || typeof rule.match !== 'string') return '';
  if (rule.kind === 'command') return `command|${rule.cwd || ''}|${normalizeCommand(rule.match)}`;
  return `file|${rule.match}`;
}

function sanitizeRules(raw) {
  const out = { allow: [], deny: [] };
  for (const type of ['allow', 'deny']) {
    const list = raw && Array.isArray(raw[type]) ? raw[type] : [];
    const seen = new Set();
    for (const r of list) {
      if (!r || typeof r !== 'object' || typeof r.match !== 'string' || !r.match.trim()) continue;
      const kind = r.kind === 'command' ? 'command' : r.kind === 'file' ? 'file' : null;
      if (!kind) continue;
      const rule = {
        id: String(r.id || '').slice(0, 80) || `rule-${out[type].length + 1}`,
        kind,
        match: kind === 'command' ? normalizeCommand(r.match) : String(r.match),
        cwd: kind === 'command' ? String(r.cwd || '') : '',
        label: String(r.label || r.match).slice(0, 300),
        createdAt: Number(r.createdAt) || Date.now(),
      };
      if (!rule.match) continue;
      const key = ruleKey(rule);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out[type].push(rule);
      if (out[type].length >= MAX_RULES) break;
    }
  }
  return out;
}

function ruleMatches(scope, rule, broadCommand = false) {
  if (!scope || !rule || rule.kind !== scope.kind) return false;
  if (rule.match === '*') return true;
  if (scope.kind === 'command') {
    if (String(scope.cwd || '') !== String(rule.cwd || '')) return false;
    const a = normalizeCommand(scope.match);
    const b = normalizeCommand(rule.match);
    if (a === b) return true;
    if (!broadCommand) return false;
    const pa = commandProgram(a);
    const pb = commandProgram(b);
    return Boolean(pa && pb && pa === pb);
  }
  return scope.match === rule.match;
}

function matchRules(rules, scope) {
  const clean = sanitizeRules(rules);
  if (!scope) return null;
  if (clean.deny.some((r) => ruleMatches(scope, r, false))) return 'deny';
  if (clean.allow.some((r) => ruleMatches(scope, r, true))) return 'allow';
  return null;
}

function requestLabel(req, scope) {
  if (!scope) return 'إجراء';
  if (scope.kind === 'command') {
    const base = scope.cwd ? path.basename(scope.cwd) : '';
    return `أمر الطرفية: ${scope.match.slice(0, 140)}${base ? ` (في ${base})` : ''}`;
  }
  const rel = req && req.path ? String(req.path) : scope.match;
  return `تعديل الملف: ${rel}`;
}

function withRule(rules, type, scope, label, id) {
  const clean = sanitizeRules(rules);
  if (!scope || (type !== 'allow' && type !== 'deny')) return clean;
  const key = ruleKey(scope);
  clean[type] = clean[type].filter((r) => ruleKey(r) !== key);
  clean[type].unshift({
    id: String(id || `r-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`).slice(0, 80),
    kind: scope.kind,
    match: scope.kind === 'command' ? normalizeCommand(scope.match) : scope.match,
    cwd: scope.kind === 'command' ? String(scope.cwd || '') : '',
    label: String(label || scope.match).slice(0, 300),
    createdAt: Date.now(),
  });
  clean[type] = clean[type].slice(0, MAX_RULES);
  return clean;
}

function removeRule(rules, type, id) {
  const clean = sanitizeRules(rules);
  if (type !== 'allow' && type !== 'deny') return clean;
  clean[type] = clean[type].filter((r) => r.id !== id);
  return clean;
}

module.exports = {
  DECISIONS,
  normalizeDecision,
  decisionApproved,
  scopeForRequest,
  commandProgram,
  ruleKey,
  sanitizeRules,
  matchRules,
  requestLabel,
  withRule,
  removeRule,
};
