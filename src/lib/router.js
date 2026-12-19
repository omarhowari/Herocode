/* توجيه النماذج: اختيار الأنسب للمهمة + قائمة تبديل عند انتهاء الحد المجاني */

const CODE_RE =
  /(أضف|أنشئ|إنشاء|انشئ|عدّل|تعديل|أصلح|صلح|نفّذ|تنفيذ|شغّل|كتابة|اكتب|ملف|ملفات|مشروع|كود|برنامج|اختبار|دالة|وظيفة|واجهة|صفحة|موقع|كائن|ثغرة|نشر|تثبيت|أمر|طرفية|fix|implement|create|add|edit|refactor|test|build|run|debug|code|file|function|class|api|bug|error|deploy|install|command|script)/i;
const REASON_RE = /(خطّط|تخطيط|صمّم|تصميم|معماري|خوارزم|حلل|تحليل|قارن|مقارنة|لماذا|علّة|برهنة|راجع|review|design|architecture|algorithm|analyze|compare|why|prove|plan|tradeoff)/i;
const OCR_RE = /(خط اليد|خط يد|مكتوب بخط|بخط اليد|فاتورة|فواتير|إيصال|ايصال|وصول|إكسل|اكسل|اكسيل|excel|xlsx|جدول|استخرج|استخراج|فرّغ|تفريغ|ocr|invoice|receipt|handwrit|scan|مسح ضوئي|مستند|وثيقة)/i;
const CHAT_MAX = 90;

const SWITCHABLE_STATUS = [402, 408, 429, 500, 502, 503, 504];
const SWITCHABLE_RE =
  /(rate.?limit|too many requests|quota|free usage|usage limit|daily limit|per[ -]?(minute|day|hour)|insufficient (credit|balance)|exceeded|overloaded|no capacity|temporarily unavailable|service unavailable|bad gateway|gateway time|429|503)/i;

const STRONG_RE = /(claude-(opus|sonnet)|gpt-oss-120b|397b|ultra|gemini-3\.\d-flash|gemini-flash\b|qwen3\.[5-8]|nemotron-3|deepseek|glm-|codestral|mistral-large|llama-3\.3-70b|gpt-4o\b|command-a\b|minimax|kimi)/i;
const NOISE_RE = /(heretic|uncensor|stheno|behemoth|cydonia|magidonia|eclipse|safeword|magnum|bloodmoon|impish|vesper|lumimaid|hauhaucs|nymphaea|aggressive|unmoderated|pythia|rp[-_]|-(rp|roleplay)|thea-|meromero|rocinante|orion-|skyfall|sao10k|angelic|forgotten|silly|mermaid|dolphin)/i;
// مستويات التوجيه (على غرار Qoder: Efficient / Fast / Ultimate بجانب Auto)
const TIER_LIGHT_RE = /(flash|mini\b|nano|lite\b|small|instant|lightning|turbo|air\b|haiku|scout|tiny|edge|micro)/i;
const TIER_HEAVY_RE = /(opus|sonnet|ultra|397b|480b|671b|405b|pro\b|max\b|large|-r1\b|r1\b|reasoner|thinking)/i;
const ROUTE_TIERS = ['auto', 'efficient', 'fast', 'ultimate'];

function classifyTask(history) {
  const arr = Array.isArray(history) ? history : [];
  let lastUser = '';
  let lastUserMsg = null;
  for (let i = arr.length - 1; i >= 0; i--) {
    if (arr[i] && arr[i].role === 'user' && typeof arr[i].content === 'string') {
      lastUser = arr[i].content;
      lastUserMsg = arr[i];
      break;
    }
  }
  const text = String(lastUser || '');
  const chars = arr.reduce((n, m) => n + String(m.content || '').length + JSON.stringify(m.tool_calls || []).length, 0);
  const hadTools = arr.some((m) => m.role === 'tool');
  const att = Array.isArray(lastUserMsg && lastUserMsg.attachments) ? lastUserMsg.attachments : [];
  const attached = att.length > 0;
  // الصور قد تكون في رسالة سابقة قريبة (مثل: ارفع الفاتورة ثم اطلب تحويلها في رسالة تالية)
  let hadImages = att.some((a) => a && a.kind === 'image');
  if (!hadImages) {
    for (let i = arr.length - 1, seen = 0; i >= 0 && seen < 8; i--, seen++) {
      const m = arr[i];
      if (m && m.role === 'user' && Array.isArray(m.attachments) && m.attachments.some((a) => a && a.kind === 'image')) {
        hadImages = true;
        break;
      }
    }
  }
  const code = CODE_RE.test(text) || hadTools || attached;
  const reason = REASON_RE.test(text);
  const ocrText = OCR_RE.test(text);
  // الرؤية تُطلب فقط عند وجود صورة مرفقة فعلاً؛ مجرد ذكر «فاتورة» أو «صورة» في النص لا يفرض نموذج رؤية
  const needsVision = hadImages;
  const long = chars > 45000;

  let kind = 'answer';
  if (hadImages) kind = 'ocr';
  else if (long) kind = 'long';
  else if (code) kind = 'code';
  else if (reason) kind = 'reason';
  else if (ocrText) kind = 'ocr';
  else if (text.trim().length && text.trim().length <= CHAT_MAX && !/[?:؛;]\s*$/.test(text) && !reason) kind = 'chat';

  return {
    kind,
    needsTools: kind === 'code' || kind === 'long' || kind === 'ocr',
    needsReasoning: kind === 'reason' || kind === 'long' || kind === 'code' || kind === 'ocr',
    needsVision,
    chars,
  };
}

