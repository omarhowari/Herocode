const fs = require('fs');
const os = require('os');
const path = require('path');
const store = require('./store');

const MODELS_DEV_URL = 'https://models.dev/api.json';
const OPENCODE_MODELS_URL = 'https://opencode.ai/inference/v1/models';
const OPENROUTER_MODELS_URL = 'https://openrouter.ai/api/v1/models';

const MODELS_DEV_TTL = 12 * 60 * 60 * 1000;
const LIVE_TTL = 30 * 60 * 1000;

const PROVIDERS = [
  {
    id: 'qoder',
    name: 'Qoder (مجاني)',
    keyUrl: 'https://qoder.com',
    keyHint: 'نماذج Qoder المجانية — تعمل تلقائياً عبر FreeLLMAPI أو مزوّد مجاني مهيّأ بدون حساب Qoder',
    needsKey: false,
    freeTier: true,
    curated: true,
    tagline: 'نماذج Qoder المجانية (Flash) — تعمل تلقائياً عبر FreeLLMAPI أو مزوّد مجاني مهيّأ',
    order: 0,
  },
  {
    id: 'opencode',
    name: 'OpenCode Zen',
    baseUrl: 'https://opencode.ai/inference/openai/v1',
    keyUrl: 'https://opencode.ai/console',
    keyHint: 'مفتاح OpenCode Console (OPENCODE_API_KEY)',
    needsKey: true,
    freeTier: true,
    tagline: 'نماذج مجانية رسمية من OpenCode — بدون بطاقة',
    order: 1,
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    keyUrl: 'https://openrouter.ai/settings/keys',
    keyHint: 'مفتاح OpenRouter (OPENROUTER_API_KEY)',
    needsKey: true,
    freeTier: true,
    tagline: 'نماذج :free المجانية من OpenRouter',
    order: 2,
  },
  {
    id: 'google',
    name: 'Google AI Studio (Gemini)',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    keyUrl: 'https://aistudio.google.com/apikey',
    keyHint: 'مفتاح Gemini API من AI Studio',
    needsKey: true,
    freeTier: true,
    tagline: 'طبقة Gemini المجانية من Google AI Studio',
    order: 3,
  },
  {
    id: 'groq',
    name: 'Groq',
    baseUrl: 'https://api.groq.com/openai/v1',
    keyUrl: 'https://console.groq.com/keys',
    keyHint: 'مفتاح Groq Cloud (GROQ_API_KEY)',
    needsKey: true,
    freeTier: true,
    tagline: 'طبقة مجانية فائقة السرعة',
    order: 4,
  },
  {
    id: 'cerebras',
    name: 'Cerebras',
    baseUrl: 'https://api.cerebras.ai/v1',
    keyUrl: 'https://cloud.cerebras.ai',
    keyHint: 'مفتاح Cerebras Cloud (CEREBRAS_API_KEY)',
    needsKey: true,
    freeTier: true,
    tagline: 'طبقة مجانية بسرعة استدلال عالية',
    order: 5,
  },
  {
    id: 'mistral',
    name: 'Mistral',
    baseUrl: 'https://api.mistral.ai/v1',
    keyUrl: 'https://console.mistral.ai/api-keys',
    keyHint: 'مفتاح Mistral La Plateforme (MISTRAL_API_KEY)',
    needsKey: true,
    freeTier: true,
    tagline: 'خطة Experiment المجانية',
    order: 6,
  },
  {
    id: 'nvidia',
    name: 'NVIDIA NIM',
    baseUrl: 'https://integrate.api.nvidia.com/v1',
    keyUrl: 'https://build.nvidia.com',
    keyHint: 'مفتاح NVIDIA API (NVIDIA_API_KEY)',
    needsKey: true,
    freeTier: true,
    tagline: 'نماذج مفتوحة قوية مجاناً عبر NVIDIA NIM',
    order: 7,
  },
  {
    id: 'zhipuai',
    name: 'Z.ai (GLM)',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    keyUrl: 'https://open.bigmodel.cn/usercenter/apikeys',
    keyHint: 'مفتاح Zhipu AI (ZHIPU_API_KEY)',
    needsKey: true,
    freeTier: false,
    tagline: 'نماذج GLM Flash المجانية',
    order: 8,
  },
  {
    id: 'modelscope',
    name: 'ModelScope',
    baseUrl: 'https://api-inference.modelscope.cn/v1',
    keyUrl: 'https://modelscope.cn/my/myaccesstoken',
    keyHint: 'رمز ModelScope (MODELSCOPE_API_KEY)',
    needsKey: true,
    freeTier: true,
    tagline: 'نماذج Qwen وGLM مجانية عبر ModelScope',
    order: 9,
  },
  {
    id: 'requesty',
    name: 'Requesty',
    baseUrl: 'https://router.requesty.ai/v1',
    keyUrl: 'https://app.requesty.ai/api-keys',
    keyHint: 'مفتاح Requesty (REQUESTY_API_KEY)',
    needsKey: true,
    freeTier: false,
    tagline: 'راوتر بنماذج مجانية مختارة',
    order: 10,
  },
  {
    id: 'zenmux',
    name: 'ZenMux',
    baseUrl: 'https://zenmux.ai/api/v1',
    keyUrl: 'https://zenmux.ai',
    keyHint: 'مفتاح ZenMux (ZENMUX_API_KEY)',
    needsKey: true,
    freeTier: false,
    tagline: 'نماذج GLM Flash مجانية',
    order: 11,
  },
  {
    id: 'cohere',
    name: 'Cohere',
    baseUrl: 'https://api.cohere.ai/compatibility/v1',
    keyUrl: 'https://dashboard.cohere.com/api-keys',
    keyHint: 'مفتاح Cohere Trial (COHERE_API_KEY)',
    needsKey: true,
    freeTier: false,
    tagline: 'مفاتيح Trial مجانية',
    order: 12,
  },
  {
    id: 'vercel',
    name: 'Vercel AI Gateway',
    baseUrl: 'https://ai-gateway.vercel.sh/v1',
    keyUrl: 'https://vercel.com/dashboard/ai-gateway',
    keyHint: 'مفتاح Vercel AI Gateway (AI_GATEWAY_API_KEY)',
    needsKey: true,
    freeTier: false,
    tagline: 'نماذج مجانية عبر بوابة Vercel',
    order: 13,
  },
  {
    id: 'ollama',
    name: 'Ollama (محلي)',
    keyUrl: 'https://ollama.com/download',
    keyHint: 'يعمل محلياً على جهازك — بدون مفتاح',
    needsKey: false,
    freeTier: true,
    local: true,
    tagline: 'نماذج محلية مجانية تعمل على جهازك',
    order: 20,
  },
  {
    id: 'lmstudio',
    name: 'LM Studio (محلي)',
    keyUrl: 'https://lmstudio.ai',
    keyHint: 'يعمل محلياً على جهازك — بدون مفتاح',
    needsKey: false,
    freeTier: true,
    local: true,
    tagline: 'نماذج محلية عبر LM Studio',
    order: 21,
  },
  {
    id: 'freellmapi',
    name: 'FreeLLMAPI (محلي)',
    baseUrl: 'http://127.0.0.1:31415/v1',
    keyUrl: 'https://freellmapi.com',
    keyHint: 'بوابة FreeLLMAPI المحلية على جهازك — بدون مفتاح',
    needsKey: false,
    freeTier: true,
    gateway: true,
    tagline: 'مئات النماذج المجانية عبر FreeLLMAPI مع توجيه وتبديل تلقائي عند نفاد الحد',
    order: 0,
  },
];

