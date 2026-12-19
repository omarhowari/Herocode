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

function ruleMatches(scope, rule) {
  if (!scope || !rule || rule.kind !== scope.kind) return false;
  if (scope.kind === 'command') return normalizeCommand(scope.match) === normalizeCommand(rule.match) && String(scope.cwd || '') === String(rule.cwd || '');
  return scope.match === rule.match;
}

function matchRules(rules, scope) {
  const clean = sanitizeRules(rules);
  if (!scope) return null;
  if (clean.deny.some((r) => ruleMatches(scope, r))) return 'deny';
  if (clean.allow.some((r) => ruleMatches(scope, r))) return 'allow';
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
  ruleKey,
  sanitizeRules,
  matchRules,
  requestLabel,
  withRule,
  removeRule,
};