function usableModels(catalog, settings) {
  const byId = new Map(catalog.providers.map((p) => [p.id, p]));
  const out = [];
  for (const m of catalog.models) {
    const p = byId.get(m.provider);
    if (!p) continue;
    if (m.provider === 'qoder' && m.available === false) continue;
    if (p.local) {
      if (!p.online) continue;
    } else if (!p.configured) {
      continue;
    }
    out.push({ m, p });
  }
  return out;
}

function scoreModel(m, p, task, preferredKey, tier) {
  let s = 0;
  if (m.free) s += 6;
  else s -= 5;
  if (task.needsTools) s += m.tools ? 12 : -30;
  else if (m.tools) s += 2;
  if (task.needsReasoning) s += m.reasoning ? 6 : -2;
  const ctx = Number(m.context) || 0;
  if (m.provider !== 'freellmapi') {
    s += ctx >= 200000 ? 6 : ctx >= 128000 ? 4 : ctx >= 64000 ? 2 : ctx >= 32000 ? 0 : -8;
    if (task.kind === 'long' && ctx < 64000) s -= 14;
  }
  if (task.kind === 'chat') s += ['groq', 'cerebras', 'opencode', 'google'].includes(m.provider) ? 5 : 0;
  if (task.kind === 'reason' || task.kind === 'long') s += ['opencode', 'google', 'openrouter', 'zai'].includes(m.provider) ? 2 : 0;
  if (task.needsVision) {
    if (m.vision) {
      s += 10;
      const mid = String(m.id || '');
      if (/gemini/i.test(mid)) s += 6;
      else if (/vl\b|-vl-|vision|omni|glm-[\d.]+v|gpt-4o|gpt-4\.1|gpt-5/i.test(mid)) s += 3;
    } else {
      s -= 26;
    }
  }
  if (p.local) s += 3;
  if (p.custom) s -= 2;
  s += Math.max(0, 8 - Number(p.order || 9)) * 0.35;
  if (preferredKey && m.key === preferredKey) s += 3;

  if (m.provider === 'freellmapi') {
    const id = String(m.id || '');
    if (id === 'auto') s += task.kind === 'chat' ? 14 : 4;
    else if (id === 'fusion' || id === 'free-router' || id === 'kilo-auto') s += task.kind === 'chat' ? 9 : 2;
    else if (STRONG_RE.test(id)) s += 7;
    if (NOISE_RE.test(id)) s -= 40;
    if (/coder|codestral/i.test(id) && task.kind === 'code') s += 4;
    // بوابة FreeLLMAPI توجّه وتُبدّل المزوّدين تلقائياً عند نفاد الحد
    s += 4;
  }

  if (tier && tier !== 'auto') {
    const idStr = String(m.id || '');
    const light = TIER_LIGHT_RE.test(idStr);
    const heavy = TIER_HEAVY_RE.test(idStr) || Boolean(m.reasoning);
    if (tier === 'efficient') {
      if (light) s += 9;
      if (heavy) s -= 8;
      if (/^(qwen|gemma|llama|phi|smollm|mistral-small|glm-.*flash|granite)/i.test(idStr)) s += 2;
    } else if (tier === 'fast') {
      if (['groq', 'cerebras', 'google', 'opencode'].includes(m.provider)) s += 6;
      if (light) s += 6;
      if (heavy) s -= 5;
      if (task.kind === 'chat' || task.kind === 'answer') s += 2;
    } else if (tier === 'ultimate') {
      if (heavy) s += 7;
      if (m.reasoning) s += 4;
      if ((Number(m.context) || 0) >= 200000) s += 3;
      if (light) s -= 5;
    }
  }
  return s;
}

/* يرجّع قائمة مفاتيح مرتبة: الأفضل للمهمة أولاً */
async function rankModels(settings, { history, preferredKey, exclude = [], catalog = null } = {}) {
  const cat = catalog || (await require('./catalog').getCatalog(settings));
  const task = classifyTask(history);
  const tier = ROUTE_TIERS.includes(settings && settings.routeTier) ? settings.routeTier : 'auto';
  const learn = Boolean(settings) && settings.learnRouting !== false;
  let biasOf = () => 0;
  if (learn) {
    try {
      const memory = require('./memory');
      biasOf = (key) => memory.bias(key, task.kind);
    } catch {
      /* لا توجد بيانات تعلّم بعد */
    }
  }
  const skip = new Set(exclude.filter(Boolean));
  const pool = usableModels(cat, settings)
    .map(({ m, p }) => ({
      key: m.key,
      model: m,
      provider: p.id,
      providerName: m.providerName || p.name,
      name: m.name,
      score: scoreModel(m, p, task, preferredKey, tier) + biasOf(m.key),
      tools: Boolean(m.tools),
      free: Boolean(m.free),
      vision: Boolean(m.vision),
    }))
    .filter((c) => !skip.has(c.key))
    .sort((a, b) => b.score - a.score || String(a.key).localeCompare(String(b.key)));
  return { task, tier, ranked: pool };
}

function isSwitchableError(err) {
  if (!err) return false;
  const status = Number(err.status) || 0;
  const msg = String(err.message || '');
  if (status === 429 || status === 402) return true;
  if (SWITCHABLE_RE.test(msg)) return true;
  if (SWITCHABLE_STATUS.includes(status) && !/تعذّر الاتصال/.test(msg)) return true;
  return false;
}

module.exports = { classifyTask, rankModels, isSwitchableError, ROUTE_TIERS };
