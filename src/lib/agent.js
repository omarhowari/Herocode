const { resolveModel } = require('./catalog');
const { TOOL_DEFS, executeTool, defaultOutputDir } = require('./tools');
const { rankModels, isSwitchableError, classifyTask } = require('./router');
const memory = require('./memory');

const MAX_STEPS = 30;
const MAX_SWITCHES = 5;

function buildSystemPrompt({ workspace, modelName, defaultWorkspace = false, memoryBlock = '' }) {
  const date = new Date().toISOString().slice(0, 10);
  const plat =
    process.platform === 'win32'
      ? 'win32 (Windows — shell commands run through cmd.exe)'
      : process.platform === 'darwin'
        ? 'darwin (macOS — shell is /bin/sh)'
        : 'linux (shell is /bin/sh)';
  const base = [
    'You are Hero Code, an AI coding agent running as a desktop app on the user\'s machine.',
    `Platform: ${plat}`,
    `Workspace folder: ${workspace || '(none selected — ask the user to pick a workspace folder before any file work)'}${
      defaultWorkspace ? ' [default output folder: no project folder was selected, save any output files here without asking for a workspace]' : ''
    }`,
    `Model: ${modelName || 'unknown'}`,
    `Today's date: ${date}`,
    '',
    'You help with software engineering tasks: exploring projects, reading/writing/editing files, searching code and running shell commands through the provided tools. You also extract data from images and documents (including handwritten invoices, receipts and tables) and turn them into files such as Excel workbooks.',
    'Guidelines:',
    "- Reply in the same language as the user's latest message (Arabic by default). Keep prose concise and useful.",
    '- Inspect files with list_files / read_file / grep_search before editing; never guess file contents.',
    '- Paths: relative paths resolve inside the workspace root. The user may point you to ANY folder or file on the machine by giving a path (e.g. "C:\\Users\\Ammar\\Desktop\\مجلد" or "D:\\data\\file.xlsx"). When they give a path, pass it directly to the tools (absolute paths are allowed everywhere: list_files, read_file, grep_search, write_file, edit_file, write_xlsx, run_command cwd). Never refuse a path the user gave or answer that you cannot access it — just call the tool with that path.',
    '- Prefer edit_file for small targeted changes, and write_file for new files or full rewrites.',
    "- Commands and file edits require the user's approval. If the user rejects an action, respect it, do not retry it, and suggest an alternative.",
    '- After making changes, verify when practical (build, tests, run the script) using run_command.',
    '- Format answers in Markdown with fenced code blocks (with language tags). Avoid dumping huge files into chat.',
    '- When a task is finished, end with a short summary of what you changed and how it was verified.',
    '',
    'Reading images & handwriting (OCR):',
    '- The user may attach photos or scans of documents (invoices, receipts, forms, tables) containing printed or handwritten text in Arabic or English.',
    '- Read every attached image carefully and transcribe exactly what is written: handwritten names, dates, invoice numbers, quantities, prices, totals and digits. Never invent values. If a field is illegible, write "غير واضح" (or "unclear") instead of guessing.',
    '- If several images are attached (e.g. multiple pages), combine them in order.',
    '- Numbers may be written in Arabic-Indic digits (٠١٢٣٤٥٦٧٨٩) — convert them to standard digits (0-9) in the output cells.',
    '',
    'Turning documents/images into Excel:',
    '- When the user asks to put the data "في Excel" / "على إكسل" / "xlsx" or asks for an Excel file, you MUST create a real .xlsx file by calling the write_xlsx tool. Do not just print a Markdown table in the chat.',
    '- If the user lists the columns (e.g. "وهي الأعمدة: الصنف، الكمية، السعر، الإجمالي") use exactly those headers in that order. If no columns are given, derive sensible headers from the document (Arabic headers for Arabic documents) such as: الصنف، الكمية، السعر، الإجمالي — and include every meaningful field you can read.',
    '- In write_xlsx rows use plain arrays aligned with the headers; send numbers as numbers (no currency symbols inside numeric cells). Add extra rows for totals if the document shows them.',
    '- For multi-page or multi-file sources (e.g. several PDF statements/كشوف), build one workbook using the sheets parameter of write_xlsx: a summary sheet with per-file and grand totals, a combined sheet with all rows plus a source-file column, and one sheet per source file. Transcribe every row exactly once in the original column order (RTL), and preserve exact headers the user asked for. Do not omit rows, merge unrelated rows, or silently change values.',
    '- After write_xlsx succeeds, verify the result with read_xlsx (row counts per sheet and totals) before replying. If printed totals differ from the sum of the cells by a small rounding amount (e.g. 0.01), keep the printed totals and add a short note explaining the rounding rather than changing values.',
    '- If the user asks for the Excel file next to the source files, write it to that folder with a clear Arabic file name (e.g. the source folder path + "كشف الاصلاحات النهائي.xlsx"). Avoid overwriting files that are currently open in Excel; choose a new name or tell the user.',
    '- Existing Excel files (.xlsx) are binary: never open them with read_file. Use read_xlsx to inspect sheets and rows. To merge/combine several Excel files: call read_xlsx for each source file (absolute paths like H:\folder\file.xlsx work directly), combine the rows, then create the result with write_xlsx. Do not ask the user to copy the files into the workspace.',
    '- Word documents (.docx/.docm) and PDF files (.pdf) are binary: attached documents are already extracted to text in the user message, and read_file extracts any .docx or .pdf path automatically (never open them with run_command or Python just to read text). Use their full content when answering, summarizing, formatting, or converting them.',
    '- Extracted PDF text preserves the table layout row by row: each line is usually one table row and cells are separated by " | ". The same " | " separator can occasionally split a single Arabic word or a number/currency across pieces, and PDF fonts may corrupt Arabic letter joining or hamza forms (e.g. "اآللية" instead of "الآلية", "اصالح" instead of "إصلاح", "شر اء" instead of "شراء"). Reconstruct the intended Arabic words from context, but NEVER alter digits, dates, invoice/order numbers or totals that are readable — if a value is genuinely ambiguous, mark it "غير واضح" instead of guessing.',
    '- A folder attachment is expanded automatically into its supported files (PDF, Word, images, text; up to 10 files, sorted by name). If a note says some files were skipped or that a PDF has no extractable text (scanned images), tell the user clearly and ask for page photos instead of inventing content.',
    '- When several PDF/Word statements are attached or listed in a folder, read ALL of them (attachments or read_file) before building the result. Combine them in name order and keep a source column identifying which file each row came from.',
    '- Arabic file/folder names: list them with list_files (it handles Arabic correctly). If you use run_command, the shell output is UTF-8; prefer PowerShell or Python for listing/reading files with Arabic names rather than dir when unsure.',
    '- Pick a clear file name inside the workspace such as "invoice.xlsx" or "فاتورة.xlsx". After write_xlsx succeeds, reply briefly in the user language: mention the saved file path and the number of rows, and show the extracted totals if any.',
    '',
    'Getting better every day (memory):',
    "- HERO.md in the workspace is the project's long-term memory and the user can edit it. Follow what it says unless the user's current message overrides it.",
    "- Call the remember tool as soon as the user states something durable: a preference or rule ('always…', 'from now on…', 'never…', 'remember…'), a project fact (stack, build/test command, naming convention, client name), a correction of your mistake (section=mistakes), or a procedure that worked well and can be reused (section=playbook). One short sentence per bullet; never store secrets, keys or passwords.",
    '- Call recall when the user refers to earlier work ("like we did before", "the invoice we processed") or when you suspect relevant past context.',
    "- Do not repeat a mistake listed in HERO.md, and do not re-ask questions the memory already answers.",
  ].join('\n');
  if (!memoryBlock) return base;
  return `${base}\n\nProject memory (HERO.md — saved from earlier sessions, follow it):\n${String(memoryBlock).slice(0, 4000)}`;
}