const NON_CHAT_RE =
  /(embed|embedding|rerank|guard|moderation|whisper|transcrib|tts|speech|imagen|veo|sora|flux|stable-diffusion|dall-e|dall·e|nano-banana|imagine|video|ocr|aqa|bayesian|lyria|music|suno|udio|eleven|audio)/i;

function isChatModel(id, m) {
  if (NON_CHAT_RE.test(id)) return false;
  const out = m && m.modalities && m.modalities.output;
  if (Array.isArray(out) && out.length && !out.includes('text')) return false;
  if (m && m.tool_call === false) return false;
  return true;
}

// بعض المزودين يقدمون كل نماذجهم ضمن طبقة مجانية محدودة، وآخرون لديهم نماذج مجانية فقط
const FREE_RULES = {
  google: (id, freeByCatalog) => freeByCatalog || /flash|gemma/i.test(id),
  groq: () => true,
  cerebras: () => true,
  mistral: () => true,
  opencode: (id, freeByCatalog) => freeByCatalog || /-free$|^big-pickle$|^grok-code$/i.test(id),
  openrouter: (id, freeByCatalog) => freeByCatalog || /:free$/i.test(id),
  // طبقات مجانية بمفتاح مجاني: NIM وModelScope وGLM-Flash (على غرار نماذج Qoder المحدودة مجاناً)
  nvidia: () => true,
  modelscope: () => true,
  zhipuai: (id) => /flash|free/i.test(id),
};

function isFreeModel(providerId, modelId, freeByCatalog) {
  const rule = FREE_RULES[providerId];
  return rule ? rule(modelId, freeByCatalog) : freeByCatalog;
}