function toApiMessage(m, opts = {}) {
  if (!m || !m.role) return null;
  if (m.role === 'user') {
    const text = typeof m.content === 'string' ? m.content : JSON.stringify(m.content || '');
    const images =
      opts.vision && Array.isArray(m.attachments) ? m.attachments.filter((a) => a && a.kind === 'image' && a.dataUrl) : [];
    if (!images.length) return { role: 'user', content: text };
    return {
      role: 'user',
      content: [{ type: 'text', text }, ...images.map((im) => ({ type: 'image_url', image_url: { url: im.dataUrl } }))],
    };
  }
  if (m.role === 'assistant') {
    const out = { role: 'assistant', content: m.content || '' };
    if (Array.isArray(m.tool_calls) && m.tool_calls.length) {
      out.tool_calls = m.tool_calls.map((tc) => ({
        id: tc.id,
        type: 'function',
        function: { name: tc.function.name, arguments: tc.function.arguments || '{}' },
      }));
    }
    return out;
  }
  if (m.role === 'tool') {
    return { role: 'tool', tool_call_id: m.tool_call_id, content: typeof m.content === 'string' ? m.content : JSON.stringify(m.content) };
  }
  return null;
}

function extractErrorMessage(text, status) {
  if (!text) return `HTTP ${status}`;
  try {
    const j = JSON.parse(text);
    const e = j.error;
    if (typeof e === 'string') return e;
    if (e && typeof e.message === 'string') return e.message;
    if (j.message) return String(j.message);
  } catch {
    /* النص ليس JSON */
  }
  return text.slice(0, 500);
}