/* نماذج Qoder المجانية: أسماء ودلالات مطابقة لكتالوج Qoder، وتُشغَّل عبر مصادر مجانية حقيقية
   (FreeLLMAPI / OpenCode / NVIDIA / ModelScope / OpenRouter) بدون استخدام حساب Qoder أو إعادة بيع خدمته. */
const QODER_FREE_MODELS = [
  {
    id: 'qwen3.8-flash',
    name: 'Qwen3.8-Flash',
    description: 'نموذج Qwen متعدد الوسائط متوازن بين القدرة والسرعة — مجاني لفترة محدودة في Qoder',
    context: 262144,
    vision: true,
    reasoning: false,
    backends: [
      ['modelscope', 'Qwen/Qwen3.8-Flash-Next'],
      ['freellmapi', 'free-router'],
      ['freellmapi', 'qwen3.8-27b'],
      ['freellmapi', 'qwen3.8-flash-next'],
    ],
  },
  {
    id: 'deepseek-flash',
    name: 'DeepSeek-Flash',
    description: 'DeepSeek-V4.1-Flash — استدلال سريع ووقت تنفيذ أقصر للمهام المعقدة، مجاني لفترة محدودة في Qoder',
    context: 200000,
    vision: true,
    reasoning: true,
    backends: [
      ['opencode', 'deepseek-v4.1-flash-free'],
      ['modelscope', 'deepseek-ai/DeepSeek-V4.1-Flash-1214'],
      ['freellmapi', 'deepseek-v4.1-flash-1017'],
      ['modelscope', 'deepseek-ai/DeepSeek-V4.1-Flash-1017'],
      ['mistral', 'deepseek-v4-1-flash-1017'],
      ['freellmapi', 'free-router'],
    ],
  },
  {
    id: 'glm-5.3-flash',
    name: 'GLM-5.3-Flash',
    description: 'نموذج Zhipu متعدد الوسائط بفهم عميق للصور والفيديو والتحليل والبحث',
    context: 200000,
    vision: true,
    reasoning: false,
    backends: [
      ['opencode', 'glm-5.3-flash-free'],
      ['nvidia', 'z-ai/glm-5.3-flash'],
      ['zhipuai', 'glm-5.3-flash'],
      ['openrouter', 'z-ai/glm-5.3:free'],
      ['freellmapi', 'glm-5.3-flash'],
      ['freellmapi', 'free-router'],
    ],
  },
  {
    id: 'minimax-m3.1-flash',
    name: 'MiniMax-M3.1-Flash',
    description: 'نموذج MiniMax Flash متعدد الوسائط للبرمجة والوكلاء وسير العمل المعقد',
    context: 262144,
    vision: true,
    reasoning: false,
    backends: [
      ['opencode', 'minimax-m3.1-flash-free'],
      ['nvidia', 'minimaxai/minimax-m3.1-flash'],
      ['freellmapi', 'minimax-m3.1-flash'],
      ['freellmapi', 'free-router'],
    ],
  },
  {
    id: 'qwen3.8-omni-flash',
    name: 'Qwen3.8-Omni-Flash',
    description: 'نموذج Qwen متعدد الوسائط (نص وصورة وصوت) لفهم المحتوى السمعي والبصري الطويل',
    context: 262144,
    vision: true,
    reasoning: false,
    backends: [
      ['modelscope', 'Qwen/Qwen3.8-Flash-Next'],
      ['freellmapi', 'free-router'],
      ['freellmapi', 'qwen3.8-27b'],
      ['freellmapi', 'qwen3.8-flash-next'],
    ],
  },
];

function qoderBackendModel(q) {
  return {
    key: `qoder::${q.id}`,
    provider: 'qoder',
    providerName: 'Qoder (مجاني)',
    id: q.id,
    name: q.name,
    label: q.name,
    context: q.context || null,
    output: null,
    tools: true,
    reasoning: Boolean(q.reasoning),
    vision: Boolean(q.vision),
    free: true,
    local: false,
    description: q.description || '',
    source: 'qoder-free',
  };
}

function hasVision(m) {
  if (!m) return false;
  const inp = m.modalities && m.modalities.input;
  if (Array.isArray(inp) && inp.some((x) => String(x).startsWith('image'))) return true;
  return Boolean(m.attachment);
}

// كشف النماذج التي تقرأ الصور من معرّفها (بوابات لا تصرّح بقدرات الرؤية في /models)
const VISION_ID_RE = /vl\b|-vl-|vision|omni|gemini|gpt-4o|gpt-4\.1|gpt-5|gpt-6|moondream|hydro|glm-[\d.]+v|glm-5v|qvq|internvl|pixtral|llava|aya-vision/i;

function isFreeCost(cost) {
  if (!cost) return false;
  const c = cost.text && cost.text.input ? cost.text : cost;
  const input = typeof c.input === 'number' ? c.input : c.input && typeof c.input.price === 'number' ? c.input.price : undefined;
  const output = typeof c.output === 'number' ? c.output : c.output && typeof c.output.price === 'number' ? c.output.price : undefined;
  return input === 0 && output === 0;
}

function providerMeta(id, settings) {
  if (id === 'custom' || String(id).startsWith('custom:')) {
    const cp = (settings.customProviders || []).find((p) => p.id === id);
    if (!cp) return null;
    return {
      id,
      name: cp.name || 'مزود مخصص',
      baseUrl: cp.baseUrl,
      keyUrl: null,
      keyHint: 'مفتاح API اختياري',
      needsKey: false,
      freeTier: false,
      local: false,
      custom: true,
      tagline: 'مزود OpenAI-compatible مخصص',
      order: 30,
    };
  }
  const p = PROVIDERS.find((x) => x.id === id);
  if (!p) return null;
  const meta = { ...p };
  if (id === 'ollama') meta.baseUrl = (settings.ollamaUrl || 'http://localhost:11434').replace(/\/+$/, '');
  if (id === 'lmstudio') meta.baseUrl = (settings.lmstudioUrl || 'http://127.0.0.1:1234').replace(/\/+$/, '');
  if (id === 'freellmapi') meta.baseUrl = freeLlmApiConfig(settings).baseUrl;
  if (meta.baseUrl && !/\/v1\/?$/.test(meta.baseUrl) && !/\/v4\/?$/.test(meta.baseUrl)) {
    meta.baseUrl = meta.baseUrl.replace(/\/+$/, '') + '/v1';
  }
  return meta;
}