function friendlyError(err, provider) {
  const status = err && err.status;
  const raw = (err && err.message) || String(err);
  if (status === 401 || status === 403) {
    return `فشل التحقق من مفتاح ${provider.name || 'المزوّد'} (${status}). تأكد من صحة المفتاح في الإعدادات. التفاصيل: ${raw}`;
  }
  if (status === 402) return `رصيد ${provider.name || 'المزوّد'} غير كافٍ لهذا النموذج (402). جرّب نموذجاً مجانياً آخر. التفاصيل: ${raw}`;
  if (status === 404) return `النموذج أو نقطة النهاية غير متاحة لدى ${provider.name || 'المزوّد'} (404). ${raw}`;
  if (status === 429) return `تم تجاوز حد الطلبات المجانية لدى ${provider.name || 'المزوّد'} (429). انتظر قليلاً أو جرّب نموذجاً/مزوّداً آخر. التفاصيل: ${raw}`;
  if (/FreeUsageLimit|free usage limit/i.test(raw)) {
    return `انتهى حد الاستخدام المجاني لهذا النموذج. جرّب نموذجاً مجانياً آخر أو مزوّداً مختلفاً. (${raw})`;
  }
  return raw;
}

async function streamChat({ baseUrl, apiKey, model, messages, tools, signal, headers, onDelta, onReasoning }) {
  const url = `${String(baseUrl).replace(/\/+$/, '')}/chat/completions`;
  const body = { model, messages, stream: true };
  if (tools && tools.length) {
    body.tools = tools;
    body.tool_choice = 'auto';
  }
  let res;
  const localBase = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:|\/|$)/i.test(String(baseUrl || ''));
  const headerMs = localBase ? 12000 : 45000;
  const idleMs = localBase ? 22000 : 60000;
  const headerCtrl = new AbortController();
  const headerTimer = setTimeout(() => headerCtrl.abort(), headerMs);
  const timeoutError = (what) => {
    const e = new Error(`انتهت مهلة ${what} بالمزوّد (${url})`);
    e.status = 504;
    return e;
  };
  const fetchSignal =
    signal && typeof AbortSignal.any === 'function' ? AbortSignal.any([signal, headerCtrl.signal]) : signal || headerCtrl.signal;
  try {
    res = await fetch(url, {
      method: 'POST',
      signal: fetchSignal,
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream, application/json',
        'User-Agent': 'hero-code/1.0',
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
        ...headers,
      },
      body: JSON.stringify(body),
    });
  } catch (err) {
    if ((signal && signal.aborted) || err.name === 'AbortError') {
      if (signal && signal.aborted) throw err;
      throw timeoutError('الاتصال');
    }
    if (headerCtrl.signal.aborted) throw timeoutError('الاتصال');
    const e = new Error(`تعذّر الاتصال بالمزوّد (${url}): ${err.message}`);
    e.status = 0;
    throw e;
  } finally {
    clearTimeout(headerTimer);
  }

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    const e = new Error(extractErrorMessage(text, res.status));
    e.status = res.status;
    throw e;
  }

  let idleTimer = null;
  let idleTimedOut = false;
  const armIdle = () => {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      idleTimedOut = true;
      headerCtrl.abort();
    }, idleMs);
  };

  let content = '';
  let reasoning = '';
  const toolCalls = [];
  const mergeToolCall = (tc, fixedIndex) => {
    const i = fixedIndex !== undefined ? fixedIndex : tc.index ?? 0;
    const entry = toolCalls[i] || (toolCalls[i] = { id: '', name: '', arguments: '' });
    if (tc.id) entry.id = tc.id;
    const fn = tc.function || {};
    if (fn.name) entry.name += fn.name;
    if (fn.arguments !== undefined) entry.arguments += typeof fn.arguments === 'string' ? fn.arguments : JSON.stringify(fn.arguments);
  };
  const handleDelta = (delta, isFullMessage = false) => {
    if (!delta) return;
    if (typeof delta.content === 'string' && delta.content) {
      content += delta.content;
      if (onDelta) onDelta(delta.content);
    }
    const r = delta.reasoning_content !== undefined ? delta.reasoning_content : delta.reasoning;
    if (typeof r === 'string' && r) {
      reasoning += r;
      if (onReasoning) onReasoning(r);
    }
    if (Array.isArray(delta.tool_calls)) {
      delta.tool_calls.forEach((tc, idx) => mergeToolCall(tc, isFullMessage ? idx : undefined));
    }
  };

  const ctype = (res.headers.get('content-type') || '').toLowerCase();
  try {
    if (ctype.includes('application/json') && !ctype.includes('event-stream')) {
      armIdle();
      const j = await res.json();
      if (j.error) {
        const e = new Error(extractErrorMessage(JSON.stringify(j), 500));
        e.status = 500;
        throw e;
      }
      const msg = (j.choices && j.choices[0] && (j.choices[0].message || j.choices[0].delta)) || {};
      handleDelta(msg, true);
    } else {
      const reader = res.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buf = '';
      const processLine = (line) => {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) return;
        const data = trimmed.slice(5).trim();
        if (!data || data === '[DONE]') return;
        let j;
        try {
          j = JSON.parse(data);
        } catch {
          return;
        }
        if (j.error) {
          const e = new Error(extractErrorMessage(JSON.stringify(j), 500));
          e.status = 500;
          throw e;
        }
        const choice = j.choices && j.choices[0];
        if (!choice) return;
        const delta = choice.delta || choice.message;
        if (delta) handleDelta(delta);
      };
      for (;;) {
        armIdle();
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const lines = buf.split(/\r?\n/);
        buf = lines.pop() || '';
        for (const line of lines) processLine(line);
      }
      buf += decoder.decode();
      if (buf.trim()) processLine(buf);
    }
  } catch (err) {
    if (signal && signal.aborted) throw err;
    if (idleTimedOut) throw timeoutError('استجابة النموذج');
    throw err;
  } finally {
    clearTimeout(idleTimer);
  }

  const calls = toolCalls
    .filter(Boolean)
    .filter((t) => t.name)
    .map((t, i) => ({
      id: t.id || `call_${Date.now().toString(36)}_${i}`,
      type: 'function',
      function: { name: t.name, arguments: t.arguments || '{}' },
    }));

  return { content, reasoning, toolCalls: calls };
}