function readCache(name, ttl) {
  try {
    const file = path.join(store.cacheDir(), name);
    const stat = fs.statSync(file);
    if (Date.now() - stat.mtimeMs > ttl) return null;
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function writeCache(name, data) {
  try {
    fs.writeFileSync(path.join(store.cacheDir(), name), JSON.stringify(data), 'utf8');
  } catch {
    /* تجاهل أخطاء الكتابة */
  }
}

async function fetchJson(url, { key, timeout = 15000, headers = {} } = {}) {
  const res = await fetch(url, {
    headers: {
      Accept: 'application/json',
      'User-Agent': 'hero-code/1.0',
      ...(key ? { Authorization: `Bearer ${key}` } : {}),
      ...headers,
    },
    signal: AbortSignal.timeout(timeout),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/* ------------------------------ models.dev ------------------------------ */

async function loadModelsDev(force) {
  if (!force) {
    const cached = readCache('models-dev.json', MODELS_DEV_TTL);
    if (cached) return cached;
  }
  try {
    const data = await fetchJson(MODELS_DEV_URL, { timeout: 25000 });
    writeCache('models-dev.json', data);
    return data;
  } catch {
    // fallback: stale cache إن وجد
    try {
      return JSON.parse(fs.readFileSync(path.join(store.cacheDir(), 'models-dev.json'), 'utf8'));
    } catch {
      return null;
    }
  }
}

function modelsFromModelsDev(md, provider, settings) {
  const mp = md && md[provider.id];
  if (!mp || !mp.models) return [];
  const out = [];
  for (const [mid, m] of Object.entries(mp.models)) {
    if (!isChatModel(mid, m)) continue;
    const freeByCatalog = isFreeCost(m.cost);
    const isFree = isFreeModel(provider.id, mid, freeByCatalog);
    if (!isFree) continue;
    out.push({
      key: `${provider.id}::${mid}`,
      provider: provider.id,
      providerName: provider.name,
      id: mid,
      name: m.name || mid,
      context: (m.limit && m.limit.context) || null,
      output: (m.limit && m.limit.output) || null,
      tools: m.tool_call !== false,
      reasoning: Boolean(m.reasoning),
      vision: hasVision(m),
      free: isFree,
      local: Boolean(provider.local),
      description: m.description || '',
      source: 'models.dev',
    });
  }
  return out;
}

/* ------------------------------ live fetchers ------------------------------ */

async function fetchOpenCodeLive() {
  const cacheName = 'live-opencode.json';
  const cached = readCache(cacheName, LIVE_TTL);
  if (cached) return cached;
  const data = await fetchJson(OPENCODE_MODELS_URL, { timeout: 15000 });
  const out = [];
  for (const m of data.data || []) {
    if (m.type && m.type !== 'chat') continue;
    if (!isChatModel(m.id, null)) continue;
    const price = m.cost && m.cost.text;
    const free =
      price &&
      Number(price.input && price.input.price) === 0 &&
      Number(price.output && price.output.price) === 0;
    if (!free) continue;
    const inputs = (m.modalities && m.modalities.input) || [];
    out.push({
      key: `opencode::${m.id}`,
      provider: 'opencode',
      providerName: 'OpenCode Zen',
      id: m.id,
      name: m.name || m.id,
      context: (m.limit && m.limit.context) || 200000,
      output: (m.limit && m.limit.output) || null,
      tools: !(m.capabilities && m.capabilities.tools && m.capabilities.tools.supported === false),
      reasoning: Boolean(m.capabilities && m.capabilities.reasoning && m.capabilities.reasoning.supported),
      vision: inputs.some((x) => String(x).startsWith('image')),
      free: true,
      local: false,
      description: m.description || '',
      source: 'live',
    });
  }
  writeCache(cacheName, out);
  return out;
}

async function fetchOpenRouterLive() {
  const cacheName = 'live-openrouter.json';
  const cached = readCache(cacheName, LIVE_TTL);
  if (cached) return cached;
  const data = await fetchJson(OPENROUTER_MODELS_URL, { timeout: 20000 });
  const out = [];
  for (const m of data.data || []) {
    const p = m.pricing || {};
    const free = Number(p.prompt) === 0 && Number(p.completion) === 0;
    if (!free) continue;
    const params = m.supported_parameters || [];
    const inputs = (m.architecture && m.architecture.input_modalities) || [];
    if (!isChatModel(m.id, null)) continue;
    out.push({
      key: `openrouter::${m.id}`,
      provider: 'openrouter',
      providerName: 'OpenRouter',
      id: m.id,
      name: m.name || m.id,
      context: m.context_length || null,
      output: (m.top_provider && m.top_provider.max_completion_tokens) || null,
      tools: params.length === 0 || params.includes('tools'),
      reasoning: params.includes('reasoning') || params.includes('include_reasoning'),
      vision: inputs.includes('image'),
      free: true,
      local: false,
      description: m.description || '',
      source: 'live',
    });
  }
  writeCache(cacheName, out);
  return out;
}

async function fetchGoogleLive(key) {
  if (!key) return [];
  const data = await fetchJson('https://generativelanguage.googleapis.com/v1beta/openai/models', {
    key,
    timeout: 15000,
  });
  const out = [];
  for (const m of data.data || []) {
    const id = String(m.id || '').replace(/^models\//, '');
    if (!/(gemini|gemma)/i.test(id)) continue;
    if (NON_CHAT_RE.test(id)) continue;
    if (!isFreeModel('google', id, false)) continue;
    out.push({
      key: `google::${id}`,
      provider: 'google',
      providerName: 'Google AI Studio (Gemini)',
      id,
      name: id,
      context: null,
      output: null,
      tools: true,
      reasoning: /thinking|pro|gemini-[3-9]/i.test(id),
      vision: /gemini|gemma-4/i.test(id),
      free: true,
      local: false,
      description: '',
      source: 'live',
    });
  }
  return out;
}

async function fetchOpenAICompatList(provider, key) {
  if (!key) return [];
  const data = await fetchJson(`${provider.baseUrl.replace(/\/+$/, '')}/models`, { key, timeout: 15000 });
  const items = Array.isArray(data.data) ? data.data : Array.isArray(data.models) ? data.models : [];
  const out = [];
  for (const m of items) {
    const id = typeof m === 'string' ? m : m.id || m.name;
    if (!id || NON_CHAT_RE.test(id)) continue;
    out.push({
      key: `${provider.id}::${id}`,
      provider: provider.id,
      providerName: provider.name,
      id,
      name: (m && m.name) || id,
      context: null,
      output: null,
      tools: true,
      reasoning: /think|r1|reason|o[1-9]|qwq|glm-4\.[5-9]|kimi-k[23]|magistral/i.test(id),
      vision: VISION_ID_RE.test(id),
      free: true,
      local: false,
      description: '',
      source: 'live',
    });
  }
  return out;
}

async function fetchOllama(meta) {
  try {
    const base = meta.baseUrl.replace(/\/v1$/, '');
    const data = await fetchJson(`${base}/api/tags`, { timeout: 2500 });
    const out = [];
    for (const m of data.models || []) {
      const id = m.model || m.name;
      if (!id) continue;
      out.push({
        key: `ollama::${id}`,
        provider: 'ollama',
        providerName: meta.name,
        id,
        name: m.name || id,
        context: (m.details && m.details.context_length) || null,
        output: null,
        tools: true,
        reasoning: /r1|qwq|think|reason|deepseek-r/i.test(id),
        vision: /llava|vision|vl|gemma3|gemma4|minicpm-v|qwen2\.5-vl|qwen3-vl/i.test(id),
        free: true,
        local: true,
        description: `${(m.details && m.details.parameter_size) || ''} ${(m.details && m.details.quantization_level) || ''}`.trim(),
        source: 'live',
      });
    }
    return out;
  } catch {
    return [];
  }
}

async function fetchLmStudio(meta) {
  try {
    const data = await fetchJson(`${meta.baseUrl.replace(/\/+$/, '')}/models`, { timeout: 2500 });
    const out = [];
    for (const m of data.data || []) {
      const id = m.id;
      if (!id) continue;
      out.push({
        key: `lmstudio::${id}`,
        provider: 'lmstudio',
        providerName: meta.name,
        id,
        name: id,
        context: null,
        output: null,
        tools: true,
        reasoning: /r1|qwq|think|reason/i.test(id),
        vision: /vl|vision|gemma|llava/i.test(id),
        free: true,
        local: true,
        description: '',
        source: 'live',
      });
    }
    return out;
  } catch {
    return [];
  }
}

/* ------------------------------ FreeLLMAPI ------------------------------ */

const FREELLM_DEFAULT_URL = 'http://127.0.0.1:31415/v1';

// مفتاح البوابة الموحّد كما تولّده FreeLLMAPI Desktop وتحفظه في قاعدة بياناتها المحلية
let dbTokenCache = { at: 0, file: '', token: '' };
function gatewayDbToken() {
  try {
    const dir = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    const file = path.join(dir, 'FreeLLMAPI', 'freeapi.db');
    const now = Date.now();
    if (dbTokenCache.file === file && now - dbTokenCache.at < 3000) return dbTokenCache.token;
    let token = '';
    if (fs.existsSync(file)) {
      const { DatabaseSync } = require('node:sqlite');
      const db = new DatabaseSync(file, { readOnly: true });
      try {
        const row = db.prepare("select value from settings where key = 'unified_api_key'").get();
        if (row && row.value) token = String(row.value);
      } finally {
        db.close();
      }
    }
    dbTokenCache = { at: now, file, token };
    return token;
  } catch {
    return '';
  }
}

// يقرأ عنوان وتوكن بوابة FreeLLMAPI المحلية من قاعدة بيانات FreeLLMAPI Desktop أو إعدادات Roo Code (تبقى على الجهاز فقط)
function freeLlmApiConfig(settings) {
  const settingsUrl = String((settings && settings.freeLlmUrl) || '').replace(/\/+$/, '');
  const usingDefault = !settingsUrl || settingsUrl === FREELLM_DEFAULT_URL;
  let baseUrl = settingsUrl || FREELLM_DEFAULT_URL;
  let token = (settings.apiKeys && settings.apiKeys.freellmapi) || '';
  if (!token) token = gatewayDbToken();
  if (!token) {
    const files = [
      path.join(os.homedir(), '.roo', 'freellmapi.json'),
      path.join(os.homedir(), '.roo', 'freellmapi-cli.json'),
    ];
    for (const file of files) {
      try {
        const j = JSON.parse(fs.readFileSync(file, 'utf8'));
        const cfgs = (j.providerProfiles && j.providerProfiles.apiConfigs) || {};
        for (const k of Object.keys(cfgs)) {
          const c = cfgs[k] || {};
          const url = c.openAiBaseUrl || c.openRouterBaseUrl || '';
          const tk = c.openAiApiKey || c.openRouterApiKey || '';
          if (tk && (/127\.0\.0\.1:31415/.test(url) || /^freellm/i.test(tk))) {
            token = tk;
            if (c.openAiBaseUrl && usingDefault) baseUrl = c.openAiBaseUrl.replace(/\/+$/, '');
            break;
          }
        }
        if (token) break;
      } catch {
        /* الملف غير موجود */
      }
    }
  }
  return { baseUrl, token };
}

const FREELLM_LABELS = {
  auto: 'أفضل نموذج متاح (Auto)',
  'free-router': 'موجّه المجاني (Free Router)',
  fusion: 'دمج النماذج (Fusion)',
  'kilo-auto': 'توجيه Kilo (Kilo Auto)',
};

async function fetchFreeLlmApiLive(settings) {
  const { baseUrl, token } = freeLlmApiConfig(settings);
  const data = await fetchJson(`${baseUrl}/models`, { key: token, timeout: 2500 });
  const out = [];
  for (const m of data.data || data.models || []) {
    const id = m.id;
    if (!id) continue;
    if (m.available === false) continue;
    if (NON_CHAT_RE.test(id)) continue;
    const rawCtx = Number(m.context_window || m.context_length) || 0;
    const ctx = rawCtx >= 16000 ? rawCtx : null;
    out.push({
      key: `freellmapi::${id}`,
      provider: 'freellmapi',
      providerName: 'FreeLLMAPI (محلي)',
      id,
      name: m.name || id,
      label: FREELLM_LABELS[id] || null,
      context: ctx,
      output: null,
      tools: true,
      reasoning: /reason|think|r1\b|qwq|opus|sonnet|ultra|397b|gpt-oss|glm|deepseek|fusion/i.test(id),
      vision: VISION_ID_RE.test(id),
      free: true,
      local: false,
      description: m.owned_by || 'freellmapi',
      source: 'live',
    });
  }
  return out;
}

/* ------------------------------ merge / catalog ------------------------------ */

let inflight = null;

async function buildCatalog(settings, { refresh = false } = {}) {
  const md = await loadModelsDev(refresh);
  const providers = [];
  for (const p of PROVIDERS) providers.push(providerMeta(p.id, settings));
  for (const cp of settings.customProviders || []) {
    const m = providerMeta(cp.id, settings);
    if (m) providers.push(m);
  }

  const byKey = new Map();
  const addAll = (list, { replaceProvider = false } = {}) => {
    if (replaceProvider && list.length) {
      const pid = list[0].provider;
      for (const [k, v] of byKey) if (v.provider === pid) byKey.delete(k);
    }
    for (const m of list) if (!byKey.has(m.key)) byKey.set(m.key, m);
  };

  // 1) كتالوج models.dev
  for (const p of PROVIDERS) {
    const meta = providers.find((x) => x.id === p.id);
    if (!meta) continue;
    addAll(modelsFromModelsDev(md, meta, settings));
  }

  // 2) جلب مباشر من المصادر العامة/المفتوحة
  const liveResults = await Promise.allSettled([
    fetchOpenCodeLive().then((l) => addAll(l, { replaceProvider: true })),
    fetchOpenRouterLive().then((l) => addAll(l, { replaceProvider: true })),
    fetchGoogleLive(settings.apiKeys.google).then((l) => addAll(l, { replaceProvider: true })),
    ...PROVIDERS.filter((p) => ['groq', 'cerebras', 'mistral', 'nvidia', 'modelscope'].includes(p.id))
      .map((p) => {
        const meta = providers.find((x) => x.id === p.id);
        return fetchOpenAICompatList(meta, settings.apiKeys[p.id]).then((l) =>
          addAll(l, { replaceProvider: l.length > 0 })
        );
      }),
    fetchOllama(providers.find((x) => x.id === 'ollama')).then((l) => addAll(l, { replaceProvider: true })),
    fetchLmStudio(providers.find((x) => x.id === 'lmstudio')).then((l) => addAll(l, { replaceProvider: true })),
    fetchFreeLlmApiLive(settings).then((l) => addAll(l, { replaceProvider: true })),
  ]);
  void liveResults;

  // 4) المزودون المخصصون (قائمة ثابتة من الإعدادات)
  for (const cp of settings.customProviders || []) {
    for (const mid of String(cp.models || '').split(',').map((s) => s.trim()).filter(Boolean)) {
      byKey.set(`${cp.id}::${mid}`, {
        key: `${cp.id}::${mid}`,
        provider: cp.id,
        providerName: cp.name || 'مزود مخصص',
        id: mid,
        name: mid,
        context: null,
        output: null,
        tools: true,
        reasoning: false,
        vision: VISION_ID_RE.test(mid),
        free: true,
        local: false,
        description: cp.baseUrl || '',
        source: 'custom',
      });
    }
  }

  // 5) نماذج Qoder المجانية (أسماء Qoder مع ربطها بمصادر مجانية حقيقية متاحة)
  const providerById = new Map(providers.map((p) => [p.id, p]));
  const backendReady = (pid, mid) => {
    if (!byKey.has(`${pid}::${mid}`)) return false;
    const meta = providerById.get(pid);
    if (!meta) return false;
    if (meta.local || meta.gateway || meta.custom || !meta.needsKey) return true;
    return Boolean(settings.apiKeys && settings.apiKeys[pid]);
  };
  for (const q of QODER_FREE_MODELS) {
    const m = qoderBackendModel(q);
    const via = (q.backends || []).find(([pid, mid]) => backendReady(pid, mid));
    m.available = Boolean(via);
    m.via = via ? `${via[0]}::${via[1]}` : null;
    byKey.set(m.key, m);
  }

  const orderOf = (pid) => {
    const p = providers.find((x) => x.id === pid);
    return p ? p.order : 99;
  };

  const models = Array.from(byKey.values()).sort((a, b) => {
    const po = orderOf(a.provider) - orderOf(b.provider);
    if (po !== 0) return po;
    if (a.free !== b.free) return a.free ? -1 : 1;
    return String(a.name).localeCompare(String(b.name));
  });

  const providerOut = providers
    .map((p) => {
      const own = models.filter((m) => m.provider === p.id);
      const configured =
        p.id === 'qoder'
          ? own.some((m) => m.available)
          : p.gateway
            ? own.length > 0
            : p.local || p.custom || !p.needsKey || Boolean(settings.apiKeys[p.id]) || (p.id === 'google' && Boolean(settings.apiKeys.google));
      return {
        id: p.id,
        name: p.name,
        baseUrl: p.baseUrl,
        keyUrl: p.keyUrl,
        keyHint: p.keyHint,
        tagline: p.tagline,
        needsKey: Boolean(p.needsKey),
        freeTier: Boolean(p.freeTier),
        local: Boolean(p.local),
        custom: Boolean(p.custom),
        gateway: Boolean(p.gateway),
        curated: Boolean(p.curated),
        order: p.order,
        configured,
        modelCount: own.length,
        freeModelCount: own.filter((m) => m.free).length,
        online: own.length > 0,
      };
    })
    .sort((a, b) => a.order - b.order);

  return {
    models,
    providers: providerOut,
    updatedAt: new Date().toISOString(),
    stats: {
      totalModels: models.length,
      freeModels: models.filter((m) => m.free).length,
      localModels: models.filter((m) => m.local).length,
      providers: providerOut.filter((p) => p.modelCount > 0).length,
      configuredProviders: providerOut.filter((p) => p.configured && p.modelCount > 0).length,
    },
  };
}

async function getCatalog(settings, opts = {}) {
  if (opts.refresh) return buildCatalog(settings, { refresh: true });
  if (inflight) return inflight;
  inflight = buildCatalog(settings).finally(() => {
    inflight = null;
  });
  return inflight;
}

async function resolveModel(modelKey, settings, opts = {}) {
  const catalog = await getCatalog(settings, opts);
  let model = catalog.models.find((m) => m.key === modelKey);
  let provider = null;
  let id = null;
  if (model) {
    provider = catalog.providers.find((p) => p.id === model.provider);
    id = model.id;
  } else if (modelKey && modelKey.includes('::')) {
    const parts = String(modelKey).split('::');
    id = parts.slice(1).join('::');
    provider = catalog.providers.find((p) => p.id === parts[0]);
  }
  if (!provider) throw new Error('النموذج المحدد غير متوفر. اختر نموذجاً آخر من قائمة النماذج.');
  if (model && model.provider === 'qoder') {
    const q = QODER_FREE_MODELS.find((x) => x.id === model.id);
    let picked = null;
    for (const [pid, mid] of (q && q.backends) || []) {
      const bm = catalog.models.find((m) => m.key === `${pid}::${mid}`);
      if (!bm) continue;
      const bp = catalog.providers.find((p) => p.id === pid);
      if (!bp || !bp.configured || !bp.online) continue;
      picked = { bm, bp };
      break;
    }
    if (!picked) {
      throw new Error(
        `«${model.label || model.name}» غير متاح حالياً — شغّل FreeLLMAPI المجاني أو أضف مفتاح مزوّد مجاني (ModelScope / NVIDIA / OpenCode / OpenRouter) ثم حدّث قائمة النماذج.`
      );
    }
    model = {
      ...model,
      id: picked.bm.id,
      via: picked.bm.key,
      vision: Boolean(model.vision || picked.bm.vision),
      tools: picked.bm.tools !== false,
    };
    provider = picked.bp;
    id = picked.bm.id;
  }
  let apiKey = settings.apiKeys[provider.id] || '';
  if (provider.id === 'freellmapi') {
    if (!apiKey) apiKey = freeLlmApiConfig(settings).token;
    provider.baseUrl = freeLlmApiConfig(settings).baseUrl;
  }
  if (provider.custom) {
    const cp = (settings.customProviders || []).find((p) => p.id === provider.id);
    if (cp && cp.apiKey) apiKey = cp.apiKey;
  }
  return { model: model || { key: modelKey, id, name: id, provider: provider.id, providerName: provider.name }, provider, apiKey, baseUrl: provider.baseUrl };
}

module.exports = { PROVIDERS, getCatalog, resolveModel, providerMeta, freeLlmApiConfig, gatewayDbToken };