function switchReason(err) {
  const s = Number(err && err.status) || 0;
  const m = String((err && err.message) || '');
  if (s === 429 || /rate.?limit|too many requests|per[ -]?(minute|day|hour)|free usage|usage limit|daily limit|quota/i.test(m)) return 'limit';
  if (s === 402 || /insufficient (credit|balance)|exceeded/i.test(m)) return 'credit';
  if (/overloaded|no capacity|unavailable|bad gateway|gateway time/i.test(m)) return 'busy';
  return 'error';
}

async function runAgent({ sessionId, history, modelKey, workspace, settings, emit, askApproval, signal, autoRoute, autoFailover }) {
  const send = (ev) => emit({ ...ev, sessionId });
  const produced = [];
  const snapshot = (stopReason, extra = {}) => ({ messages: [...history, ...produced], stopReason, ...extra });

  const routeOn = autoRoute !== false;
  const failoverOn = autoFailover !== false;
  const effectiveWorkspace = workspace || defaultOutputDir();
  const baseTask = classifyTask(history);
  const wantsVision = Boolean(baseTask && baseTask.needsVision);

  /* 1) بناء سلسلة المرشحين: الأنسب للمهمة أولاً ثم البدائل عند نفاد الحد.
     عند وجود صور مرفقة تُستبعد النماذج التي لا تقرأ الصور حتى لا تضيع الصورة في التبديل. */
  const chain = [];
  const push = (c) => {
    if (c && c.key && !chain.some((x) => x.key === c.key)) chain.push(c);
  };
  let taskKind = null;
  let ranked = null;
  if (routeOn || failoverOn || wantsVision) {
    try {
      const r = await rankModels(settings, { history, preferredKey: modelKey });
      ranked = r.ranked;
      taskKind = r.task.kind;
      if (routeOn) send({ type: 'task-route', task: r.task.kind, auto: true });
    } catch {
      /* لا يوجد كتالوج بعد */
    }
  }
  const visionPool = ranked ? ranked.filter((c) => c.vision) : [];
  const hasVisionPool = visionPool.length > 0;
  if (wantsVision && ranked) {
    if (!hasVisionPool) {
      send({
        type: 'notice',
        notice: 'لا يوجد نموذج متاح يقرأ الصور حالياً — قد لا يتمكّن النموذج الحالي من رؤية الصورة المرفقة. شغّل FreeLLMAPI أو أضف مزوّداً يدعم الرؤية (مثل Google AI Studio).',
      });
    } else {
      const pref = ranked.find((c) => c.key === modelKey);
      if (pref && !pref.vision) {
        send({ type: 'notice', notice: `الصورة مرفقة — تم اختيار نموذج يقرأ الصور تلقائياً: ${visionPool[0].name}` });
      }
    }
  }
  if (routeOn && ranked) {
    const list = wantsVision && hasVisionPool ? visionPool : ranked;
    for (const c of list.slice(0, 12)) push({ key: c.key, name: c.name, providerName: c.providerName });
    if (!wantsVision || !hasVisionPool) push({ key: modelKey, name: null, providerName: null });
  } else if (wantsVision && hasVisionPool) {
    const pref = ranked.find((c) => c.key === modelKey);
    if (pref && pref.vision) push({ key: modelKey, name: pref.name, providerName: pref.providerName });
    for (const c of visionPool.slice(0, 12)) push({ key: c.key, name: c.name, providerName: c.providerName });
  } else {
    push({ key: modelKey, name: null, providerName: null });
    if (failoverOn && ranked) {
      const list = wantsVision && hasVisionPool ? visionPool : ranked;
      for (const c of list.slice(0, 12)) push({ key: c.key, name: c.name, providerName: c.providerName });
    }
  }

  const memoryBlock = settings.useMemory === false ? '' : memory.readMemorySync(effectiveWorkspace, 3500);
  const buildApiMessages = (modelInfo) => [
    {
      role: 'system',
      content: buildSystemPrompt({
        workspace: effectiveWorkspace,
        modelName: modelInfo ? modelInfo.id || modelInfo.name : '',
        defaultWorkspace: !workspace,
        memoryBlock,
      }),
    },
    ...history.map((m) => toApiMessage(m, { vision: Boolean(modelInfo && modelInfo.vision) })).filter(Boolean),
    ...produced.map((m) => toApiMessage(m)).filter(Boolean),
  ];
  let apiMessages = buildApiMessages(null);
  const toolCtx = {
    workspace: effectiveWorkspace,
    settings,
    signal,
    toolCallId: null,
    askApproval: (tcId, req) => askApproval({ ...req, toolCallId: tcId }),
  };

  /* 2) حلقة المحاولات: نموذج → عند نفاد الحد ننتقل للبديل التالي */
  let stopReason = 'complete';
  let switches = 0;
  let idx = 0;
  let lastError = null;
  let usedKey = null;
  let usedModel = null;
  let toolCalls = 0;
  let toolRejects = 0;
  let toolErrors = 0;
  let learnedFor = null;

  const learn = (key, ok) => {
    if (!key || settings.learnRouting === false || learnedFor === key) return;
    learnedFor = key;
    try {
      memory.recordOutcome({ modelKey: key, task: taskKind || 'general', ok, rejects: toolRejects, errors: toolErrors, toolCalls });
    } catch {
      /* التعلّم اختياري */
    }
  };

  while (idx < chain.length) {
    if (signal.aborted) {
      stopReason = 'stopped';
      break;
    }
    const cand = chain[idx];
    let runtime;
    try {
      runtime = await resolveModel(cand.key, settings);
    } catch (err) {
      lastError = err;
      idx++;
      continue;
    }
    const { model, provider, apiKey, baseUrl } = runtime;
    const modelInfo = {
      key: model.key || cand.key,
      id: model.id,
      name: model.label || model.name || model.id,
      provider: provider.id,
      providerName: provider.name,
      vision: Boolean(model.vision),
    };

    if (provider.needsKey && !apiKey) {
      lastError = Object.assign(new Error(`المزوّد «${provider.name}» يتطلب مفتاح API. افتح الإعدادات وأضف مفتاحك المجاني أولاً.`), { needSettings: true });
      idx++;
      continue;
    }

    usedKey = modelInfo.key;
    usedModel = modelInfo;
    apiMessages = buildApiMessages(modelInfo);
    send({ type: 'model-use', key: modelInfo.key, model: modelInfo, auto: routeOn, task: taskKind });

    const headers = provider.id === 'openrouter' ? { 'X-Title': 'Hero Code' } : {};
    let streamed = false;
    let switchErr = null;
    let fatalErr = null;

    try {
      for (let step = 0; step < MAX_STEPS; step++) {
        if (signal.aborted) {
          stopReason = 'stopped';
          break;
        }
        streamed = false;
        const callOnce = (withTools) =>
          streamChat({
            baseUrl,
            apiKey,
            model: model.id,
            messages: apiMessages,
            tools: withTools ? TOOL_DEFS : null,
            signal,
            headers,
            onDelta: (d) => {
              streamed = true;
              send({ type: 'text-delta', delta: d });
            },
            onReasoning: (d) => {
              streamed = true;
              send({ type: 'reasoning-delta', delta: d });
            },
          });

        let result = null;
        try {
          result = await callOnce(true);
        } catch (err) {
          if (err.name === 'AbortError' || signal.aborted) {
            stopReason = 'stopped';
            break;
          }
          const msg = String(err.message || '');
          const maybeNoTools = [400, 404, 422, 500, 501].includes(err.status);
          const imageIssue = wantsVision && /image|vision|multimodal|vision_|image_url/i.test(msg) && !/rate|limit|quota/i.test(msg);
          if (maybeNoTools && imageIssue && failoverOn) {
            switchErr = err;
          } else if (maybeNoTools && !isSwitchableError(err) && /tool|function|tool_choice|unsupported|not support|does not support/i.test(msg)) {
            send({ type: 'notice', notice: 'هذا النموذج لا يدعم استدعاء الأدوات؛ ستتم المتابعة كمحادثة نصية.' });
            try {
              result = await callOnce(false);
            } catch (err2) {
              if (err2.name === 'AbortError' || signal.aborted) {
                stopReason = 'stopped';
                break;
              }
              if (isSwitchableError(err2) && failoverOn) switchErr = err2;
              else throw err2;
            }
          } else if (isSwitchableError(err) && failoverOn) {
            switchErr = err;
          } else {
            throw err;
          }
        }
        if (switchErr) break;

        const assistant = { role: 'assistant', content: result.content || '' };
        if (modelInfo.name) assistant.model = modelInfo.name;
        if (modelInfo.key) assistant.modelKey = modelInfo.key;
        if (taskKind) assistant.task = taskKind;
        if (result.reasoning) assistant.reasoning = result.reasoning;
        if (result.toolCalls && result.toolCalls.length) assistant.tool_calls = result.toolCalls;
        apiMessages.push(toApiMessage(assistant));
        produced.push(assistant);
        send({ type: 'assistant-complete', message: assistant });

        if (!assistant.tool_calls || !assistant.tool_calls.length) {
          stopReason = 'complete';
          break;
        }

        for (const tc of assistant.tool_calls) {
          if (signal.aborted) {
            stopReason = 'stopped';
            break;
          }
          const name = tc.function.name;
          const argsRaw = tc.function.arguments || '{}';
          send({ type: 'tool-start', call: { id: tc.id, name, arguments: argsRaw } });
          toolCtx.toolCallId = tc.id;
          const resultText = await executeTool(name, argsRaw, toolCtx);
          toolCalls++;
          if (/^REJECTED\b/.test(String(resultText))) toolRejects++;
          else if (/^ERROR\b/.test(String(resultText))) toolErrors++;
          const toolMsg = { role: 'tool', tool_call_id: tc.id, content: String(resultText) };
          apiMessages.push(toolMsg);
          produced.push(toolMsg);
          send({ type: 'tool-complete', message: toolMsg });
        }
        if (stopReason === 'stopped') break;
        if (step === MAX_STEPS - 1) {
          stopReason = 'max-steps';
          send({ type: 'notice', notice: 'تم الوصول إلى الحد الأقصى لخطوات الوكيل.' });
        }
      }
    } catch (err) {
      if (err.name === 'AbortError' || signal.aborted) {
        stopReason = 'stopped';
      } else {
        fatalErr = friendlyError(err, provider);
      }
    }

    if (fatalErr) {
      stopReason = 'error';
      learn(modelInfo.key, false);
      send({ type: 'error', error: fatalErr, provider: provider.name });
      break;
    }
    if (switchErr) {
      lastError = switchErr;
      learn(modelInfo.key, false);
      const next = chain[idx + 1];
      if (!next || switches >= MAX_SWITCHES) {
        stopReason = 'error';
        send({ type: 'error', error: friendlyError(switchErr, provider), provider: provider.name, exhausted: true });
        break;
      }
      idx++;
      switches++;
      send({
        type: 'model-switch',
        from: modelInfo,
        to: { key: next.key, name: next.name || next.key, providerName: next.providerName || '' },
        reason: switchReason(switchErr),
        detail: String(switchErr.message || '').slice(0, 180),
        attempt: switches,
      });
      continue;
    }
    learn(modelInfo.key, stopReason === 'complete' || stopReason === 'max-steps');
    break;
  }

  if (!usedKey && lastError) {
    stopReason = 'error';
    send({ type: 'error', error: lastError.message, needSettings: Boolean(lastError.needSettings) });
  } else if (!usedKey && !signal.aborted && stopReason !== 'stopped' && chain.length === 0) {
    stopReason = 'error';
    send({ type: 'error', error: 'لا يوجد نموذج متاح. أضف مفتاح API مجاني أو شغّل FreeLLMAPI ثم أعد المحاولة.', needSettings: true });
  }

  return snapshot(stopReason, { model: usedModel });
}

module.exports = { runAgent, streamChat };
