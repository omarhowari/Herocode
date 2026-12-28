(() => {
  'use strict';

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const api = window.api;

  const state = {
    info: null,
    settings: null,
    catalog: null,
    catalogBusy: false,
    sessions: [],
    current: null,
    running: false,
    live: null,
    modal: null,
    modelSearch: '',
    modelFilter: 'all',
    openTools: new Map(),
    banner: null,
    liveTimer: 0,
    remotePair: null,
    liveAt: 0,
    attachments: [],
    update: null,
    updateBusy: false,
    updateProgress: null,
    updatePctShown: null,
    auth: null,
    user: null,
    authUsers: null,
    authUsersLoading: false,
    authUsersError: '',
    voice: { rec: null, stream: null, chunks: [], startedAt: 0, timer: 0, busy: false, mime: 'audio/webm', cancel: false },
    call: {
      active: false,
      phase: 'idle',
      muted: false,
      run: 0,
      stream: null,
      audioCtx: null,
      analyser: null,
      audioBuf: null,
      sourceNode: null,
      mime: '',
      rec: null,
      chunks: [],
      recStopping: false,
      cancelled: false,
      recStartedAt: 0,
      vadTimer: 0,
      recMaxTimer: 0,
      resumeTimer: 0,
      retryTimer: 0,
      durTimer: 0,
      heardSpeech: false,
      speechHold: 0,
      silenceSince: 0,
      noiseFloor: 0.008,
      level: 0,
      startedAt: 0,
      transcript: '',
      reply: '',
      error: '',
      speechFinish: null,
      speakSkip: false,
      audioEl: null,
      vadReadyAt: 0,
    },
  };

  const els = {};
  const TASK_LABELS = { chat: 'محادثة', code: 'برمجة', reason: 'تحليل واستدلال', answer: 'سؤال وجواب', long: 'مستند طويل', ocr: 'قراءة صور وخط يد' };
  const SWITCH_LABELS = { limit: 'نفاد الحد', credit: 'انتهاء الرصيد', busy: 'المزوّد مشغول', error: 'خطأ مؤقت' };
  const TIERS = ['auto', 'efficient', 'fast', 'ultimate'];
  const TIER_LABELS = { auto: 'تلقائي', efficient: 'اقتصادي', fast: 'سريع', ultimate: 'أقصى أداء' };
  const TIER_TIPS = {
    auto: 'المستوى: تلقائي — يوازن بين القوة والسرعة حسب المهمة (اضغط للتبديل)',
    efficient: 'المستوى: اقتصادي — نماذج خفيفة سريعة الاستجابة تستهلك أقل حد مجاني (اضغط للتبديل)',
    fast: 'المستوى: سريع — يفضّل المزوّدين الأسرع مثل Groq وCerebras وGemini Flash (اضغط للتبديل)',
    ultimate: 'المستوى: أقصى أداء — يفضّل أقوى النماذج الاستدلالية المتاحة مجاناً (اضغط للتبديل)',
  };
  const MIC_ICON =
    '<svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><path fill="currentColor" d="M12 14a3 3 0 0 0 3-3V6a3 3 0 1 0-6 0v5a3 3 0 0 0 3 3zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.92V21h2v-3.08A7 7 0 0 0 19 11h-2z"/></svg>';
  const LOGO_SVG = (cls) =>
    `<img class="${cls}" src="../assets/icon.png" alt="" aria-hidden="true" draggable="false" />`;

  const SEND_ICON =
    '<svg viewBox="0 0 24 24" width="17" height="17" style="transform:scaleX(-1)" aria-hidden="true"><path fill="currentColor" d="M3.4 20.4l17.45-7.48a1 1 0 000-1.84L3.4 3.6a.993.993 0 00-1.39.91L2 9.12c0 .5.37.93.87.99L17 12 2.87 13.88c-.5.07-.87.5-.87 1l.01 4.61c0 .71.73 1.2 1.39.91z"/></svg>';

  const SPEAKER_ICON =
    '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path fill="currentColor" d="M4 9v6h4l5 4V5L8 9H4zm12.5 3a4.5 4.5 0 0 0-2.5-4.03v8.06A4.5 4.5 0 0 0 16.5 12zm-2.5-7.4v2.06a5.5 5.5 0 0 1 0 10.68v2.06a7.5 7.5 0 0 0 0-14.8z"/></svg>';

  const CLIP_ICON =
    '<svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><path fill="currentColor" d="M16.5 11.5v4.5a5 5 0 0 1-10 0V6a3.2 3.2 0 0 1 6.4 0v8.9a1.6 1.6 0 0 1-3.2 0V7.2H8v7.7a3.3 3.3 0 0 0 6.6 0V6a4.9 4.9 0 0 0-9.8 0v10a6.7 6.7 0 0 0 13.4 0v-4.5h-1.7z"/></svg>';
  const FOLDER_ICON =
    '<svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><path fill="currentColor" d="M10 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-8l-2-2z"/></svg>';
  const FILE_ICON_SM =
    '<svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true"><path fill="currentColor" d="M6 2h8l4 4v16H6z" opacity=".35"/><path fill="currentColor" d="M6 1h7l5 5v13a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V2a1 1 0 0 1 1-1zm7 1.9V7h4.1z"/></svg>';
  const UPDATE_ICON =
    '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M12 3.5v8.3l3.1-3.1 1.4 1.4-5.1 5.1a1 1 0 0 1-1.4 0L4.9 10.1l1.4-1.4L9.4 11.8V3.5z"/><path fill="currentColor" d="M4.5 17.5h15V20h-15z"/></svg>';
  const SPIN_ICON = '<span class="upd-spin">⟳</span>';

  const CALL_ICON =
    '<svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><path fill="currentColor" d="M6.62 10.79a15.05 15.05 0 0 0 6.59 6.59l2.2-2.2a1 1 0 0 1 1.02-.24c1.12.37 2.33.57 3.57.57a1 1 0 0 1 1 1V20a1 1 0 0 1-1 1C10.61 21 3 13.39 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.45.57 3.57a1 1 0 0 1-.25 1.02l-2.2 2.2z"/></svg>';
  const MIC_OFF_ICON =
    '<svg viewBox="0 0 24 24" width="25" height="25" aria-hidden="true"><path fill="currentColor" d="M19 11h-1.7c0 .74-.16 1.43-.43 2.05l1.23 1.23c.56-.98.9-2.09.9-3.28zm-4.02.17c0-.06.02-.11.02-.17V5a3 3 0 0 0-5.68-1.33L14.98 11.17zM4.27 3 3 4.27l6.01 6.01V11a3 3 0 0 0 3 3c.23 0 .44-.03.65-.08l1.66 1.66c-.71.33-1.5.52-2.31.52a5.98 5.98 0 0 1-6-6H4.3A7 7 0 0 0 11 17.93V21h2v-3.07c.91-.11 1.77-.38 2.56-.78L19.73 21 21 19.73 4.27 3z"/></svg>';
  const HANGUP_ICON =
    '<svg viewBox="0 0 24 24" width="28" height="28" aria-hidden="true"><path fill="currentColor" d="M12 9c-1.6 0-3.15.25-4.6.72v3.1c0 .39-.23.74-.56.9-.98.49-1.87 1.12-2.66 1.85-.18.18-.43.28-.7.28-.28 0-.53-.11-.71-.29L.29 13.08a.956.956 0 0 1-.29-.7c0-.28.11-.53.29-.71C3.34 8.78 7.46 7 12 7s8.66 1.78 11.71 4.67c.18.18.29.43.29.71 0 .28-.11.53-.29.71l-2.48 2.48c-.18.18-.43.29-.71.29-.27 0-.52-.11-.7-.28a11.27 11.27 0 0 0-2.67-1.85.996.996 0 0 1-.56-.9v-3.1C15.15 9.25 13.6 9 12 9z"/></svg>';

  const TOOL_LABELS = {
    list_files: { label: 'عرض الملفات', ic: '☰' },
    read_file: { label: 'قراءة ملف', ic: '▤' },
    write_file: { label: 'كتابة ملف', ic: '✎' },
    edit_file: { label: 'تعديل ملف', ic: '✎' },
    run_command: { label: 'تشغيل أمر', ic: '❯' },
    grep_search: { label: 'بحث في الملفات', ic: '⌕' },
    write_xlsx: { label: 'إنشاء ملف Excel', ic: '▦' },
    remember: { label: 'حفظ في الذاكرة', ic: '✦' },
    recall: { label: 'تذكّر من الجلسات', ic: '⌕' },
  };
  const memoryFileName = 'HERO.md';

  /* ================================ أدوات مساعدة ================================ */

  function escapeHtml(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function uid() {
    if (window.crypto && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
    return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }

  function fmtCtx(n) {
    if (!n) return '';
    if (n >= 1000000) return `${Math.round(n / 100000) / 10}M`;
    if (n >= 1000) return `${Math.round(n / 1000)}K`;
    return String(n);
  }

  function fmtTime(ts) {
    if (!ts) return '';
    const diff = Math.max(0, Date.now() - ts);
    const m = Math.floor(diff / 60000);
    if (m < 1) return 'الآن';
    if (m < 60) return `منذ ${m} د`;
    const h = Math.floor(m / 60);
    if (h < 24) return `منذ ${h} س`;
    const d = Math.floor(h / 24);
    if (d < 30) return `منذ ${d} ي`;
    try {
      return new Date(ts).toLocaleDateString('ar', { day: 'numeric', month: 'short' });
    } catch {
      return '';
    }
  }

  function cleanErr(err) {
    return String((err && err.message) || err || '').replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, '');
  }

  function toast(text, kind = 'info', ms = 4200) {
    const box = $('#toasts');
    if (!box) return;
    const t = document.createElement('div');
    t.className = `toast ${kind}`;
    t.textContent = text;
    box.appendChild(t);
    setTimeout(() => {
      t.style.opacity = '0';
      t.style.transition = 'opacity .25s';
      setTimeout(() => t.remove(), 320);
    }, ms);
  }

  function getActiveModel() {
    const key = state.settings && state.settings.model;
    if (!key || !state.catalog) return null;
    return state.catalog.models.find((m) => m.key === key) || null;
  }

  function modelLabel(m) {
    if (!m) return '';
    return m.label || m.name || m.id || '';
  }

  function getDisplayModel() {
    const live = state.live;
    if (live && live.activeModel) {
      const am = live.activeModel;
      const inCat = state.catalog && state.catalog.models.find((m) => m.key === am.key);
      if (inCat) return inCat;
      return { key: am.key, name: am.name, provider: am.provider, providerName: am.providerName, free: true, local: false };
    }
    return getActiveModel();
  }

  function getProvider(id) {
    return (state.catalog && state.catalog.providers.find((p) => p.id === id)) || null;
  }

  function modelShortName(key) {
    const m = state.catalog && state.catalog.models.find((x) => x.key === key);
    if (m) return modelLabel(m);
    return String(key || '').split('::').slice(1).join('::');
  }

  /* ================================ Markdown ================================ */

  const EXT_LANG = {
    js: 'javascript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript',
    ts: 'typescript', tsx: 'typescript', py: 'python', sh: 'bash', shell: 'bash', zsh: 'bash',
    html: 'xml', vue: 'xml', svg: 'xml', yml: 'yaml', bat: 'dos', cmd: 'dos', ps1: 'powershell',
    md: 'markdown', jsonc: 'json', cs: 'csharp', kt: 'kotlin', rb: 'ruby', rs: 'rust',
    sql: 'sql', css: 'css', scss: 'scss', php: 'php', go: 'go', java: 'java', cpp: 'cpp', c: 'c',
  };

  function mdToHtml(text) {
    if (!text) return '';
    let html;
    try {
      if (window.marked) html = window.marked.parse(String(text), { gfm: true, breaks: true });
      else throw new Error('marked missing');
    } catch {
      html = escapeHtml(text).replace(/\n/g, '<br>');
    }
    try {
      if (window.DOMPurify) return window.DOMPurify.sanitize(html, { ADD_ATTR: ['target'] });
    } catch {
      /* تجاهل */
    }
    return html;
  }

  function enhanceCode(root) {
    if (!window.hljs || !root) return;
    $$('pre > code', root).forEach((codeEl) => {
      const pre = codeEl.parentElement;
      if (!pre || (pre.parentElement && pre.parentElement.classList.contains('code-block'))) return;
      const cls = codeEl.className || '';
      const m = /language-([\w+#-]+)/.exec(cls);
      const rawLang = m ? m[1].toLowerCase() : '';
      const lang = EXT_LANG[rawLang] || rawLang;
      const raw = codeEl.textContent || '';
      const wrap = document.createElement('div');
      wrap.className = 'code-block';
      const head = document.createElement('div');
      head.className = 'code-head';
      const langSpan = document.createElement('span');
      langSpan.className = 'code-lang';
      langSpan.textContent = rawLang || 'code';
      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'code-copy';
      copyBtn.textContent = 'نسخ';
      head.appendChild(langSpan);
      head.appendChild(copyBtn);
      pre.replaceWith(wrap);
      wrap.appendChild(head);
      wrap.appendChild(pre);
      if (lang && window.hljs.getLanguage(lang)) {
        try {
          codeEl.innerHTML = window.hljs.highlight(raw, { language: lang, ignoreIllegals: true }).value;
        } catch {
          /* اترك النص كما هو */
        }
      }
    });
  }

  /* ================================ رسائل وأدوات ================================ */

  function parseArgs(raw) {
    if (!raw) return {};
    if (typeof raw === 'object') return raw;
    try {
      return JSON.parse(raw);
    } catch {
      return { _raw: String(raw) };
    }
  }

  function toolArgSummary(name, args) {
    if (!args) return '';
    if (name === 'run_command') return args.command || '';
    if (name === 'grep_search') return args.pattern || '';
    if (name === 'list_files') return args.path || '.';
    if (name === 'remember') return args.text || '';
    if (name === 'recall') return args.query || '';
    return args.path || '';
  }

  function toolCardHtml(tc, toolResults, live) {
    const name = (tc.function && tc.function.name) || 'tool';
    const args = parseArgs(tc.function && tc.function.arguments);
    const meta = TOOL_LABELS[name] || { label: name, ic: '⚙' };
    const result = toolResults.has(tc.id) ? toolResults.get(tc.id) : null;
    const liveTool = live && live.tools.get(tc.id);
    const approval = live && live.approvals.get(tc.id);
    const resolved = live ? live.resolved.get(tc.id) : undefined;

    let status;
    if (result !== null) {
      if (result.startsWith('REJECTED')) status = 'rejected';
      else if (result.startsWith('ERROR')) status = 'error';
      else status = 'done';
    } else if (approval) {
      status = 'approval';
    } else {
      status = 'running';
    }
    const statusText =
      { running: 'قيد التنفيذ…', done: 'تم', error: 'خطأ', rejected: 'مرفوض', approval: 'بانتظار الموافقة' }[status] || status;

    let open = state.openTools.get(tc.id);
    if (open === undefined) {
      open = status === 'approval' || status === 'error' || status === 'rejected' || (name === 'run_command' && status === 'done');
    }

    let approvalHtml = '';
    if (approval) {
      let title = 'طلب إذن';
      let detail = '';
      if (approval.kind === 'command') {
        title = 'طلب تشغيل أمر في الطرفية';
        detail = `<div class="approval-detail">$ ${escapeHtml(approval.command)}${
          approval.cwd && approval.cwd !== '.' ? `\n# cwd: ${escapeHtml(approval.cwd)}` : ''
        }</div>`;
      } else if (approval.kind === 'write') {
        title = `طلب ${approval.exists ? 'إعادة كتابة' : 'إنشاء'} ملف: ${approval.path}`;
        detail = `<div class="approval-detail">${escapeHtml(approval.contentPreview || '')}${
          approval.contentLength > 8000 ? '\n… (المحتوى مقتطع)' : ''
        }</div>`;
      } else if (approval.kind === 'edit') {
        title = `طلب تعديل ملف: ${approval.path}`;
        detail = `<div class="approval-detail"><span class="del">- ${escapeHtml(approval.oldString || '')}</span><span class="ins">+ ${escapeHtml(
          approval.newString || ''
        )}</span></div>`;
      } else if (approval.kind === 'xlsx') {
        title = `طلب ${approval.exists ? 'إعادة كتابة' : 'إنشاء'} ملف Excel: ${approval.path}`;
        detail = `<div class="approval-detail xlsx-preview">${escapeHtml(approval.contentPreview || '')}${
          approval.contentLength > 8000 ? '\n… (المحتوى مقتطع)' : ''
        }</div>`;
      }
      const scopeHint =
        approval.kind === 'command'
          ? 'السماح دائماً = لن يسألك مجدداً عن أي أمر طرفية · للجلسة = هذا الأمر حتى إغلاق التطبيق · رفض دائماً = منع هذا الأمر لاحقاً'
          : 'السماح دائماً = لن يسألك مجدداً عن أي كتابة أو تعديل ملفات · للجلسة = هذا الملف حتى إغلاق التطبيق · رفض دائماً = منع تعديل هذا الملف لاحقاً';
      const dataAttrs = `data-approval-id="${escapeHtml(approval.id)}" data-tc="${escapeHtml(tc.id)}"`;
      approvalHtml = `<div class="approval-bar">
        <div class="approval-title">⚠ ${escapeHtml(title)}</div>
        ${detail}
        <div class="approval-actions">
          <button class="btn-approve" type="button" ${dataAttrs} data-ap-decision="once">موافقة مرة واحدة</button>
          <button class="btn-always" type="button" ${dataAttrs} data-ap-decision="always">السماح دائماً</button>
          <button class="btn-session" type="button" ${dataAttrs} data-ap-decision="session">السماح للجلسة</button>
          <button class="btn-reject" type="button" ${dataAttrs} data-ap-decision="reject">رفض</button>
          <button class="btn-deny" type="button" ${dataAttrs} data-ap-decision="deny">رفض دائماً</button>
        </div>
        <div class="approval-scope-hint">${escapeHtml(scopeHint)}</div>
      </div>`;
    } else if (resolved !== undefined && result === null) {
      approvalHtml = `<div style="padding:8px 13px 10px"><div class="approval-resolved ${resolved ? 'yes' : 'no'}">${
        resolved ? '✓ تمت الموافقة — جارٍ التنفيذ…' : '✗ تم الرفض'
      }</div></div>`;
    }

    let bodyHtml = '';
    if (result !== null) {
      const display = result.replace(/^(REJECTED|ERROR):\s*/, '');
      const rtl = status === 'rejected' || status === 'error' || /[\u0600-\u06FF]/.test(display);
      bodyHtml = `<div class="tool-body ${rtl ? 'rtl-body' : ''}">${escapeHtml(display)}</div>`;
    }

    let xlsxActionsHtml = '';
    if (name === 'write_xlsx' && result !== null && status === 'done' && args.path) {
      xlsxActionsHtml = `<div class="xlsx-actions">
        <button class="btn-mini xlsx-open" type="button" data-open-file="${escapeHtml(args.path)}">فتح الملف في Excel</button>
        <button class="btn-mini" type="button" data-reveal-file="${escapeHtml(args.path)}">إظهار في المجلد</button>
      </div>`;
    }

    return `<div class="tool ${status}${open ? ' open' : ''}" data-tool-id="${escapeHtml(tc.id)}">
      <div class="tool-head" data-toggle-tool="${escapeHtml(tc.id)}">
        <span class="tool-ic">${meta.ic}</span>
        <span class="tool-name">${escapeHtml(meta.label)}</span>
        <span class="tool-arg" title="${escapeHtml(toolArgSummary(name, args))}">${escapeHtml(toolArgSummary(name, args))}</span>
        <span class="tool-status ${status}">${statusText}</span>
        <span class="tool-chev">▾</span>
      </div>
      ${approvalHtml}
      ${xlsxActionsHtml}
      ${open ? bodyHtml : ''}
    </div>`;
  }

  function assistantHtml(msg, toolResults, live, modelName, idx = -1) {
    const parts = [];
    const mname = msg.model || modelName;
    parts.push(
      `<div class="role-row">${LOGO_SVG('logo-mark')}<span class="rname">hero code</span>${
        mname ? `<span class="rmodel">${escapeHtml(mname)}</span>` : ''
      }</div>`
    );
    if (msg.reasoning) {
      parts.push(
        `<details class="reasoning"><summary>الاستدلال</summary><div class="rbody" dir="auto">${escapeHtml(msg.reasoning)}</div></details>`
      );
    }
    if (msg.content) {
      const rate = Number(msg.rating) || 0;
      const rateHtml =
        idx >= 0
          ? `<span class="rate-group">
              <button class="rate-btn${rate === 1 ? ' on' : ''}" type="button" data-rate="1" data-msg-idx="${idx}" title="رد صحيح — سيتعلّم Hero منّه">👍</button>
              <button class="rate-btn${rate === -1 ? ' on' : ''}" type="button" data-rate="-1" data-msg-idx="${idx}" title="رد سيّئ — لن يكرّره Hero">👎</button>
            </span>`
          : '';
      parts.push(
        `<div class="md">${mdToHtml(msg.content)}</div>`,
        `<div class="turn-foot"><button class="speak-btn" type="button" data-speak title="استمع إلى هذا الرد">${SPEAKER_ICON}</button>${rateHtml}${
          rate ? `<span class="rate-note ${rate === 1 ? 'good' : 'bad'}">${rate === 1 ? '✓ رد جيد — سأكرّر هذا النهج' : '✓ رد سيّئ — لن أكرّره'}</span>` : ''
        }</div>`
      );
    }
    if (Array.isArray(msg.tool_calls)) {
      for (const tc of msg.tool_calls) parts.push(toolCardHtml(tc, toolResults, live));
    }
    return `<div class="turn msg-assistant">${parts.join('')}</div>`;
  }

  function suggestionHtml(title, desc, prompt, attach = false) {
    return `<button class="suggestion" type="button" data-suggest="${escapeHtml(prompt)}"${attach ? ' data-suggest-attach="1"' : ''}>
      <div class="sg-title">${escapeHtml(title)}</div>
      <div class="sg-desc">${escapeHtml(desc)}</div>
    </button>`;
  }

  function welcomeHtml() {
    const cat = state.catalog;
    const stats = (cat && cat.stats) || { totalModels: 0, freeModels: 0, providers: 0, configuredProviders: 0 };
    const ws = state.settings.workspace;
    const configured = cat ? cat.providers.some((p) => p.configured && p.modelCount > 0 && !p.local) : false;
    return `<div class="welcome">
      ${LOGO_SVG('welcome-logo')}
      <div class="welcome-stars ltr" aria-hidden="true"><span>★</span><span>★</span><span>★</span></div><div class="welcome-word ltr">hero code</div>
      <h1>وكيل برمجة بالنماذج المجانية</h1>
      <p class="w-sub">يختار النموذج الأنسب لكل مهمة تلقائياً ويبدّله عند نفاد الحد المجاني. اختر مجلد المشروع ثم اطلب من الوكيل قراءة الملفات وتعديلها وتشغيل الأوامر — كتابةً أو صوتاً.</p>
      <div class="w-stats">
        <span class="w-stat green"><b>${stats.freeModels}</b> نموذج مجاني</span>
        <span class="w-stat"><b>${stats.providers}</b> مزوّد</span>
        <span class="w-stat"><b>${stats.totalModels}</b> نموذج في الكتالوج</span>
        ${configured ? `<span class="w-stat"><b>${stats.configuredProviders}</b> مزوّد مهيّأ</span>` : ''}
      </div>
      ${
        !ws
          ? `<div class="callout warn"><span class="c-ic">◈</span><div class="c-txt">لم تختر مجلد المشروع بعد<small>اختر مجلداً ليتمكن الوكيل من قراءة الملفات وتعديلها وتشغيل الأوامر بداخله.</small></div><button class="btn-primary" type="button" data-action="pick-folder">اختيار مجلد</button></div>`
          : ''
      }
      ${
        !configured && cat
          ? `<div class="callout"><span class="c-ic">⚿</span><div class="c-txt">لا يوجد مزوّد مهيّأ بعد<small>شغّل تطبيق FreeLLMAPI على جهازك ليكتشفه الوكيل تلقائياً، أو أضف مفتاح API مجاني: OpenRouter، Google AI Studio، Groq، Cerebras، OpenCode Zen.</small></div><button class="btn-primary" type="button" data-action="open-settings">فتح الإعدادات</button></div>`
          : ''
      }
      <div class="suggestions">
        ${suggestionHtml('استكشف المشروع', 'اشرح بنية المشروع والملفات الرئيسية', 'اشرح لي بنية هذا المشروع والملفات الرئيسية فيه')}
        ${suggestionHtml('أنشئ صفحة ويب', 'صفحة هبوط عصرية بـ HTML و CSS', 'أنشئ صفحة هبوط عصرية وأنيقة بـ HTML و CSS داخل مجلد المشروع')}
        ${suggestionHtml('حسّن الكود', 'أضف اختبارات أو تحسينات للكود الموجود', 'افحص الكود الموجود وأضف له تحسينات واختبارات مناسبة')}
        ${suggestionHtml('أصلح الأخطاء', 'افحص المشروع وأصلح أي أخطاء', 'افحص المشروع وأصلح أي أخطاء أو مشاكل تجدها ثم تحقق من النتيجة')}
        ${suggestionHtml('حوّل فاتورة على Excel', 'أرفق صورة فاتورة (حتى بخط اليد) وحوّلها إلى ملف Excel', 'استخرج بيانات هذه الفاتورة وحوّلها إلى ملف Excel بهذه الأعمدة: ', true)}
      </div>
    </div>`;
  }

  /* ================================ عرض المحادثة ================================ */

  function nearBottom() {
    const c = els.chat;
    if (!c) return true;
    return c.scrollHeight - c.scrollTop - c.clientHeight < 160;
  }

  function scrollToBottom(force) {
    const c = els.chat;
    if (!c) return;
    if (force || nearBottom()) c.scrollTop = c.scrollHeight;
  }

  function currentActivity() {
    const live = state.live;
    if (!live) return '';
    if (live.approvals.size) return 'بانتظار موافقتك…';
    for (const t of live.tools.values()) {
      if (t.status === 'running' && !live.steps.some((s) => s.role === 'tool' && s.tool_call_id === t.id)) {
        const meta = TOOL_LABELS[t.name] || { label: t.name };
        return `جارٍ تنفيذ: ${meta.label}…`;
      }
    }
    return 'جارٍ التفكير…';
  }

  function updateLiveDom() {
    const stream = document.getElementById('live-stream');
    if (!stream) return;
    const live = state.live;
    if (!live) {
      stream.innerHTML = '';
      return;
    }
    let html = '';
    if (live.reasoning || live.text) {
      html += `<div class="role-row">${LOGO_SVG('logo-mark')}<span class="rname">hero code</span></div>`;
      if (live.reasoning) {
        html += `<details class="reasoning" open><summary>الاستدلال</summary><div class="rbody" dir="auto">${escapeHtml(live.reasoning)}</div></details>`;
      }
      if (live.text) html += `<div class="md">${mdToHtml(live.text)}</div>`;
      html += '<span class="stream-cursor"></span>';
    } else if (state.running) {
      html += `<div class="typing-row"><span class="dots"><span></span><span></span><span></span></span><span>${escapeHtml(currentActivity())}</span></div>`;
    }
    stream.innerHTML = html;
    // لا نبرز الكود أثناء البثّ — يتم ذلك مرة واحدة عند اكتمال الرسالة
  }

  function scheduleLive() {
    if (state.liveTimer) return;
    const now = performance.now();
    const wait = Math.max(0, 90 - (now - (state.liveAt || 0)));
    state.liveTimer = setTimeout(() => {
      state.liveTimer = 0;
      state.liveAt = performance.now();
      updateLiveDom();
      if (nearBottom()) scrollToBottom(true);
    }, wait);
  }

  function renderMessages() {
    if (!els.chatInner) return;
    const stick = nearBottom();
    const session = state.current;
    if (!session) {
      els.chatInner.innerHTML = '';
      return;
    }
    const msgs = session.messages || [];
    const live = state.live;
    const allMessages = live ? [...msgs, ...live.steps] : msgs;
    const toolResults = new Map();
    for (const m of allMessages) {
      if (m && m.role === 'tool') toolResults.set(m.tool_call_id, String(m.content ?? ''));
    }
    const active = getDisplayModel();
    const modelName = modelLabel(active);
    const hasLiveActivity = Boolean(live && (live.steps.length || live.text || live.reasoning || state.running));
    let html = '';
    if (!msgs.length && !hasLiveActivity) {
      html = welcomeHtml();
    } else {
      for (let i = 0; i < msgs.length; i++) {
        const m = msgs[i];
        if (!m) continue;
        if (m.role === 'user') {
          const shown = m.display != null ? m.display : m.content;
          const body = String(shown || '').trim();
          html += `<div class="msg-user">${attsHtml(m.files)}${body ? `<div class="bubble">${escapeHtml(body)}</div>` : ''}</div>`;
        } else if (m.role === 'assistant') {
          html += assistantHtml(m, toolResults, live, modelName, i);
        }
      }
      if (live) {
        for (const n of live.notices || []) html += `<div class="notice warn">ⓘ ${escapeHtml(n)}</div>`;
        for (const m of live.steps) {
          if (m && m.role === 'assistant') html += assistantHtml(m, toolResults, live, modelName);
        }
        for (const e of live.errors || []) html += `<div class="notice error">✕ ${escapeHtml(e)}</div>`;
        html += '<div id="live-stream" class="live-block"></div>';
      }
    }
    if (state.banner) html += `<div class="notice ${state.banner.kind || 'error'}">✕ ${escapeHtml(state.banner.text)}</div>`;
    els.chatInner.innerHTML = html;
    enhanceCode(els.chatInner);
    updateLiveDom();
    if (stick) scrollToBottom(true);
  }

  /* ================================ الشريط الجانبي والرأس ================================ */

  function renderHeader() {
    if (!els.btnModelPicker) return;
    const model = getDisplayModel();
    const autoOn = state.settings.autoModel !== false;
    if (model) {
      const p = getProvider(model.provider);
      const configured = p ? p.configured : false;
      const autoBadge = autoOn ? '<span class="badge auto">تلقائي</span>' : '';
      els.btnModelPicker.innerHTML = `<span class="mp-dot ${configured ? '' : 'offline'}"></span>
        <span class="mp-name">${escapeHtml(modelLabel(model))}</span>
        <span class="mp-provider">${escapeHtml(model.providerName || (p && p.name) || '')}</span>
        ${autoBadge}${model.free ? '<span class="badge free">مجاني</span>' : ''}${model.local ? '<span class="badge local">محلي</span>' : ''}
        ${!configured && p && p.needsKey && !autoOn ? '<span class="badge warn">يتطلب مفتاح</span>' : ''}
        <span class="mp-caret">▾</span>`;
      els.btnComposerModel.innerHTML = `<span>${escapeHtml(modelLabel(model))}</span>${
        autoOn ? '<span class="cb-auto">تلقائي</span>' : ''
      }${model.free ? '<span class="badge free">مجاني</span>' : ''}<span class="cb-sub">${escapeHtml(model.providerName || '')}</span>`;
      document.title = 'Hero Code';
    } else {
      els.btnModelPicker.innerHTML = `<span class="mp-dot offline"></span><span class="mp-name">اختر نموذجاً</span><span class="mp-caret">▾</span>`;
      els.btnComposerModel.textContent = 'اختر نموذجاً';
      document.title = 'Hero Code';
    }
    els.toggleAutoEdits.checked = Boolean(state.settings.autoApproveEdits);
    if (els.toggleAutoModel) els.toggleAutoModel.checked = autoOn;
    if (els.btnAccount) {
      const u = state.user;
      if (!u) {
        els.btnAccount.hidden = true;
        els.btnAccount.innerHTML = '';
      } else {
        els.btnAccount.hidden = false;
        els.btnAccount.innerHTML = `<span class="acct-av">${escapeHtml(userInitials(u))}</span>
          <span class="acct-name">${escapeHtml(u.name || u.email)}</span>
          ${u.role === 'admin' ? '<span class="badge admin">أدمن</span>' : ''}`;
        els.btnAccount.title = `${u.email}${u.role === 'admin' ? ' · حساب الأدمن' : ''}`;
      }
    }
    if (els.btnTier) {
      const tier = TIERS.includes(state.settings.routeTier) ? state.settings.routeTier : 'auto';
      els.btnTier.innerHTML = `<span class="tier-dot t-${tier}"></span><span>المستوى: ${TIER_LABELS[tier]}</span>`;
      els.btnTier.title = TIER_TIPS[tier];
      els.btnTier.dataset.tier = tier;
    }
    const stats = state.catalog && state.catalog.stats;
    els.modelsCount.textContent = state.catalogBusy ? '…' : stats ? `${stats.freeModels} مجاني` : '…';
    els.btnRefresh.classList.toggle('spinning', state.catalogBusy);
    els.tbTitle.textContent = state.current ? state.current.title || '' : '';
  }

  function renderWorkspace() {
    if (!els.workspaceCard) return;
    const ws = state.settings.workspace;
    if (ws) {
      const base = String(ws).split(/[\\/]/).filter(Boolean).pop() || ws;
      els.workspaceCard.innerHTML = `<span class="ws-ic">▣</span>
        <div class="ws-info">
          <div class="ws-label">مجلد المشروع</div>
          <div class="ws-name">${escapeHtml(base)}</div>
          <div class="ws-path" title="${escapeHtml(ws)}">${escapeHtml(ws)}</div>
        </div>
        <button class="btn-mini" type="button" data-action="pick-folder">تغيير</button>`;
    } else {
      els.workspaceCard.innerHTML = `<span class="ws-ic">▣</span>
        <div class="ws-info">
          <div class="ws-label">مجلد المشروع</div>
          <div class="ws-empty">لم يتم الاختيار</div>
        </div>
        <button class="btn-mini" type="button" data-action="pick-folder">اختيار</button>`;
    }
  }

  function renderSessions() {
    if (!els.sessionsList) return;
    const curId = state.current && state.current.id;
    if (!state.sessions.length) {
      els.sessionsList.innerHTML = '<div class="session-empty">لا توجد جلسات سابقة</div>';
      return;
    }
    els.sessionsList.innerHTML = state.sessions
      .map(
        (s) => `<div class="session-item ${s.id === curId ? 'active' : ''}" data-session="${escapeHtml(s.id)}">
          <div class="stitle">${escapeHtml(s.title || 'جلسة جديدة')}</div>
          <div class="smeta">${fmtTime(s.updatedAt)}${s.model ? ' · ' + escapeHtml(modelShortName(s.model)) : ''}</div>
          <button class="sdel" type="button" data-del-session="${escapeHtml(s.id)}" title="حذف الجلسة">×</button>
        </div>`
      )
      .join('');
  }

  function renderComposer() {
    if (!els.btnSend) return;
    const btn = els.btnSend;
    if (state.running) {
      btn.classList.add('stop');
      btn.title = 'إيقاف';
      btn.innerHTML = '<span class="stop-square"></span>';
      btn.disabled = false;
    } else {
      btn.classList.remove('stop');
      btn.title = 'إرسال';
      btn.innerHTML = SEND_ICON;
      btn.disabled = !els.input.value.trim() && !state.attachments.length;
    }
  }

  function renderMic() {
    const btn = els.btnMic;
    if (!btn) return;
    const v = state.voice;
    const recording = Boolean(v.rec);
    btn.classList.toggle('recording', recording);
    btn.disabled = Boolean(v.busy);
    btn.title = recording ? 'إيقاف التسجيل وإرسال النص' : 'تحدث بالصوت (Ctrl+M)';
    btn.innerHTML = recording ? '<span class="stop-square"></span>' : MIC_ICON;
    const bar = els.recBar;
    if (bar) {
      if (recording || v.busy) {
        bar.hidden = false;
        if (els.recText) {
          els.recText.textContent = v.busy ? 'جارٍ تحويل الصوت إلى نص…' : 'جارٍ الاستماع… تحدث الآن ثم اضغط للإيقاف';
        }
        if (els.recTime) els.recTime.textContent = recording ? fmtRecTime(Date.now() - v.startedAt) : '';
        if (els.recDot) els.recDot.classList.toggle('busy', Boolean(v.busy));
      } else {
        bar.hidden = true;
      }
    }
  }

  /* ================================ المرفقات ================================ */

  function attChipHtml(a) {
    const label = escapeHtml(a.name || a.path || 'ملف');
    const size = a.sizeLabel ? `<em>${escapeHtml(a.sizeLabel)}</em>` : '';
    if (a.kind === 'image' && a.dataUrl) {
      return `<span class="att-chip img" title="${escapeHtml(a.path || a.name)}">
        <img class="att-thumb" src="${a.dataUrl}" alt="" />
        <span class="att-name">${label}</span>${size}
        <button class="att-x" type="button" data-att-del="${escapeHtml(a.path)}" title="إزالة">&times;</button>
      </span>`;
    }
    const cls = a.kind === 'error' ? 'att-chip err' : 'att-chip';
    const tip = a.kind === 'error' ? a.note : a.path;
    return `<span class="${cls}" title="${escapeHtml(tip || '')}">${FILE_ICON_SM}
      <span class="att-name">${label}</span>${size}
      ${a.pdf ? '<i class="att-in">PDF</i>' : a.inWorkspace ? '<i class="att-in">داخل المشروع</i>' : ''}
      <button class="att-x" type="button" data-att-del="${escapeHtml(a.path)}" title="إزالة">&times;</button>
    </span>`;
  }

  function renderAttachments() {
    const bar = els.attachBar;
    if (!bar) return;
    const list = state.attachments || [];
    if (!list.length) {
      bar.hidden = true;
      bar.innerHTML = '';
    } else {
      bar.hidden = false;
      bar.innerHTML = list.map(attChipHtml).join('');
    }
    renderComposer();
  }

  function addAttachments(list) {
    const incoming = Array.isArray(list) ? list : [];
    if (!incoming.length) return;
    const have = new Set(state.attachments.map((a) => a.path));
    let skipped = 0;
    for (const a of incoming) {
      if (!a || !a.path) continue;
      if (have.has(a.path)) {
        skipped++;
        continue;
      }
      if (state.attachments.length >= 10) {
        skipped++;
        continue;
      }
      have.add(a.path);
      state.attachments.push(a);
    }
    if (skipped) toast(skipped > 1 ? `تم تجاهل ${skipped} مرفقات (مكررة أو تجاوزت الحد)` : 'تم تجاهل مرفق (مكرر أو تجاوز الحد 10 ملفات)', 'warn', 3200);
    renderAttachments();
    if (state.attachments.length) els.input.focus();
  }

  async function pickAttachments() {
    try {
      const list = await api.pickFiles();
      addAttachments(list);
    } catch (err) {
      toast('تعذّر اختيار الملفات: ' + cleanErr(err), 'error');
    }
  }

  async function pickAttachFolder() {
    try {
      const list = await api.pickAttachFolder();
      addAttachments(list);
    } catch (err) {
      toast('تعذّر اختيار المجلد: ' + cleanErr(err), 'error');
    }
  }

  async function importDroppedFiles(paths) {
    try {
      const list = await api.readFiles(paths);
      addAttachments(list);
      if (list && list.length) toast(`تم إرفاق ${list.filter((a) => a.kind !== 'error').length} ملف`, 'success', 2200);
    } catch (err) {
      toast('تعذّرت قراءة الملفات المسحوبة: ' + cleanErr(err), 'error');
    }
  }

  function removeAttachment(p) {
    state.attachments = state.attachments.filter((a) => a.path !== p);
    renderAttachments();
  }

  function clearAttachments() {
    if (!state.attachments.length) return;
    state.attachments = [];
    renderAttachments();
  }

  function buildUserMessage(text, atts) {
    const blocks = [];
    const images = [];
    const files = [];
    for (const a of atts) {
      files.push({ name: a.name, path: a.path, kind: a.kind, sizeLabel: a.sizeLabel });
      if (a.kind === 'image' && a.dataUrl) {
        images.push({ name: a.name, path: a.path, kind: 'image', mime: a.mime, sizeLabel: a.sizeLabel, dataUrl: a.dataUrl });
        blocks.push(`[صورة مرفقة: ${a.name}${a.path ? ` — المسار: ${a.path}` : ''}]`);
      } else if (a.kind === 'text') {
        const mark = a.pdf ? 'ملف PDF مرفق (نص مستخرج آلياً — كل سطر صف والخلايا مفصولة بـ |)' : 'ملف مرفق';
        blocks.push(`--- ${mark}: ${a.path}${a.truncated ? ' (مقتطع)' : ''} ---\n${a.text}\n--- نهاية الملف ---`);
      } else {
        blocks.push(`[تعذّر إرفاق ${a.name}: ${a.note || 'خطأ غير معروف'}]`);
      }
    }
    const content = [text, ...blocks].filter((s) => String(s || '').trim()).join('\n\n');
    return { content, images, files };
  }

  function attsHtml(atts) {
    if (!Array.isArray(atts) || !atts.length) return '';
    return `<div class="msg-atts">${atts
      .map(
        (a) =>
          a && a.kind === 'image' && a.dataUrl
            ? `<span class="att-chip img"><img class="att-thumb" src="${a.dataUrl}" alt="" /><span class="att-name">${escapeHtml(a.name || 'صورة')}</span></span>`
            : `<span class="att-chip" title="${escapeHtml((a && a.path) || '')}">${FILE_ICON_SM}<span class="att-name">${escapeHtml((a && a.name) || 'ملف')}</span></span>`
      )
      .join('')}</div>`;
  }

  /* ================================ الصوت ================================ */

  function fmtRecTime(ms) {
    const total = Math.max(0, Math.floor(ms / 1000));
    const m = Math.floor(total / 60);
    const s = total % 60;
    return `${m}:${String(s).padStart(2, '0')}`;
  }

  async function toggleVoice() {
    if (state.call.active) {
      toggleCallMute();
      return;
    }
    const v = state.voice;
    if (v.busy) return;
    if (v.rec) {
      stopRecording(false);
      return;
    }
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      toast('الميكروفون غير متاح على هذا الجهاز', 'warn');
      return;
    }
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch (err) {
      toast('تعذّر الوصول إلى الميكروفون: ' + cleanErr(err), 'error', 5000);
      return;
    }
    const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'];
    const mime = candidates.find((t) => window.MediaRecorder && MediaRecorder.isTypeSupported(t)) || '';
    let rec;
    try {
      rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    } catch (err) {
      stream.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          /* تجاهل */
        }
      });
      toast('تعذّر بدء التسجيل: ' + cleanErr(err), 'error');
      return;
    }
    v.rec = rec;
    v.stream = stream;
    v.chunks = [];
    v.cancel = false;
    v.startedAt = Date.now();
    v.mime = rec.mimeType || mime || 'audio/webm';
    rec.ondataavailable = (e) => {
      if (e.data && e.data.size) v.chunks.push(e.data);
    };
    rec.onstop = () => onRecordingStop();
    rec.start(250);
    v.timer = setInterval(() => {
      if (v.rec && els.recTime) els.recTime.textContent = fmtRecTime(Date.now() - v.startedAt);
    }, 250);
    renderMic();
  }

  function stopRecording(cancel) {
    const v = state.voice;
    if (!v.rec) return;
    v.cancel = Boolean(cancel);
    try {
      v.rec.stop();
    } catch {
      /* تجاهل */
    }
    clearInterval(v.timer);
    v.timer = 0;
    const st = v.stream;
    v.stream = null;
    if (st) {
      st.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          /* تجاهل */
        }
      });
    }
    renderMic();
  }

  async function onRecordingStop() {
    const v = state.voice;
    const chunks = v.chunks;
    const mime = v.mime;
    const cancel = v.cancel;
    v.rec = null;
    v.chunks = [];
    if (cancel || !chunks.length) {
      renderMic();
      return;
    }
    const blob = new Blob(chunks, { type: mime });
    if (blob.size < 1200) {
      toast('التسجيل قصير جداً — حاول مرة أخرى', 'warn');
      renderMic();
      return;
    }
    v.busy = true;
    renderMic();
    try {
      const buf = new Uint8Array(await blob.arrayBuffer());
      const res = await api.transcribe({ audio: buf, mime: blob.type || mime });
      const text = res && res.text ? String(res.text).trim() : '';
      if (!text) {
        toast('لم يُفهم أي كلام من التسجيل', 'warn');
        return;
      }
      const cur = els.input.value;
      els.input.value = cur ? cur.replace(/\s+$/, '') + ' ' + text : text;
      autoGrow();
      renderComposer();
      els.input.focus();
      toast(`تم التفريغ عبر ${res.via || 'الصوت'} — راجع النص ثم أرسل`, 'success', 2600);
    } catch (err) {
      toast(cleanErr(err), 'error', 8000);
    } finally {
      v.busy = false;
      renderMic();
    }
  }

  function pickVoice() {
    const synth = window.speechSynthesis;
    if (!synth) return null;
    const voices = synth.getVoices() || [];
    if (!voices.length) return null;
    const norm = (l) => String(l || '').replace('_', '-').toLowerCase();
    const want = norm(state.settings.voiceLang || 'ar-SA');
    const base = want.split('-')[0];
    const scored = voices
      .map((v) => {
        const l = norm(v.lang);
        const n = String(v.name || '');
        let score = 0;
        if (l === want) score += 60;
        else if (l.startsWith(base + '-')) score += 40;
        else if (l === base) score += 30;
        else if (!base || !l.startsWith(base)) score -= 100;
        if (base === 'ar' && /^ar-(sy|lb|jo|ps|eg|sa)$/i.test(l)) score += 14;
        if (/natural|neural|online|premium|enhanced/i.test(n)) score += 18;
        if (v.localService) score += 2;
        return { v, score };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score);
    return scored.length ? scored[0].v : null;
  }

  function stopSpeaking() {
    try {
      if (window.speechSynthesis) window.speechSynthesis.cancel();
    } catch {
      /* تجاهل */
    }
  }

  function speakableText(md, maxLen = 1200) {
    return String(md || '')
      .replace(/```[\s\S]*?```/g, ' (مقطع برمجي) ')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/[#>*_~|`]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, maxLen);
  }

  function speakText(text, onEnd) {
    const synth = window.speechSynthesis;
    if (!synth || typeof SpeechSynthesisUtterance === 'undefined') {
      toast('قراءة النصوص بصوت عالٍ غير مدعومة على هذا النظام', 'warn');
      return false;
    }
    const clean = speakableText(text);
    if (!clean) return false;
    try {
      synth.cancel();
      const u = new SpeechSynthesisUtterance(clean);
      const voice = pickVoice();
      if (voice) u.voice = voice;
      u.lang = state.settings.voiceLang || (voice && voice.lang) || 'ar-SA';
      u.rate = 1.02;
      if (onEnd) {
        u.onend = onEnd;
        u.onerror = onEnd;
      }
      synth.speak(u);
      return true;
    } catch {
      return false;
    }
  }

  function speakReply(text) {
    if (state.settings.speakReplies !== true) return;
    speakText(text);
  }

  /* ================================ المكالمة الصوتية ================================ */

  const CALL_PHASE_LABELS = {
    idle: '',
    connecting: 'جارٍ تجهيز الميكروفون…',
    listening: 'أنا أسمعك… تكلّم',
    transcribing: 'جارٍ فهم كلامك…',
    thinking: 'هيرو يفكّر…',
    speaking: 'هيرو يتحدّث…',
    paused: 'الميكروفون مكتوم',
    error: 'حدث خطأ',
  };
  const CALL_PHASE_HINTS = {
    connecting: 'اسمح للميكروفون ثم ابدأ الكلام',
    listening: 'تحدّث بحرية ثم توقف لحظة — أو اضغط الدائرة لإرسال كلامك',
    transcribing: 'لحظة واحدة…',
    thinking: 'لحظة واحدة…',
    speaking: 'اضغط الدائرة لمقاطعة هيرو والبدء بالكلام',
    paused: 'اضغط زر الميكروفون للاستئناف',
    error: 'سيُعاد الاستماع تلقائياً…',
  };

  function fmtCallClock(ms) {
    const total = Math.max(0, Math.floor(ms / 1000));
    const m = Math.floor(total / 60);
    const s = total % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  function renderCall() {
    const c = state.call;
    if (!els.callScreen) return;
    els.callScreen.hidden = !c.active;
    if (!c.active) {
      document.body.classList.remove('in-call');
      return;
    }
    document.body.classList.add('in-call');
    els.callScreen.dataset.phase = c.phase;
    els.callScreen.style.setProperty('--call-level', c.level.toFixed(3));
    if (els.callPhase) {
      const base = CALL_PHASE_LABELS[c.phase] || '';
      if (c.phase === 'listening' && c.heardSpeech) {
        els.callPhase.textContent = 'أسمعك… أكمل أو توقّف لحظة';
      } else if (c.phase === 'error' && c.error) {
        els.callPhase.textContent = c.error;
      } else {
        els.callPhase.textContent = base;
      }
    }
    if (els.callHint) {
      if (c.phase === 'listening' && c.heardSpeech) {
        els.callHint.textContent = 'أكمل كلامك ثم توقّف — أو اضغط الدائرة للإرسال الآن';
      } else {
        els.callHint.textContent = CALL_PHASE_HINTS[c.phase] || '';
      }
    }
    if (els.callHeard) {
      const hasHeard = Boolean(c.transcript);
      els.callHeard.hidden = !hasHeard;
      if (hasHeard && els.callHeardText) els.callHeardText.textContent = c.transcript;
    }
    if (els.callReply) {
      const hasReply = Boolean(c.reply);
      els.callReply.hidden = !hasReply;
      if (hasReply && els.callReplyText) els.callReplyText.textContent = c.reply;
    }
    if (els.callDuration) els.callDuration.textContent = fmtCallClock(Date.now() - c.startedAt);
    if (els.btnCallMute) {
      els.btnCallMute.classList.toggle('muted', c.muted);
      els.btnCallMute.title = c.muted ? 'تشغيل الميكروفون' : 'كتم الميكروفون';
      els.btnCallMute.innerHTML = c.muted ? MIC_OFF_ICON : MIC_ICON;
    }
    if (els.btnCallEnd) els.btnCallEnd.innerHTML = HANGUP_ICON;
    if (els.callOrbWrap) {
      els.callOrbWrap.classList.toggle('interactive', c.phase === 'listening' || c.phase === 'speaking');
    }
  }

  function setCallPhase(phase) {
    state.call.phase = phase;
    renderCall();
  }

  function callErrorMessage(err) {
    if (err && /Permission|NotAllowed|denied/i.test(String(err.name || err.message || ''))) {
      return 'تعذّر الوصول إلى الميكروفون — اسمح للميكروفون من إعدادات الجهاز';
    }
    return cleanErr(err);
  }

  function stopCallTimers() {
    const c = state.call;
    clearInterval(c.vadTimer);
    clearTimeout(c.recMaxTimer);
    clearTimeout(c.resumeTimer);
    clearTimeout(c.retryTimer);
    clearInterval(c.durTimer);
    c.vadTimer = 0;
    c.recMaxTimer = 0;
    c.resumeTimer = 0;
    c.retryTimer = 0;
    c.durTimer = 0;
  }

  async function startCall() {
    const c = state.call;
    if (c.active) return;
    if (state.running) {
      toast('انتظر انتهاء الرد الحالي أو أوقفه أولاً قبل بدء المكالمة', 'warn');
      return;
    }
    if (state.voice.busy) {
      toast('انتظر انتهاء تفريغ التسجيل الحالي', 'warn');
      return;
    }
    if (!getActiveModel()) {
      for (let i = 0; i < 40 && state.catalogBusy; i++) await new Promise((r) => setTimeout(r, 150));
      if (!state.catalog) await loadCatalog(false);
      if (!getActiveModel()) {
        toast('اختر نموذجاً أولاً لبدء المكالمة', 'warn');
        openModelsModal();
        return;
      }
    }
    if (state.modal) closeModal();
    if (state.voice.rec) stopRecording(true);
    stopSpeaking();
    stopCallAudio();

    stopCallTimers();
    const token = c.run + 1;
    Object.assign(c, {
      active: true,
      phase: 'connecting',
      muted: false,
      run: token,
      stream: null,
      audioCtx: null,
      analyser: null,
      audioBuf: null,
      sourceNode: null,
      mime: '',
      rec: null,
      chunks: [],
      recStopping: false,
      cancelled: false,
      recStartedAt: 0,
      heardSpeech: false,
      speechHold: 0,
      silenceSince: 0,
      noiseFloor: 0.008,
      level: 0,
      startedAt: Date.now(),
      transcript: '',
      reply: '',
      error: '',
      speechFinish: null,
      speakSkip: false,
      audioEl: null,
      vadReadyAt: 0,
    });
    renderCall();

    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      c.phase = 'error';
      c.error = 'الميكروفون غير متاح على هذا الجهاز';
      renderCall();
      c.retryTimer = setTimeout(() => {
        if (c.active && c.run === token) endCall();
      }, 2400);
      return;
    }

    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: { ideal: 1 },
          sampleRate: { ideal: 48000 },
        },
      });
    } catch (err) {
      if (!c.active || c.run !== token) return;
      c.phase = 'error';
      c.error = callErrorMessage(err);
      renderCall();
      c.retryTimer = setTimeout(() => {
        if (c.active && c.run === token) endCall();
      }, 2800);
      return;
    }
    if (!c.active || c.run !== token) {
      stream.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          /* تجاهل */
        }
      });
      return;
    }
    c.stream = stream;

    const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'];
    c.mime = candidates.find((t) => window.MediaRecorder && MediaRecorder.isTypeSupported(t)) || '';
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) {
        c.audioCtx = new AC();
        c.analyser = c.audioCtx.createAnalyser();
        c.analyser.fftSize = 1024;
        c.analyser.smoothingTimeConstant = 0.25;
        c.audioBuf = new Float32Array(c.analyser.fftSize);
        c.sourceNode = c.audioCtx.createMediaStreamSource(stream);
        c.sourceNode.connect(c.analyser);
        if (c.audioCtx.state === 'suspended') c.audioCtx.resume().catch(() => {});
      }
    } catch {
      c.audioCtx = null;
      c.analyser = null;
    }

    c.durTimer = setInterval(() => {
      if (c.active && els.callDuration) els.callDuration.textContent = fmtCallClock(Date.now() - c.startedAt);
    }, 500);
    startCallListening(token);
  }

  function endCall() {
    const c = state.call;
    if (!c.active) return;
    c.active = false;
    c.run += 1;
    c.speakSkip = true;
    stopCallTimers();
    if (c.speechFinish) {
      const finish = c.speechFinish;
      c.speechFinish = null;
      try {
        finish();
      } catch {
        /* تجاهل */
      }
    }
    stopSpeaking();
    stopCallAudio();
    if (state.running && state.current) {
      api.stopChat(state.current.id).catch(() => {});
    }
    const rec = c.rec;
    c.rec = null;
    c.recStopping = false;
    c.cancelled = true;
    if (rec) {
      try {
        rec.stop();
      } catch {
        /* تجاهل */
      }
    }
    c.chunks = [];
    const stream = c.stream;
    c.stream = null;
    if (stream) {
      stream.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          /* تجاهل */
        }
      });
    }
    if (c.sourceNode) {
      try {
        c.sourceNode.disconnect();
      } catch {
        /* تجاهل */
      }
      c.sourceNode = null;
    }
    c.analyser = null;
    c.audioBuf = null;
    const actx = c.audioCtx;
    c.audioCtx = null;
    if (actx) {
      try {
        actx.close();
      } catch {
        /* تجاهل */
      }
    }
    c.phase = 'idle';
    c.muted = false;
    c.level = 0;
    c.heardSpeech = false;
    c.transcript = '';
    c.reply = '';
    c.error = '';
    if (els.callScreen) {
      els.callScreen.hidden = true;
      els.callScreen.style.removeProperty('--call-level');
    }
    document.body.classList.remove('in-call');
  }

  function toggleCallMute() {
    const c = state.call;
    if (!c.active) return;
    c.muted = !c.muted;
    if (c.muted) {
      clearTimeout(c.resumeTimer);
      clearTimeout(c.retryTimer);
      if (c.rec) stopCallRecording(true);
      if (c.phase === 'listening' || c.phase === 'error') c.phase = 'paused';
      renderCall();
      return;
    }
    if (c.phase === 'paused') {
      c.error = '';
      c.phase = 'listening';
      renderCall();
      startCallListening(c.run);
    } else {
      renderCall();
    }
  }

  function startCallListening(token) {
    const c = state.call;
    if (!c.active || c.run !== token) return;
    if (c.muted) {
      c.phase = 'paused';
      renderCall();
      return;
    }
    if (!c.stream || c.rec || c.recStopping) return;
    if (!window.MediaRecorder) {
      c.phase = 'error';
      c.error = 'تسجيل الصوت غير مدعوم على هذا الجهاز';
      renderCall();
      return;
    }
    let rec;
    try {
      const recOpts = { audioBitsPerSecond: 128000 };
      if (c.mime) recOpts.mimeType = c.mime;
      rec = new MediaRecorder(c.stream, recOpts);
    } catch (err) {
      c.phase = 'error';
      c.error = 'تعذّر بدء التسجيل: ' + cleanErr(err);
      renderCall();
      return;
    }
    c.rec = rec;
    c.recStopping = false;
    c.cancelled = false;
    c.chunks = [];
    c.heardSpeech = false;
    c.speechHold = 0;
    c.silenceSince = 0;
    c.recStartedAt = Date.now();
    c.vadReadyAt = Date.now() + 120;
    rec.ondataavailable = (e) => {
      if (c.rec === rec && e.data && e.data.size) c.chunks.push(e.data);
    };
    rec.onstop = () => onCallRecStop(token, rec);
    try {
      rec.start(200);
    } catch (err) {
      c.rec = null;
      c.phase = 'error';
      c.error = 'تعذّر بدء التسجيل: ' + cleanErr(err);
      renderCall();
      return;
    }
    c.phase = 'listening';
    c.error = '';
    renderCall();
    c.vadTimer = setInterval(() => callVadTick(token, rec), 70);
    c.recMaxTimer = setTimeout(() => {
      if (!c.active || c.run !== token || c.rec !== rec) return;
      stopCallRecording(!c.heardSpeech);
    }, 45000);
  }

  function stopCallRecording(cancel) {
    const c = state.call;
    if (!c.rec || c.recStopping) return;
    c.cancelled = Boolean(cancel);
    c.recStopping = true;
    clearInterval(c.vadTimer);
    clearTimeout(c.recMaxTimer);
    c.vadTimer = 0;
    c.recMaxTimer = 0;
    try {
      c.rec.stop();
    } catch {
      c.rec = null;
      c.recStopping = false;
    }
  }

  function callVadTick(token, rec) {
    const c = state.call;
    if (!c.active || c.run !== token || c.rec !== rec || !c.analyser) return;
    const now = Date.now();
    let rms = 0;
    try {
      if (!c.audioBuf || c.audioBuf.length !== c.analyser.fftSize) c.audioBuf = new Float32Array(c.analyser.fftSize);
      c.analyser.getFloatTimeDomainData(c.audioBuf);
      let sum = 0;
      for (let i = 0; i < c.audioBuf.length; i++) {
        const v = c.audioBuf[i];
        sum += v * v;
      }
      rms = Math.sqrt(sum / c.audioBuf.length);
    } catch {
      return;
    }
    const target = Math.min(1, rms * 8.5);
    c.level = c.level * 0.55 + target * 0.45;
    if (els.callScreen) els.callScreen.style.setProperty('--call-level', c.level.toFixed(3));
    const threshold = Math.max(0.014, c.noiseFloor * 2.6 + 0.002);
    if (now < (c.vadReadyAt || 0)) {
      if (rms < 0.035) {
        c.noiseFloor = Math.min(0.06, c.noiseFloor * 0.65 + rms * 0.35);
      }
      c.silenceSince = 0;
      return;
    }
    if (!c.heardSpeech) {
      if (rms >= threshold) {
        if (!c.speechHold) c.speechHold = now;
        if (now - c.speechHold >= 120) {
          c.heardSpeech = true;
          c.silenceSince = 0;
          c.transcript = '';
          c.reply = '';
          renderCall();
        }
      } else {
        c.speechHold = 0;
        c.noiseFloor = Math.min(0.06, c.noiseFloor * 0.94 + rms * 0.06);
      }
    } else {
      if (rms >= threshold * 0.55) c.silenceSince = 0;
      else if (!c.silenceSince) c.silenceSince = now;
      if (c.silenceSince && now - c.silenceSince >= 1500) {
        stopCallRecording(false);
      }
    }
  }

  function onCallRecStop(token, rec) {
    const c = state.call;
    if (c.rec !== rec) return;
    c.rec = null;
    c.recStopping = false;
    clearInterval(c.vadTimer);
    clearTimeout(c.recMaxTimer);
    c.vadTimer = 0;
    c.recMaxTimer = 0;
    const chunks = c.chunks;
    c.chunks = [];
    const cancelled = c.cancelled;
    const mime = rec.mimeType || c.mime || 'audio/webm';
    if (!c.active || c.run !== token) return;
    if (cancelled || !chunks.length) {
      if (c.muted) {
        c.phase = 'paused';
        renderCall();
        return;
      }
      c.resumeTimer = setTimeout(() => {
        if (c.active && c.run === token && !c.rec && !c.recStopping && !c.muted) startCallListening(token);
      }, 100);
      return;
    }
    const blob = new Blob(chunks, { type: mime });
    if (blob.size < 1200) {
      if (c.phase !== 'listening') setCallPhase('listening');
      c.resumeTimer = setTimeout(() => {
        if (c.active && c.run === token && !c.rec && !c.recStopping && !c.muted) startCallListening(token);
      }, 140);
      return;
    }
    handleCallAudio(blob, mime, token);
  }

  async function handleCallAudio(blob, mime, token) {
    const c = state.call;
    c.phase = 'transcribing';
    c.error = '';
    c.heardSpeech = false;
    renderCall();
    try {
      const buf = new Uint8Array(await blob.arrayBuffer());
      const res = await api.transcribe({ audio: buf, mime });
      if (!c.active || c.run !== token) return;
      const text = res && res.text ? String(res.text).trim() : '';
      if (!text) {
        c.phase = 'error';
        c.error = 'لم أفهم الكلام — جرّب مرة أخرى';
        renderCall();
        c.retryTimer = setTimeout(() => {
          if (!c.active || c.run !== token) return;
          if (c.muted) {
            c.phase = 'paused';
            renderCall();
            return;
          }
          c.error = '';
          startCallListening(token);
        }, 1500);
        return;
      }
      c.transcript = text;
      await callRunTurn(text, token);
    } catch (err) {
      if (!c.active || c.run !== token) return;
      c.phase = 'error';
      c.error = cleanErr(err);
      renderCall();
      c.retryTimer = setTimeout(() => {
        if (!c.active || c.run !== token) return;
        if (c.muted) {
          c.phase = 'paused';
          renderCall();
          return;
        }
        c.error = '';
        startCallListening(token);
      }, 2400);
    }
  }

  async function callRunTurn(text, token) {
    const c = state.call;
    if (!c.active || c.run !== token) return;
    c.phase = 'thinking';
    c.error = '';
    c.reply = '';
    renderCall();
    const beforeLen = state.current && Array.isArray(state.current.messages) ? state.current.messages.length : 0;
    await sendMessage(text);
    if (!c.active || c.run !== token) return;
    const messages = state.current && Array.isArray(state.current.messages) ? state.current.messages : [];
    const added = messages.slice(beforeLen);
    const replyMsg = [...added].reverse().find((m) => m && m.role === 'assistant' && String(m.content || '').trim());
    const failed = state.banner && state.banner.kind === 'error';
    if (!replyMsg || failed) {
      c.phase = 'error';
      c.error = (state.banner && state.banner.text) || 'تعذّر الحصول على رد — حاول مرة أخرى';
      renderCall();
      c.retryTimer = setTimeout(() => {
        if (!c.active || c.run !== token) return;
        if (c.muted) {
          c.phase = 'paused';
          renderCall();
          return;
        }
        c.error = '';
        startCallListening(token);
      }, 2400);
      return;
    }
    c.transcript = text;
    c.reply = String(replyMsg.content || '');
    c.phase = 'speaking';
    c.speakSkip = false;
    renderCall();
    await speakCallReply(c.reply, token);
    if (!c.active || c.run !== token) return;
    if (c.muted) {
      c.phase = 'paused';
      renderCall();
      return;
    }
    c.phase = 'listening';
    renderCall();
    clearTimeout(c.resumeTimer);
    c.resumeTimer = setTimeout(() => {
      if (c.active && c.run === token && !c.rec && !c.recStopping && !c.muted) startCallListening(token);
    }, 320);
  }

  function splitSpeech(text, maxLen) {
    const normalized = String(text || '').replace(/([.!?؟…؛:،])\s+/g, '$1\n');
    const sentences = normalized.split(/\n+/).map((s) => s.trim()).filter(Boolean);
    const out = [];
    let cur = '';
    for (const sentence of sentences) {
      let rest = sentence;
      while (rest.length > maxLen) {
        let cut = rest.lastIndexOf(' ', maxLen);
        if (cut < maxLen * 0.45) cut = maxLen;
        const piece = rest.slice(0, cut).trim();
        if (piece) out.push(piece);
        rest = rest.slice(cut).trim();
      }
      if (!rest) continue;
      if (cur && (cur + ' ' + rest).length > maxLen) {
        out.push(cur);
        cur = rest;
      } else {
        cur = cur ? cur + ' ' + rest : rest;
      }
    }
    if (cur) out.push(cur);
    return out;
  }

  function stopCallAudio() {
    const c = state.call;
    const audio = c.audioEl;
    c.audioEl = null;
    if (!audio) return;
    try {
      audio.onended = null;
      audio.onerror = null;
      audio.pause();
      audio.removeAttribute('src');
      if (typeof audio.load === 'function') audio.load();
    } catch {
      /* تجاهل */
    }
  }

  function playCallAudio(base64, mime, token) {
    const c = state.call;
    if (!c.active || c.run !== token || c.speakSkip || !base64) return Promise.resolve();
    return new Promise((resolve) => {
      let done = false;
      let guard = 0;
      let audio = null;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(guard);
        if (audio) {
          audio.onended = null;
          audio.onerror = null;
        }
        if (c.audioEl === audio) c.audioEl = null;
        if (c.speechFinish === finish) c.speechFinish = null;
        resolve();
      };
      try {
        audio = new Audio(`data:${mime || 'audio/mpeg'};base64,${base64}`);
        c.audioEl = audio;
        c.speechFinish = finish;
        audio.onended = finish;
        audio.onerror = finish;
        guard = setTimeout(finish, Math.max(12000, Math.round(String(base64).length * 0.35)));
        const started = audio.play();
        if (started && typeof started.catch === 'function') started.catch(() => finish());
      } catch {
        finish();
      }
    });
  }

  async function speakCallLocalParts(parts, startIndex, token) {
    const c = state.call;
    const synth = window.speechSynthesis;
    if (!synth || typeof SpeechSynthesisUtterance === 'undefined') {
      if (startIndex === 0) toast('قراءة النصوص بصوت عالٍ غير مدعومة على هذا النظام', 'warn');
      return;
    }
    const voice = pickVoice();
    const lang = state.settings.voiceLang || (voice && voice.lang) || 'ar-SA';
    try {
      synth.cancel();
    } catch {
      /* تجاهل */
    }
    for (let i = startIndex; i < parts.length; i++) {
      if (!c.active || c.run !== token || c.speakSkip) break;
      await new Promise((resolve) => {
        let guard = 0;
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          clearTimeout(guard);
          if (c.speechFinish === finish) c.speechFinish = null;
          resolve();
        };
        try {
          const u = new SpeechSynthesisUtterance(parts[i]);
          if (voice) u.voice = voice;
          u.lang = lang;
          u.rate = 1.0;
          u.pitch = 1.0;
          u.onend = finish;
          u.onerror = finish;
          c.speechFinish = finish;
          guard = setTimeout(finish, Math.max(6000, parts[i].length * 280 + 3500));
          synth.speak(u);
        } catch {
          finish();
        }
      });
    }
  }

  async function speakCallReply(text, token) {
    const c = state.call;
    if (!c.active || c.run !== token) return;
    const clean = speakableText(text, 3200);
    if (!clean) return;
    const parts = splitSpeech(clean, 180);
    const lang = state.settings.voiceLang || 'ar-SA';
    if (!(api && typeof api.synthesizeSpeech === 'function') || !parts.length) {
      await speakCallLocalParts(parts, 0, token);
      return;
    }
    const fetchPart = (idx) =>
      Promise.resolve()
        .then(() => api.synthesizeSpeech({ text: parts[idx], lang }))
        .catch(() => null);
    let pending = fetchPart(0);
    for (let i = 0; i < parts.length; i++) {
      if (!c.active || c.run !== token || c.speakSkip) return;
      const res = await pending;
      if (!c.active || c.run !== token || c.speakSkip) return;
      if (!res || !res.ok || !res.audio) {
        await speakCallLocalParts(parts, i, token);
        return;
      }
      const next = i + 1 < parts.length ? fetchPart(i + 1) : null;
      await playCallAudio(res.audio, res.mime, token);
      pending = next;
    }
  }

  function interruptCallSpeech() {
    const c = state.call;
    if (!c.active) return;
    c.speakSkip = true;
    const finish = c.speechFinish;
    c.speechFinish = null;
    if (finish) {
      try {
        finish();
      } catch {
        /* تجاهل */
      }
    }
    stopCallAudio();
    stopSpeaking();
  }

  function handleCallOrbClick() {
    const c = state.call;
    if (!c.active) return;
    if (c.phase === 'speaking') {
      interruptCallSpeech();
      return;
    }
    if (c.phase === 'listening' && c.rec) {
      stopCallRecording(false);
    }
  }

  function renderAll() {
    renderHeader();
    renderWorkspace();
    renderSessions();
    renderMessages();
    renderComposer();
    renderMic();
    renderAttachments();
    renderUpdate();
  }

  /* ================================ الثيم ================================ */

  function applyTheme() {
    const theme = state.settings.theme === 'light' ? 'light' : 'dark';
    document.documentElement.dataset.theme = theme;
    api.setWindowTheme(theme === 'dark').catch(() => {});
  }

  /* ================================ الجلسات ================================ */

  async function refreshSessions() {
    try {
      state.sessions = await api.listSessions();
    } catch {
      /* تجاهل */
    }
    renderSessions();
  }

  let saveTimer = 0;
  function saveCurrentSoon() {
    if (!state.current) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      if (!state.current) return;
      api
        .saveSession(state.current)
        .then(refreshSessions)
        .catch(() => {});
    }, 250);
  }

  /* لقطة كاملة للجلسة تشمل الرد الجاري حتى لا يضيع عند إغلاق التطبيق أثناء التوليد */
  function liveSnapshotMessages() {
    const base = state.current && Array.isArray(state.current.messages) ? state.current.messages.slice() : [];
    const live = state.live;
    if (!live) return base;
    const steps = Array.isArray(live.steps) ? live.steps : [];
    const kept = [];
    for (let i = 0; i < steps.length; i++) {
      const m = steps[i];
      if (!m) continue;
      if (m.role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls.length) {
        const ids = m.tool_calls.map((tc) => tc && tc.id).filter(Boolean);
        const answered = ids.every((id) => steps.slice(i + 1).some((x) => x && x.role === 'tool' && x.tool_call_id === id));
        if (!answered) continue;
      }
      if (m.role === 'tool') {
        const hasCall = kept.some(
          (x) => x && x.role === 'assistant' && Array.isArray(x.tool_calls) && x.tool_calls.some((tc) => tc && tc.id === m.tool_call_id)
        );
        if (!hasCall) continue;
      }
      kept.push(m);
    }
    const text = String(live.text || '');
    const reasoning = String(live.reasoning || '');
    if (text.trim() || reasoning.trim()) {
      const partial = { role: 'assistant', content: text };
      if (reasoning.trim()) partial.reasoning = reasoning;
      if (live.activeModel && live.activeModel.name) partial.model = live.activeModel.name;
      if (live.activeModel && live.activeModel.key) partial.modelKey = live.activeModel.key;
      kept.push(partial);
    }
    return base.concat(kept);
  }

  let liveSaveTimer = 0;
  function persistLiveSoon() {
    if (!state.current) return;
    clearTimeout(liveSaveTimer);
    liveSaveTimer = setTimeout(() => {
      if (!state.current) return;
      const snap = { ...state.current, messages: liveSnapshotMessages(), updatedAt: Date.now() };
      api.saveSession(snap).catch(() => {});
    }, 600);
  }

  function flushCurrentSession() {
    if (!state.current) return;
    clearTimeout(saveTimer);
    clearTimeout(liveSaveTimer);
    const snap = { ...state.current, messages: liveSnapshotMessages(), updatedAt: Date.now() };
    if (!snap.messages.length) return;
    try {
      if (typeof api.saveSessionSync === 'function') api.saveSessionSync(snap);
      else api.saveSession(snap).catch(() => {});
    } catch {
      /* تجاهل */
    }
  }

  function makeBlankSession() {
    return {
      id: uid(),
      title: 'جلسة جديدة',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      model: state.settings.model,
      workspace: state.settings.workspace || null,
      messages: [],
    };
  }

  async function newSession() {
    if (state.running) {
      toast('أوقف الطلب الجاري أولاً قبل إنشاء محادثة جديدة', 'warn');
      return;
    }
    if (state.current && Array.isArray(state.current.messages) && state.current.messages.length === 0) {
      if (state.attachments && state.attachments.length) {
        state.attachments = [];
        renderAttachments();
      }
      if (els.input) els.input.focus();
      return;
    }
    const s = makeBlankSession();
    state.current = s;
    state.live = null;
    state.banner = null;
    state.openTools.clear();
    state.attachments = [];
    state.settings.lastSessionId = null;
    api.setSettings({ lastSessionId: null }).catch(() => {});
    renderAll();
    if (els.input) els.input.focus();
  }

  async function openSession(id) {
    if (state.running) {
      toast('أوقف الطلب الجاري أولاً للتبديل بين الجلسات', 'warn');
      return;
    }
    if (state.current && state.current.id === id) return;
    const s = await api.getSession(id);
    if (!s) {
      toast('تعذّر فتح الجلسة', 'error');
      return;
    }
    state.current = s;
    state.live = null;
    state.banner = null;
    state.openTools.clear();
    state.attachments = [];
    state.settings.lastSessionId = id;
    api.setSettings({ lastSessionId: id }).catch(() => {});
    renderAll();
    scrollToBottom(true);
  }

  async function deleteSession(id) {
    if (state.running) {
      toast('أوقف الطلب الجاري أولاً', 'warn');
      return;
    }
    await api.deleteSession(id).catch(() => {});
    const wasCurrent = state.current && state.current.id === id;
    await refreshSessions();
    if (wasCurrent) {
      state.current = null;
      if (state.sessions.length) {
        await openSession(state.sessions[0].id);
        return;
      }
      const s = makeBlankSession();
      state.current = s;
      state.live = null;
      state.banner = null;
      state.openTools.clear();
      state.attachments = [];
      state.settings.lastSessionId = null;
      api.setSettings({ lastSessionId: null }).catch(() => {});
    }
    renderAll();
  }

  /* ================================ الكتالوج ================================ */

  function ensureDefaultModel() {
    const cat = state.catalog;
    if (!cat) return;
    const models = cat.models || [];
    if (state.settings.model && models.some((m) => m.key === state.settings.model)) return;
    const isCfg = (m) => {
      const p = cat.providers.find((x) => x.id === m.provider);
      return Boolean(p && p.configured);
    };
    const pick =
      models.find((m) => m.key === 'freellmapi::auto' && isCfg(m)) ||
      models.find((m) => m.free && m.tools && !m.local && isCfg(m)) ||
      models.find((m) => m.free && m.tools && !m.local) ||
      models.find((m) => m.free) ||
      models[0];
    if (pick) {
      state.settings.model = pick.key;
      api.setSettings({ model: pick.key }).catch(() => {});
      if (state.current && !state.current.messages.length) state.current.model = pick.key;
    }
  }

  async function loadCatalog(refresh) {
    state.catalogBusy = true;
    renderHeader();
    try {
      state.catalog = await api.getCatalog({ refresh: Boolean(refresh) });
      ensureDefaultModel();
    } catch (err) {
      toast('تعذّر تحميل كتالوج النماذج: ' + cleanErr(err), 'error');
    }
    state.catalogBusy = false;
    renderAll();
    if (state.modal === 'models') renderModal();
  }

  async function refreshCatalogManual() {
    if (state.catalogBusy) return;
    toast('جارٍ تحديث قائمة النماذج المجانية…', 'info', 1800);
    await loadCatalog(true);
    const s = state.catalog && state.catalog.stats;
    if (s) toast(`تم التحديث: ${s.freeModels} نموذج مجاني من ${s.providers} مزوّد`, 'success');
  }

  async function pickWorkspace() {
    try {
      const dir = await api.pickFolder();
      if (!dir) return;
      state.settings.workspace = dir;
      if (state.current) {
        state.current.workspace = dir;
        saveCurrentSoon();
      }
      renderAll();
      toast('تم اختيار مجلد المشروع', 'success', 2400);
    } catch (err) {
      toast('تعذّر اختيار المجلد: ' + cleanErr(err), 'error');
    }
  }

  /* ================================ الإرسال والوكيل ================================ */

  function autoGrow() {
    const ta = els.input;
    if (!ta) return;
    ta.style.height = 'auto';
    ta.style.height = Math.min(210, ta.scrollHeight) + 'px';
  }

  async function sendMessage(overrideText) {
    if (state.running) return;
    const fromCall = typeof overrideText === 'string';
    const text = (fromCall ? overrideText : els.input.value).trim();
    const atts = fromCall ? [] : state.attachments.slice();
    if (!text && !atts.length) return;
    if (!state.current) {
      state.current = makeBlankSession();
    }
    let model = getActiveModel();
    if (!model) {
      await loadCatalog(false);
      model = getActiveModel();
    }
    if (!model) {
      toast('اختر نموذجاً أولاً من قائمة النماذج', 'warn');
      openModelsModal();
      return;
    }
    const provider = getProvider(model.provider);
    const autoOn = state.settings.autoModel !== false;
    if (provider && provider.needsKey && !state.settings.apiKeys[provider.id] && !autoOn) {
      toast(`المزوّد «${provider.name}» يتطلب مفتاح API مجاني — أضفه من الإعدادات أو فعّل الاختيار التلقائي`, 'warn', 5000);
      openSettingsModal(provider.id);
      return;
    }
    if (provider && provider.needsKey && !state.settings.apiKeys[provider.id] && autoOn) {
      const ready = state.catalog && state.catalog.providers.some((p) => !p.local && p.configured && p.modelCount > 0);
      if (!ready) {
        toast(`المزوّد «${provider.name}» يتطلب مفتاح API مجاني — أضفه من الإعدادات أو شغّل FreeLLMAPI`, 'warn', 5000);
        openSettingsModal(provider.id);
        return;
      }
    }

    stopSpeaking();
    if (!fromCall) {
      els.input.value = '';
      autoGrow();
    }
    state.banner = null;
    state.openTools.clear();

    const { content, images, files } = buildUserMessage(text, atts);
    if (!fromCall) clearAttachments();

    const session = state.current;
    const titleSeed = text || (files[0] && files[0].name) || 'مرفقات';
    if (!session.title || session.title === 'جلسة جديدة') session.title = titleSeed.slice(0, 46).replace(/\s+/g, ' ');
    session.model = model.key;
    if (!session.workspace) session.workspace = state.settings.workspace || null;
    session.updatedAt = Date.now();
    session.messages.push({
      role: 'user',
      content,
      display: text,
      files,
      attachments: images.length ? images : undefined,
    });

    state.running = true;
    state.live = {
      text: '',
      reasoning: '',
      tools: new Map(),
      approvals: new Map(),
      resolved: new Map(),
      steps: [],
      notices: [],
      errors: [],
      activeModel: null,
      taskKind: null,
      noticedModel: false,
    };
    renderAll();
    scrollToBottom(true);
    if (state.settings.lastSessionId !== session.id) {
      state.settings.lastSessionId = session.id;
      api.setSettings({ lastSessionId: session.id }).catch(() => {});
    }
    api.saveSession(session).then(refreshSessions).catch(() => {});

    const baseHistory = session.messages.slice();
    try {
      const result = await api.startChat({
        sessionId: session.id,
        history: baseHistory,
        modelKey: model.key,
        workspace: session.workspace || state.settings.workspace || null,
      });
      if (state.current && state.current.id === session.id) {
        clearTimeout(saveTimer);
        clearTimeout(liveSaveTimer);
        const liveState = state.live;
        const liveErrors = (liveState && liveState.errors) || [];
        session.messages = result && Array.isArray(result.messages) ? result.messages : baseHistory;
        if (result && result.model && result.model.key) session.model = result.model.key;
        session.updatedAt = Date.now();
        state.running = false;
        state.live = null;
        await api.saveSession(session).catch(() => {});
        await refreshSessions();
        if (result && result.stopReason === 'error') {
          state.banner = {
            kind: 'error',
            text: liveErrors[liveErrors.length - 1] || 'حدث خطأ أثناء تنفيذ الطلب. تحقق من مفتاح المزوّد أو جرّب نموذجاً آخر.',
          };
        }
        renderAll();
        scrollToBottom(false);
        if (result && result.stopReason !== 'error' && !state.call.active) {
          const lastReply = [...session.messages].reverse().find((m) => m && m.role === 'assistant' && String(m.content || '').trim());
          if (lastReply) speakReply(lastReply.content);
        }
      }
    } catch (err) {
      if (state.current && state.current.id === session.id) {
        clearTimeout(saveTimer);
        clearTimeout(liveSaveTimer);
        state.running = false;
        state.live = null;
        session.updatedAt = Date.now();
        state.banner = { kind: 'error', text: cleanErr(err) };
        api.saveSession(session).then(refreshSessions).catch(() => {});
        renderAll();
      }
    }
  }

  async function stopRun() {
    if (!state.running || !state.current) return;
    stopSpeaking();
    try {
      await api.stopChat(state.current.id);
    } catch {
      /* تجاهل */
    }
    toast('جارٍ إيقاف الطلب…', 'info', 1600);
  }

  async function respondApproval(approvalId, tcId, decision) {
    const live = state.live;
    if (!live) return;
    const ap = live.approvals.get(tcId);
    if (!ap || ap.id !== approvalId) return;
    const approved = decision === 'once' || decision === 'always' || decision === 'session';
    live.approvals.delete(tcId);
    live.resolved.set(tcId, approved);
    renderMessages();
    try {
      await api.respondApproval(approvalId, decision);
      if (decision === 'always') toast('تم السماح دائماً — حُفظت القاعدة في الإعدادات', 'success', 2600);
      else if (decision === 'deny') toast('تم الرفض دائماً — حُفظت القاعدة في الإعدادات', 'info', 2600);
      else if (decision === 'session') toast('تم السماح لهذه الجلسة فقط', 'success', 2200);
    } catch (err) {
      toast(cleanErr(err), 'error');
    }
  }

  function onChatEvent(ev) {
    if (!state.current || !state.live || ev.sessionId !== state.current.id) return;
    const live = state.live;
    switch (ev.type) {
      case 'text-delta':
        live.text += ev.delta;
        scheduleLive();
        break;
      case 'reasoning-delta':
        live.reasoning += ev.delta;
        scheduleLive();
        break;
      case 'notice':
        live.notices.push(ev.notice);
        renderMessages();
        break;
      case 'assistant-complete': {
        const msg = { ...ev.message };
        if (live.activeModel && live.activeModel.name) msg.model = live.activeModel.name;
        live.steps.push(msg);
        live.text = '';
        live.reasoning = '';
        renderMessages();
        break;
      }
      case 'task-route':
        live.taskKind = ev.task;
        break;
      case 'model-use': {
        live.activeModel = ev.model;
        const preferred = state.settings.model;
        if (ev.auto && !live.noticedModel) {
          live.noticedModel = true;
          if (ev.key !== preferred) {
            live.notices.push(`تم اختيار «${ev.model.name}» تلقائياً — نوع المهمة: ${TASK_LABELS[ev.task] || 'عامة'}`);
          }
        }
        renderHeader();
        renderMessages();
        break;
      }
      case 'model-switch':
        live.text = '';
        live.reasoning = '';
        live.activeModel = {
          key: ev.to.key,
          name: ev.to.name || ev.to.key,
          provider: String(ev.to.key || '').split('::')[0],
          providerName: ev.to.providerName || '',
        };
        live.notices.push(
          `توقّف «${ev.from.name}» (${SWITCH_LABELS[ev.reason] || 'غير متاح'}) — جارٍ التبديل تلقائياً إلى «${ev.to.name || ev.to.key}»…`
        );
        toast(`تبديل تلقائي إلى ${ev.to.name || ev.to.key}`, 'info', 3200);
        renderHeader();
        renderMessages();
        break;
      case 'tool-start':
        live.tools.set(ev.call.id, { ...ev.call, status: 'running' });
        renderMessages();
        break;
      case 'tool-complete': {
        live.steps.push(ev.message);
        const t = live.tools.get(ev.message.tool_call_id);
        if (t) t.status = 'done';
        renderMessages();
        break;
      }
      case 'approval-request':
        live.approvals.set(ev.approval.toolCallId, ev.approval);
        renderMessages();
        break;
      case 'approval-resolved': {
        let keyFound = null;
        for (const [k, a] of live.approvals) if (a.id === ev.approvalId) keyFound = k;
        if (keyFound !== null) {
          live.approvals.delete(keyFound);
          live.resolved.set(keyFound, ev.approved);
        }
        renderMessages();
        break;
      }
      case 'error':
        live.errors.push(ev.error);
        renderMessages();
        break;
      default:
        break;
    }
    if (
      ev.type === 'text-delta' ||
      ev.type === 'reasoning-delta' ||
      ev.type === 'assistant-complete' ||
      ev.type === 'tool-complete' ||
      ev.type === 'model-switch' ||
      ev.type === 'notice' ||
      ev.type === 'error'
    ) {
      persistLiveSoon();
    }
  }

  /* ================================ التحديثات ================================ */

  function updatePct() {
    const p = state.updateProgress;
    if (!p || !p.total) return null;
    return Math.max(1, Math.min(99, Math.round((p.received / p.total) * 100)));
  }

  function renderUpdate() {
    const btn = els.btnUpdate;
    if (!btn) return;
    const u = state.update;
    btn.hidden = false;
    if (state.updateBusy) {
      const pct = updatePct();
      state.updatePctShown = pct;
      btn.disabled = true;
      btn.classList.add('busy');
      btn.classList.remove('has');
      btn.innerHTML = `${SPIN_ICON}<span>${pct == null ? 'جارٍ التحضير' : pct + '%'}</span>`;
      btn.title = 'جارٍ تنزيل التحديث وتثبيته';
      return;
    }
    btn.disabled = false;
    btn.classList.remove('busy');
    if (u && u.available) {
      btn.classList.add('has');
      btn.innerHTML = `${UPDATE_ICON}<span>تحديث v${escapeHtml(u.latest)}</span>`;
      btn.title = 'يتوفر إصدار جديد — اضغط لعرض التفاصيل';
    } else {
      btn.classList.remove('has');
      btn.innerHTML = UPDATE_ICON;
      btn.title =
        u && u.configured === false
          ? 'قناة التحديثات غير مضبوطة — أضف رابط update.json من الإعدادات'
          : 'التحقق من وجود تحديث';
    }
  }

  async function checkUpdates(manual) {
    const res = await api.checkUpdate().catch((err) => ({ configured: true, available: false, error: cleanErr(err) }));
    state.update = res;
    renderUpdate();
    if (!manual) return res;
    if (!res || res.configured === false) toast('لم تُضبط قناة التحديثات — أضف رابط update.json من الإعدادات', 'warn', 4500);
    else if (res.error) toast('تعذّر التحقق من التحديثات: ' + res.error, 'error', 5000);
    else if (res.available) openUpdateModal();
    else toast(`أنت على أحدث إصدار (v${res.current})`, 'success', 2800);
    return res;
  }

  function openUpdateModal() {
    state.modal = 'update';
    renderModal();
  }

  function updateModalHtml() {
    const u = state.update || {};
    const cur = (state.info && state.info.version) || u.current || '?';
    const pct = updatePct();
    return `<div class="modal-overlay" data-overlay>
      <div class="modal narrow">
        <div class="modal-head">
          <h2>تحديث Hero Code</h2>
          <span class="mh-sub">الإصدار الحالي v${escapeHtml(cur)}</span>
          <div class="spacer"></div>
          <button class="modal-close" type="button" data-close title="إغلاق">×</button>
        </div>
        <div class="update-body">
          ${
            u.available
              ? `<div class="upd-hero">${UPDATE_ICON}<div><b>توفّر إصدار جديد v${escapeHtml(u.latest)}</b>${
                  u.publishedAt ? `<span>تاريخ الإصدار: ${escapeHtml(String(u.publishedAt).slice(0, 10))}</span>` : ''
                }</div></div>`
              : u.configured === false
                ? `<div class="upd-hero">قناة التحديثات غير مضبوطة</div><div class="upd-hint">أضف رابط ملف <code>update.json</code> المنشور في الإعدادات ثم اضغط «التحقق الآن».</div>`
                : `<div class="upd-hero ok">أنت على أحدث إصدار (v${escapeHtml(cur)})</div>`
          }
          ${u.notes ? `<div class="upd-notes md">${mdToHtml(u.notes)}</div>` : ''}
          ${
            state.updateBusy
              ? `<div class="upd-bar-wrap"><div class="upd-bar" style="width:${pct == null ? 6 : pct}%"></div></div>
                 <div class="upd-hint upd-progress-hint">${pct == null ? 'جارٍ تحضير التحديث…' : `جارٍ تنزيل التحديث — ${pct}%`}</div>`
              : ''
          }
          ${u.error ? `<div class="upd-hint err">تعذّر التحقق: ${escapeHtml(u.error)}</div>` : ''}
        </div>
        <div class="modal-foot">
          ${u.available && u.url ? `<button class="btn-primary" type="button" data-install-update ${state.updateBusy ? 'disabled' : ''}>تنزيل وتثبيت التحديث</button>` : ''}
          ${u.pageUrl ? `<button class="btn-ghost" type="button" data-open-url="${escapeHtml(u.pageUrl)}">صفحة الإصدار</button>` : ''}
          <button class="btn-ghost" type="button" data-close>لاحقاً</button>
        </div>
      </div>
    </div>`;
  }

  function applyUpdateProgressDom() {
    if (state.modal !== 'update') return;
    const pct = updatePct();
    const bar = root.querySelector('.upd-bar');
    if (bar) bar.style.width = `${pct == null ? 6 : pct}%`;
    const hint = root.querySelector('.upd-progress-hint');
    if (hint) hint.textContent = pct == null ? 'جارٍ تحضير التحديث…' : `جارٍ تنزيل التحديث — ${pct}%`;
  }

  async function installUpdateFlow() {
    if (state.updateBusy) return;
    state.updateBusy = true;
    state.updateProgress = null;
    state.updatePctShown = null;
    renderModal();
    renderUpdate();
    try {
      await api.installUpdate();
      toast('تم تنزيل التحديث — سيُغلق التطبيق ويعيد التشغيل تلقائياً', 'success', 8000);
    } catch (err) {
      state.updateBusy = false;
      state.updateProgress = null;
      renderModal();
      renderUpdate();
      toast('فشل تثبيت التحديث: ' + cleanErr(err), 'error', 6000);
    }
  }

  /* ================================ نافذة النماذج ================================ */

  function openModelsModal() {
    state.modal = 'models';
    renderModal();
    const search = $('#model-search');
    if (search) {
      search.focus();
      search.setSelectionRange(search.value.length, search.value.length);
    }
  }

  function openSettingsModal(focusProvider) {
    state.modal = 'settings';
    state.settingsFocusProvider = focusProvider || null;
    renderModal();
    if (focusProvider) {
      const inp = document.querySelector(`[data-key-input="${focusProvider}"]`);
      if (inp) inp.focus();
    }
  }

  function closeModal() {
    state.modal = null;
    state.settingsFocusProvider = null;
    clearInterval(state.remoteTimer);
    state.remoteTimer = null;
    const root = $('#modal-root');
    if (root) root.innerHTML = '';
    refreshSessions();
  }

  function renderModal() {
    const root = $('#modal-root');
    if (!root) return;
    if (state.modal !== 'settings') {
      clearInterval(state.remoteTimer);
      state.remoteTimer = null;
    }
    if (!state.modal) {
      root.innerHTML = '';
      return;
    }
    if (state.modal === 'models') root.innerHTML = modelsModalHtml();
    else if (state.modal === 'settings') root.innerHTML = settingsModalHtml();
    else if (state.modal === 'update') root.innerHTML = updateModalHtml();
    else if (state.modal === 'account') root.innerHTML = accountModalHtml();
    bindModalEvents();
    if (state.modal === 'models') renderModelsList();
  }

  function userInitials(u) {
    const src = String((u && (u.name || u.email)) || '؟').trim();
    const parts = src.replace(/@.*/, '').split(/[\s._-]+/).filter(Boolean);
    const letters = (parts.length > 1 ? parts[0][0] + parts[1][0] : src.slice(0, 2)).toUpperCase();
    return letters || '؟';
  }

  function accountModalHtml() {
    const u = state.user || {};
    const isAdmin = u.role === 'admin';
    let usersHtml = '';
    if (isAdmin) {
      if (state.authUsersLoading) usersHtml = '<div class="models-empty">جارٍ تحميل المستخدمين…</div>';
      else if (state.authUsersError) usersHtml = `<div class="auth-users-err">${escapeHtml(state.authUsersError)}</div>`;
      else if (Array.isArray(state.authUsers)) {
        if (!state.authUsers.length) usersHtml = '<div class="models-empty">لا يوجد مستخدمون مسجّلون بعد</div>';
        else
          usersHtml = `<div class="users-list">${state.authUsers
            .map(
              (x) => `<div class="user-row">
                <span class="acct-av">${escapeHtml(userInitials(x))}</span>
                <div class="user-info">
                  <div class="user-name">${escapeHtml(x.name || '—')}${String(x.email || '').toLowerCase() === String(state.auth && state.auth.adminEmail || '').toLowerCase() ? ' <span class="badge admin">أدمن</span>' : ''}</div>
                  <div class="user-email ltr">${escapeHtml(x.email || '')}</div>
                  <div class="user-meta">آخر دخول: ${escapeHtml(x.lastLogin || '—')}${x.version ? ` · v${escapeHtml(x.version)}` : ''}${x.logins ? ` · ${Number(x.logins) || 0} تسجيل` : ''}</div>
                </div>
              </div>`
            )
            .join('')}</div>`;
      } else usersHtml = '<div class="models-empty">جارٍ جلب المستخدمين…</div>';
    }
    return `<div class="modal-overlay" data-overlay>
      <div class="modal acct-modal">
        <div class="modal-head">
          <h2>الحساب</h2>
          ${isAdmin ? '<span class="badge admin">أدمن</span>' : ''}
          <div class="spacer"></div>
          <button class="modal-close" type="button" data-close title="إغلاق">×</button>
        </div>
        <div class="modal-body">
          <div class="acct-head">
            <span class="acct-av big">${escapeHtml(userInitials(u))}</span>
            <div>
              <div class="acct-name-big">${escapeHtml(u.name || 'مستخدم')}</div>
              <div class="acct-email ltr">${escapeHtml(u.email || '')}</div>
              ${isAdmin ? '<div class="acct-role">هذا هو حساب الأدمن — تصلك إشعارات المستخدمين الجدد</div>' : ''}
            </div>
          </div>
          ${
            isAdmin
              ? `<div class="set-section">
            <h3>مستخدمو التطبيق</h3>
            <div class="users-bar">
              <span class="sr-tag">${Array.isArray(state.authUsers) ? `${state.authUsers.length} مستخدم مسجّل` : 'قائمة المسجّلين في Hero Code'}</span>
              <button class="btn-mini" type="button" data-refresh-users>${state.authUsersLoading ? '…' : 'تحديث'}</button>
            </div>
            ${usersHtml}
          </div>`
              : ''
          }
          <div class="set-section">
            <h3>الجلسة</h3>
            <div class="set-row plain">
              <span class="sr-name">تسجيل الخروج</span>
              <span class="sr-tag">سيُطلب تسجيل الدخول بحساب Google مجدداً عند فتح التطبيق.</span>
              <button class="btn-mini danger" type="button" data-logout>تسجيل الخروج</button>
            </div>
          </div>
        </div>
      </div>
    </div>`;
  }

  function openAccountModal() {
    if (!state.user) return;
    state.modal = 'account';
    renderModal();
    if (state.user.role === 'admin') loadAdminUsers();
  }

  async function loadAdminUsers() {
    state.authUsersLoading = true;
    state.authUsersError = '';
    if (state.modal === 'account') renderModal();
    try {
      const res = await api.authUsers();
      state.authUsers = (res && Array.isArray(res.users) && res.users) || [];
    } catch (err) {
      state.authUsersError = cleanErr(err);
    } finally {
      state.authUsersLoading = false;
      if (state.modal === 'account') renderModal();
    }
  }

  function modelsModalHtml() {
    const stats = (state.catalog && state.catalog.stats) || { freeModels: 0, providers: 0, totalModels: 0 };
    const tab = (id, label) =>
      `<button class="ftab ${state.modelFilter === id ? 'active' : ''}" type="button" data-filter="${id}">${label}</button>`;
    return `<div class="modal-overlay" data-overlay>
      <div class="modal">
        <div class="modal-head">
          <h2>النماذج المجانية</h2>
          <span class="mh-sub">${stats.freeModels} مجاني · ${stats.totalModels} إجمالي · ${stats.providers} مزوّد</span>
          <div class="spacer"></div>
          <button class="icon-btn ${state.catalogBusy ? 'spinning' : ''}" id="modal-refresh" type="button" title="تحديث القائمة">⟳</button>
          <button class="modal-close" type="button" data-close title="إغلاق">×</button>
        </div>
        <div class="models-toolbar">
          <input class="search" id="model-search" type="text" placeholder="ابحث باسم النموذج أو المزوّد…" value="${escapeHtml(
            state.modelSearch
          )}" autocomplete="off" spellcheck="false" />
          <div class="filter-tabs">
            ${tab('all', 'الكل')}${tab('free', 'مجاني')}${tab('configured', 'مهيّأ')}${tab('local', 'محلي')}
          </div>
        </div>
        <div class="modal-body">
          <div class="models-list" id="models-list"></div>
        </div>
      </div>
    </div>`;
  }

  function renderModelsList() {
    const list = $('#models-list');
    if (!list) return;
    const cat = state.catalog;
    if (!cat) {
      list.innerHTML = '<div class="models-empty">جارٍ تحميل كتالوج النماذج…</div>';
      return;
    }
    const q = state.modelSearch.trim().toLowerCase();
    const filter = state.modelFilter;
    const matches = (m) => {
      if (q && !(`${m.name} ${m.label || ''} ${m.id} ${m.providerName}`.toLowerCase().includes(q))) return false;
      if (filter === 'free' && !m.free) return false;
      if (filter === 'local' && !m.local) return false;
      if (filter === 'configured') {
        const p = getProvider(m.provider);
        if (!p || !p.configured) return false;
      }
      return true;
    };
    const parts = [];
    let shown = 0;
    for (const p of cat.providers) {
      const own = cat.models.filter((m) => m.provider === p.id && matches(m));
      if (!own.length) continue;
      shown += own.length;
      const isQoder = p.id === 'qoder';
      const status = p.configured
        ? `<span class="pg-status ok">● ${p.local ? 'يعمل محلياً' : isQoder ? 'جاهز عبر مزوّد مجاني' : 'جاهز'}</span>`
        : `<span class="pg-status need">${isQoder ? 'شغّل FreeLLMAPI أو أضف مفتاح مزوّد' : 'يتطلب مفتاحاً'}</span>`;
      parts.push(`<div class="provider-group">
        <div class="pg-head">
          <span class="pg-name">${escapeHtml(p.name)}</span>
          ${p.freeTier ? '<span class="badge free">مجاني</span>' : ''}
          <span class="pg-tag">${escapeHtml(p.tagline || '')}</span>
          ${p.needsKey && !p.configured ? `<button class="link-btn" type="button" data-open-settings="${escapeHtml(p.id)}">إضافة مفتاح</button>` : ''}
          ${status}
        </div>
        ${own
          .map((m) => {
            const selected = state.settings.model === m.key;
            const unavailable = m.available === false;
            return `<button class="model-row ${selected ? 'selected' : ''} ${unavailable ? 'unavailable' : ''}" type="button" data-model="${escapeHtml(m.key)}" title="${escapeHtml(m.description || '')}">
              <div class="mr-main">
                <div class="mr-name">${escapeHtml(modelLabel(m))}${m.reasoning ? '<span class="badge tool">استدلال</span>' : ''}</div>
                <div class="mr-id">${escapeHtml(m.id)}</div>
              </div>
              <div class="mr-badges">
                ${m.free ? '<span class="badge free">مجاني</span>' : ''}
                ${unavailable ? '<span class="badge warn">غير متاح الآن</span>' : ''}
                ${m.local ? '<span class="badge local">محلي</span>' : ''}
                ${m.tools === false ? '<span class="badge warn">بدون أدوات</span>' : ''}
                ${m.vision ? '<span class="badge tool">رؤية</span>' : ''}
                ${m.context ? `<span class="badge ctx" title="حجم نافذة السياق">${fmtCtx(m.context)}</span>` : ''}
              </div>
              ${selected ? '<span class="mr-check">✓</span>' : ''}
            </button>`;
          })
          .join('')}
      </div>`);
    }
    if (!shown) {
      list.innerHTML = `<div class="models-empty">لا توجد نماذج مطابقة.<br/>جرّب مسح البحث أو تغيير الفلتر، أو أضف مفتاح API مجاني من الإعدادات.</div>`;
    } else {
      list.innerHTML = parts.join('');
    }
  }

  async function selectModel(key) {
    const m = state.catalog.models.find((x) => x.key === key);
    if (!m) return;
    if (m.available === false) {
      toast(`«${modelLabel(m)}» غير متاح الآن — شغّل FreeLLMAPI أو أضف مفتاح مزوّد مجاني ثم حدّث القائمة`, 'info', 4200);
      return;
    }
    state.settings = await api.setSettings({ model: key });
    if (state.current && !state.current.messages.length) {
      state.current.model = key;
      api.saveSession(state.current).catch(() => {});
    }
    closeModal();
    renderAll();
    const p = getProvider(m.provider);
    if (p && p.needsKey && !state.settings.apiKeys[p.id]) {
      toast(`تم اختيار ${modelLabel(m)} — أضف مفتاح ${p.name} المجاني أو فعّل الاختيار التلقائي`, 'info', 3800);
    } else {
      toast(`تم اختيار النموذج: ${modelLabel(m)}`, 'success', 2200);
    }
  }

  /* ================================ نافذة الإعدادات ================================ */

  async function renderMemoryPanel() {
    const el = document.getElementById('memory-panel');
    if (!el) return;
    try {
      const mem = await api.getMemory();
      const stats = await api.memoryStats();
      const counts = (mem && mem.counts) || {};
      const total = Object.values(counts).reduce((a, b) => a + (Number(b) || 0), 0);
      const learned = (stats || []).filter((s) => s.runs || s.up || s.down).slice(0, 8);
      el.innerHTML = `
        <div class="mp-row">
          <span class="sr-tag">${
            mem.exists
              ? `في ${memoryFileName}: ${total} معلومة — ${counts.facts || 0} حقيقة، ${counts.prefs || 0} تفضيل، ${counts.playbook || 0} حل مجرّب، ${counts.mistakes || 0} خطأ يجب تجنّبه`
              : `لا يوجد ملف ${memoryFileName} بعد — سيُنشأ أول مرة يطلب Hero حفظ معلومة، أو أنشئه بنفسك.`
          }</span>
          <button class="btn-mini" type="button" data-open-memory>فتح ملف الذاكرة</button>
        </div>
        <span class="sr-tag mp-path" title="${escapeHtml((mem && mem.path) || '')}">${escapeHtml((mem && mem.path) || '')}</span>
        ${
          learned.length
            ? `<div class="mp-stats">
                <span class="sr-tag">ما تعلّمه Hero من تجاربك:</span>
                ${learned
                  .map(
                    (s) => `<div class="mp-stat">
                      <b>${escapeHtml(modelShortName(s.modelKey) || s.modelKey)}</b>
                      <span>${escapeHtml(TASK_LABELS[s.task] || s.task)}</span>
                      <span>${s.runs} تجربة (${s.good} ناجحة)</span>
                      ${s.up + s.down ? `<span>تقييمك: ${s.up} 👍 / ${s.down} 👎</span>` : ''}
                      ${s.bias ? `<span class="mp-bias ${s.bias > 0 ? 'up' : 'down'}">${s.bias > 0 ? '↑ مفضّل' : '↓ مؤجَّل'} (${s.bias > 0 ? '+' : ''}${s.bias})</span>` : ''}
                    </div>`
                  )
                  .join('')}
                <button class="btn-mini" type="button" data-reset-learning>تصفير ما تعلّمه</button>
              </div>`
            : '<span class="sr-tag">لم يتشكّل بعد تقييم للنماذج — يظهر بعد أول طلبات ناجحة أو تقييمات 👍/👎.</span>'
        }
      `;
    } catch {
      el.innerHTML = '<span class="sr-tag">تعذّر قراءة الذاكرة.</span>';
    }
  }

  /* ------------------------------ الهاتف (التحكم عن بُعد) ------------------------------ */

  function tunnelStatusText(t) {
    const s = t && t.status;
    if (s === 'online' && t.url) return { cls: 'ok', text: '● جاهز — الهاتف يستطيع الاتصال' };
    if (s === 'starting') return { cls: 'off', text: '○ جارٍ إنشاء الرابط الآمن…' };
    if (s === 'restarting') return { cls: 'off', text: '○ جارٍ إعادة الاتصال…' };
    if (s === 'missing-binary') return { cls: 'no', text: '○ ملف النفق (cloudflared) غير موجود' };
    if (s === 'error' || s === 'off') return { cls: 'no', text: '○ غير متصل' + (t && t.error ? ' — ' + t.error : '') };
    return { cls: 'off', text: '○ غير متصل' };
  }

  function qrSvgFor(text) {
    try {
      const qr = qrcode(0, 'M');
      qr.addData(String(text || ''));
      qr.make();
      return qr.createSvgTag({ cellSize: 5, margin: 2, scalable: true, alt: 'رمز QR للربط' });
    } catch {
      return '';
    }
  }

  function paintPairBox() {
    const box = document.getElementById('remote-pair-area');
    if (!box) return;
    const url = (state.remote && state.remote.tunnel && state.remote.tunnel.url) || '';
    if (!url) {
      box.innerHTML = '';
      return;
    }
    const p = state.remotePair;
    if (!p || p.url !== url || (!p.svg && !p.error)) {
      box.innerHTML = '<div class="remote-pair-card"><div class="remote-pair-info"><b>جارٍ إنشاء رمز QR للربط…</b></div></div>';
      refreshPairing(false);
      return;
    }
    if (p.error) {
      box.innerHTML = `<div class="remote-pair-card">
        <div class="remote-pair-info">
          <b>الربط بالباركود (QR)</b>
          <p class="step-hint">${escapeHtml(p.error)}</p>
          <button class="btn-mini" type="button" data-pair-refresh>إعادة المحاولة</button>
        </div>
      </div>`;
    } else {
      const mins = Math.max(1, Math.ceil((p.expiresAt - Date.now()) / 60000));
      box.innerHTML = `<div class="remote-pair-card">
        <div class="remote-qr">${p.svg}</div>
        <div class="remote-pair-info">
          <b>الربط بالباركود (QR)</b>
          <p class="step-hint">افتح تطبيق Hero Code على الهاتف ثم اضغط «ربط بالباركود» ووجّه الكاميرا نحو هذا الرمز. يتم ربط الجهاز تلقائياً بحساب ${
            p.email ? `<span class="ltr">${escapeHtml(p.email)}</span>` : 'الكمبيوتر'
          } ومزامنة المحادثات.</p>
          <p class="step-hint">الرمز صالح لمدة ${mins} دقيقة ولمرة واحدة.</p>
          <button class="btn-mini" type="button" data-pair-refresh>تجديد الرمز</button>
        </div>
      </div>`;
    }
    const btn = box.querySelector('[data-pair-refresh]');
    if (btn) btn.addEventListener('click', () => refreshPairing(true));
  }

  async function refreshPairing(force) {
    const url = (state.remote && state.remote.tunnel && state.remote.tunnel.url) || '';
    if (!url) return;
    const p = state.remotePair;
    if (!force && p && p.busy) return;
    if (!force && p && p.url === url && p.svg && p.expiresAt - Date.now() > 30000) return;
    state.remotePair = { url, code: '', qr: '', svg: '', email: '', expiresAt: 0, busy: true, error: '' };
    try {
      const r = await api.remotePairing();
      if (!r || !r.ok) throw new Error((r && r.error) || 'تعذّر إنشاء رمز QR');
      const svg = qrSvgFor(r.qr || r.url + '/pair/' + r.code);
      if (!svg) throw new Error('تعذّر رسم رمز QR');
      state.remotePair = {
        url: r.url || url,
        code: r.code || '',
        qr: r.qr || '',
        svg,
        email: r.email || '',
        expiresAt: r.expiresAt || Date.now() + 300000,
        busy: false,
        error: '',
      };
    } catch (err) {
      state.remotePair = { url, code: '', qr: '', svg: '', email: '', expiresAt: 0, busy: false, error: cleanErr(err) };
    }
    paintPairBox();
  }

  function paintRemoteStatus(st, force) {
    const area = document.getElementById('remote-status-area');
    if (!area || !st) return;
    const t = st.tunnel || {};
    const ts = tunnelStatusText(t);
    const url = t.url || '';
    const relay = st.relay || {};
    const fp = JSON.stringify([st.username, st.email, st.devices, st.serverRunning, ts.text, url, relay.status]);
    if (!force && fp === area.dataset.fp) return;
    area.dataset.fp = fp;
    const accountLabel = st.email || st.username || '';
    area.innerHTML = `
      <div class="set-row plain">
        <span class="sr-name">الحساب: ${escapeHtml(accountLabel)}</span>
        <span class="sr-tag">${st.devices || 0} جهاز مسجّل الدخول${st.serverRunning ? '' : ' — الخادم المحلي لا يعمل'}</span>
        <span class="sr-status ${ts.cls}" style="white-space:nowrap">${escapeHtml(ts.text)}</span>
      </div>
      ${
        url
          ? `<div id="remote-pair-area"></div>
             <div class="key-row" style="margin-top:8px">
              <input type="text" readonly id="remote-url-input" value="${escapeHtml(url)}" />
              <button class="link-btn" type="button" data-copy-remote>نسخ الرابط</button>
              <button class="link-btn" type="button" data-remote-restart>رابط جديد</button>
            </div>`
          : `<div class="key-row"><button class="btn-mini" type="button" data-remote-restart>إعادة إنشاء الرابط</button></div>`
      }
      <p class="step-hint">الربط الأسرع: امسح رمز QR أعلاه من تطبيق الهاتف (زر «ربط بالباركود»). أو سجّل الدخول في التطبيق بحساب Google ${st.email ? `نفسه <span class="ltr">${escapeHtml(st.email)}</span> ` : ''}وسيجد الكمبيوتر تلقائياً. الرابط أعلاه خيار احتياطي. كل المحادثات مشتركة مع الكمبيوتر، والمهام تُنفَّذ هنا.</p>
      ${relay.status === 'error' ? `<p class="step-hint">تعذّر تجهيز الربط التلقائي مؤقتاً${relay.error ? ` (${escapeHtml(relay.error)})` : ''} — استخدم رمز QR أو الرابط أعلاه مؤقتاً.</p>` : ''}`;
    paintPairBox();
    const copyBtn = area.querySelector('[data-copy-remote]');
    if (copyBtn) {
      copyBtn.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(url);
          toast('تم نسخ الرابط', 'success', 1800);
        } catch {
          const inp = document.getElementById('remote-url-input');
          if (inp) {
            inp.select();
            try {
              document.execCommand('copy');
              toast('تم نسخ الرابط', 'success', 1800);
            } catch {
              /* تجاهل */
            }
          }
        }
      });
    }
    const restartBtn = area.querySelector('[data-remote-restart]');
    if (restartBtn) {
      restartBtn.addEventListener('click', async () => {
        restartBtn.disabled = true;
        try {
          await api.remoteRestartTunnel();
          toast('جارٍ إنشاء رابط جديد…', 'info', 2000);
        } catch {
          /* تجاهل */
        }
        refreshRemoteStatus();
      });
    }
  }

  async function refreshRemoteStatus() {
    const area = document.getElementById('remote-status-area');
    if (!area) return;
    try {
      const st = await api.remoteStatus();
      state.remote = st;
      paintRemoteStatus(st, false);
      if (st && st.tunnel && st.tunnel.url) await refreshPairing(false);
    } catch {
      /* تجاهل */
    }
  }

  function startRemotePolling() {
    clearInterval(state.remoteTimer);
    state.remoteTimer = setInterval(() => {
      if (state.modal !== 'settings') {
        clearInterval(state.remoteTimer);
        state.remoteTimer = null;
        return;
      }
      refreshRemoteStatus();
    }, 1500);
  }

  async function saveRemoteAccount(username, password, btn) {
    const u = String(username || '').trim();
    const p = String(password || '');
    if (u.length < 2) {
      toast('اسم المستخدم قصير جداً (حرفان على الأقل)', 'warn');
      return;
    }
    if (p.length < 6) {
      toast('كلمة المرور يجب أن تكون 6 أحرف على الأقل', 'warn');
      return;
    }
    const label = btn ? btn.textContent : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'جارٍ الحفظ…';
    }
    try {
      await api.remoteSetup({ username: u, password: p });
      toast('تم تفعيل الهاتف — جارٍ تجهيز الرابط الآمن…', 'success', 3200);
      const el = document.getElementById('remote-panel');
      if (el) el.dataset.mode = '';
      await renderRemotePanel();
      startRemotePolling();
    } catch (err) {
      toast('تعذّر الحفظ: ' + cleanErr(err), 'error', 4200);
      if (btn) {
        btn.disabled = false;
        btn.textContent = label;
      }
    }
  }

  async function renderRemotePanel() {
    const el = document.getElementById('remote-panel');
    if (!el) return;
    let st;
    try {
      st = await api.remoteStatus();
    } catch {
      el.innerHTML = '<span class="sr-tag">تعذّر قراءة حالة الهاتف.</span>';
      return;
    }
    state.remote = st;
    const accountEmail = String((state.auth && state.auth.session && state.auth.session.email) || st.email || '').trim();
    if (!st.configured) {
      el.dataset.mode = 'setup';
      el.innerHTML = `<p class="step-hint">${
        accountEmail
          ? `جارٍ تجهيز الربط التلقائي مع هاتفك بحساب <b class="ltr">${escapeHtml(accountEmail)}</b>…`
          : 'سجّل الدخول بحساب Google على الكمبيوتر ليتم ربط الهاتف تلقائياً بنفس الحساب.'
      }</p>
        <div class="key-row"><button class="btn-mini" type="button" data-remote-retry>إعادة المحاولة</button></div>`;
      const retry = el.querySelector('[data-remote-retry]');
      if (retry) {
        retry.addEventListener('click', async () => {
          retry.disabled = true;
          await renderRemotePanel();
          startRemotePolling();
        });
      }
      return;
    }
    if (el.dataset.mode !== 'configured') {
      el.dataset.mode = 'configured';
      const linked = String(st.email || accountEmail || '');
      el.innerHTML = `<div id="remote-status-area"></div>
        <details class="remote-more" style="margin-top:8px">
          <summary class="sr-tag" style="cursor:pointer">خيارات متقدمة (كلمة المرور / الخروج من الأجهزة)</summary>
          <div class="custom-form" style="margin-top:8px">
            <input class="field-input" id="ruser2" type="${linked ? 'email' : 'text'}" placeholder="البريد الإلكتروني أو اسم المستخدم" value="${escapeHtml(linked || st.username || '')}" ${linked ? 'readonly' : ''} autocomplete="off" spellcheck="false" />
            <input class="field-input" id="rpass2" type="password" placeholder="كلمة مرور جديدة (6 أحرف على الأقل)" autocomplete="new-password" />
            <button class="btn-primary wide" type="button" data-remote-setup>حفظ التغييرات</button>
            <button class="link-btn" type="button" data-remote-logout>تسجيل الخروج من كل الأجهزة</button>
          </div>
        </details>`;
      const btn = el.querySelector('[data-remote-setup]');
      if (btn) {
        btn.addEventListener('click', () => saveRemoteAccount((document.getElementById('ruser2') || {}).value, (document.getElementById('rpass2') || {}).value, btn));
      }
      const lo = el.querySelector('[data-remote-logout]');
      if (lo) {
        lo.addEventListener('click', async () => {
          try {
            await api.remoteLogoutAll();
            toast('تم تسجيل الخروج من كل الأجهزة', 'success', 2400);
            await renderRemotePanel();
          } catch (err) {
            toast(cleanErr(err), 'error');
          }
        });
      }
    }
    paintRemoteStatus(st, true);
  }

  function settingsModalHtml() {
    const s = state.settings;
    const providers = (state.catalog && state.catalog.providers) || [];
    const remote = providers.filter((p) => !p.local && !p.custom);
    const locals = providers.filter((p) => p.local);
    const customs = s.customProviders || [];
    const configuredVoice = Boolean(
      (s.apiKeys && (s.apiKeys.groq || s.apiKeys.google)) || providers.some((p) => p.gateway && p.configured)
    );
    const upd = state.update || {};
    const updLine = !upd.checkedAt
      ? ''
      : upd.error
        ? `آخر تحقق: تعذّر الاتصال (${upd.error})`
        : upd.available
          ? `آخر تحقق: يتوفر الإصدار v${upd.latest}`
          : `آخر تحقق: أنت على أحدث إصدار (v${upd.current})`;

    const providerRow = (p) => {
      const configured = p.configured;
      const keyVal = s.apiKeys[p.id] || '';
      const statusTxt = p.gateway
        ? configured
          ? `● متصل (${p.modelCount} نموذج)`
          : '○ غير متصل — شغّل FreeLLMAPI'
        : configured
          ? '● جاهز'
          : '○ غير مهيّأ';
      return `<div class="set-row" data-provider-row="${escapeHtml(p.id)}">
        <div class="sr-top">
          <span class="sr-name">${escapeHtml(p.name)}</span>
          ${p.freeTier ? '<span class="badge free">مجاني</span>' : ''}
          <span class="sr-tag">${escapeHtml(p.tagline || '')}</span>
          <span class="sr-status ${configured ? 'ok' : 'no'}" data-status>${statusTxt}</span>
        </div>
        ${
          p.needsKey
            ? `<div class="key-row">
                <input type="password" data-key-input="${escapeHtml(p.id)}" placeholder="${escapeHtml(
                  p.keyHint || 'مفتاح API'
                )}" value="${escapeHtml(keyVal)}" autocomplete="off" spellcheck="false" />
                ${p.keyUrl ? `<button class="link-btn" type="button" data-open-url="${escapeHtml(p.keyUrl)}">احصل على مفتاح مجاني ↗</button>` : ''}
              </div>`
            : ''
        }
        ${
          p.gateway
            ? `<div class="key-row">
                <input type="text" data-url-input="freeLlmUrl" value="${escapeHtml(
                  s.freeLlmUrl || 'http://127.0.0.1:31415/v1'
                )}" placeholder="http://127.0.0.1:31415/v1" autocomplete="off" spellcheck="false" />
                <button class="link-btn" type="button" data-recheck>إعادة الفحص</button>
              </div>
              <p class="step-hint">يقرأ Hero Code توكن FreeLLMAPI من ملف إعداداته على جهازك تلقائياً — لا تحتاج لإدخال أي مفتاح. المفاتيح تبقى داخل FreeLLMAPI.</p>`
            : ''
        }
      </div>`;
    };

    const localRow = (p) => {
      const fieldId = p.id === 'ollama' ? 'ollamaUrl' : p.id === 'lmstudio' ? 'lmstudioUrl' : null;
      return `<div class="set-row">
        <div class="sr-top">
          <span class="sr-name">${escapeHtml(p.name)}</span>
          <span class="badge local">محلي</span>
          <span class="sr-tag">${escapeHtml(p.tagline || '')}</span>
          <span class="sr-status ${p.online ? 'ok' : 'no'}">${p.online ? `● متصل (${p.modelCount} نموذج)` : '○ غير متصل'}</span>
        </div>
        ${
          fieldId
            ? `<div class="key-row">
                <input type="text" data-url-input="${fieldId}" value="${escapeHtml(s[fieldId] || '')}" placeholder="http://…" autocomplete="off" spellcheck="false" />
                ${p.keyUrl ? `<button class="link-btn" type="button" data-open-url="${escapeHtml(p.keyUrl)}">تنزيل ↗</button>` : ''}
              </div>
              <p class="step-hint">${
                p.id === 'ollama'
                  ? 'ثبّت Ollama ثم شغّل نموذجاً مثل: ollama pull qwen3 — ستظهر النماذج هنا تلقائياً.'
                  : 'شغّل LM Studio وفعّل الخادم المحلي (Local Server) على المنفذ 1234.'
              }</p>`
            : ''
        }
      </div>`;
    };

    return `<div class="modal-overlay" data-overlay>
      <div class="modal narrow">
        <div class="modal-head">
          <h2>الإعدادات</h2>
          <span class="mh-sub">المفاتيح تُخزَّن محلياً على جهازك فقط</span>
          <div class="spacer"></div>
          <button class="modal-close" type="button" data-close title="إغلاق">×</button>
        </div>
        <div class="modal-body">
          <div class="settings-body">
            <div class="set-section">
              <h3>المزوّدون والمفاتيح المجانية</h3>
              ${remote.map(providerRow).join('') || '<p class="step-hint">لا توجد بيانات مزودين بعد.</p>'}
            </div>
            <div class="set-section">
              <h3>النماذج المحلية (بدون مفتاح)</h3>
              ${locals.map(localRow).join('')}
            </div>
            <div class="set-section">
              <h3>التوجيه والتبديل التلقائي</h3>
              <div class="set-row plain">
                <span class="sr-name">اختيار النموذج حسب المهمة</span>
                <span class="sr-tag">يحلّل الطلب (برمجة / تحليل / محادثة / نص طويل) ويختار أنسب نموذج جاهز، مع تفضيل بوابة FreeLLMAPI المحلية.</span>
                <input type="checkbox" id="set-auto-model" ${s.autoModel !== false ? 'checked' : ''} style="accent-color: var(--green); width: 16px; height: 16px" />
              </div>
              <div class="set-row plain">
                <span class="sr-name">التبديل عند نفاد الحد</span>
                <span class="sr-tag">إذا انتهى الحد المجاني أو ازدحم المزوّد (429 / 402 / 503…) ينتقل تلقائياً إلى النموذج التالي المناسب ويكمل الطلب.</span>
                <input type="checkbox" id="set-auto-failover" ${s.autoFailover !== false ? 'checked' : ''} style="accent-color: var(--green); width: 16px; height: 16px" />
              </div>
            </div>
            <div class="set-section">
              <h3>الذاكرة والتعلّم</h3>
              <div class="set-row plain">
                <span class="sr-name">تذكّر مشروعياً (HERO.md)</span>
                <span class="sr-tag">يحفظ Hero حقائق المشروع وتفضيلاتك والحلول المجرّبة في ملف HERO.md داخل مجلد المشروع، ويقرأه في بداية كل طلب. الملف لك: عدّله أو احذف أي سطر.</span>
                <input type="checkbox" id="set-use-memory" ${s.useMemory !== false ? 'checked' : ''} style="accent-color: var(--green); width: 16px; height: 16px" />
              </div>
              <div class="set-row plain">
                <span class="sr-name">التعلّم من النتائج وتقييماتك</span>
                <span class="sr-tag">يسجّل أي نموذج أنجز المهمة فعلاً، مع أزرار 👍/👎 تحت كل رد، ويقدّم الأفضل لكل نوع مهمة في المرات القادمة.</span>
                <input type="checkbox" id="set-learn-routing" ${s.learnRouting !== false ? 'checked' : ''} style="accent-color: var(--green); width: 16px; height: 16px" />
              </div>
              <div id="memory-panel" class="memory-panel"><span class="sr-tag">جارٍ قراءة الذاكرة…</span></div>
            </div>
            <div class="set-section">
              <h3>المحادثة الصوتية</h3>
              <div class="set-row plain">
                <span class="sr-name">قوة الميكروفون</span>
                <span class="sr-tag">زر الميكروفون في صندوق الإدخال (أو Ctrl+M) يحوّل كلامك إلى نص قبل الإرسال. يتطلب تشغيل FreeLLMAPI أو مفتاح Groq/Google.</span>
                <span class="sr-status ${configuredVoice ? 'ok' : 'off'}" style="white-space:nowrap">${
                  configuredVoice ? '● التفريغ الصوتي جاهز' : '○ التفريغ الصوتي غير متاح حالياً'
                }</span>
              </div>
              <div class="set-row plain">
                <span class="sr-name">قراءة الردود بصوت عالٍ</span>
                <span class="sr-tag">يتحدّث المساعد بعد كل رد مكتمل باستخدام أصوات النظام.</span>
                <input type="checkbox" id="set-speak-replies" ${s.speakReplies ? 'checked' : ''} style="accent-color: var(--green); width: 16px; height: 16px" />
              </div>
              <div class="set-row plain">
                <span class="sr-name">لغة الصوت</span>
                <span class="sr-tag">الصوت المستخدم في قراءة الردود.</span>
                <select id="set-voice-lang" class="mini-select">
                  <option value="ar-SA" ${s.voiceLang !== 'en-US' ? 'selected' : ''}>العربية</option>
                  <option value="en-US" ${s.voiceLang === 'en-US' ? 'selected' : ''}>English</option>
                </select>
              </div>
            </div>
            <div class="set-section">
              <h3>الهاتف (التحكم عن بُعد)</h3>
              <div id="remote-panel" class="memory-panel"><span class="sr-tag">جارٍ قراءة حالة الهاتف…</span></div>
            </div>
            <div class="set-section">
              <h3>التحديثات</h3>
              <div class="set-row plain">
                <span class="sr-name">الإصدار الحالي</span>
                <span class="sr-tag">Hero Code v${escapeHtml((state.info && state.info.version) || '?')}</span>
                <span class="sr-status ${s.updateUrl ? 'ok' : 'off'}" style="white-space:nowrap">${
                  s.updateUrl ? '● قناة التحديثات مضبوطة' : '○ قناة التحديثات غير مضبوطة'
                }</span>
              </div>
              <div class="custom-form">
                <input class="field-input wide" id="set-update-url" type="url" placeholder="رابط update.json مثل https://github.com/USER/REPO/releases/latest/download/update.json" value="${escapeHtml(
                  s.updateUrl || ''
                )}" />
                <button class="btn-primary wide" type="button" data-check-update>التحقق الآن</button>
              </div>
              ${updLine ? `<span class="sr-tag" style="display:block">${escapeHtml(updLine)}</span>` : ''}
              <span class="sr-tag" style="display:block">عند توفّر إصدار أحدث تظهر أيقونة «تحديث» أعلى المحادثة، ويمكن تنزيل التحديث وتثبيته من داخل التطبيق.</span>
            </div>
            <div class="set-section">
              <h3>مزود مخصص (OpenAI-compatible)</h3>
              ${customs
                .map(
                  (c) => `<div class="custom-item">
                    <span class="ci-name">${escapeHtml(c.name)}</span>
                    <span class="ci-url" title="${escapeHtml(c.baseUrl)}">${escapeHtml(c.baseUrl)}</span>
                    <button class="btn-mini" type="button" data-del-custom="${escapeHtml(c.id)}">حذف</button>
                  </div>`
                )
                .join('')}
              <div class="custom-form">
                <input class="field-input" id="cp-name" type="text" placeholder="الاسم (مثال: My Server)" />
                <input class="field-input" id="cp-url" type="text" placeholder="Base URL مثل https://api.example.com/v1" />
                <input class="field-input" id="cp-key" type="password" placeholder="مفتاح API (اختياري)" />
                <input class="field-input wide" id="cp-models" type="text" placeholder="معرّفات النماذج مفصولة بفواصل: model-a, model-b" />
                <button class="btn-primary wide" type="button" data-add-custom>إضافة المزود</button>
              </div>
            </div>
            <div class="set-section">
              <h3>صلاحيات الوصول والموافقة</h3>
              <div class="set-row plain">
                <span class="sr-name">موافقة تلقائية على تعديل الملفات</span>
                <span class="sr-tag">عند التفعيل تُكتب الملفات وتُعدَّل دون طلب موافقة. أوامر الطرفية تبقى خاضعة لقواعد الموافقة.</span>
                <input type="checkbox" id="set-auto-edits" ${s.autoApproveEdits ? 'checked' : ''} style="accent-color: var(--green); width: 16px; height: 16px" />
              </div>
              ${(() => {
                const rules = s.approvalRules || { allow: [], deny: [] };
                const rows = [];
                for (const type of ['allow', 'deny']) {
                  for (const r of rules[type] || []) {
                    rows.push(`<div class="perm-item">
                      <span class="perm-badge ${type}">${type === 'allow' ? 'سماح' : 'رفض'}</span>
                      <span class="ci-name" title="${escapeHtml(r.label || r.match || '')}">${escapeHtml(r.label || r.match || '')}</span>
                      <button class="btn-mini" type="button" data-del-perm="${escapeHtml(r.id)}" data-perm-type="${type}">حذف</button>
                    </div>`);
                  }
                }
                return rows.length
                  ? `<div class="perm-list">${rows.join('')}</div>
                     <button class="btn-mini" type="button" data-clear-approval-rules>مسح كل الصلاحيات المحفوظة</button>`
                  : '<p class="step-hint">لا توجد صلاحيات محفوظة حالياً — ستظهر هنا بعد اختيار «السماح دائماً» أو «رفض دائماً» في أي طلب إذن.</p>';
              })()}
              <span class="sr-tag" style="display:block">خيارات الموافقة في كل طلب: موافقة مرة واحدة · السماح دائماً · السماح للجلسة · رفض · رفض دائماً.</span>
            </div>
            <div class="set-section">
              <h3>عام</h3>
              <div class="set-row plain">
                <span class="sr-name">المظهر</span>
                <span class="sr-tag"></span>
                <div class="theme-toggle">
                  <button type="button" class="${s.theme !== 'light' ? 'active' : ''}" data-theme-set="dark">داكن</button>
                  <button type="button" class="${s.theme === 'light' ? 'active' : ''}" data-theme-set="light">فاتح</button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>`;
  }

  function bindModalEvents() {
    const root = $('#modal-root');
    if (!root) return;
    root.querySelectorAll('[data-overlay]').forEach((ov) => {
      ov.addEventListener('mousedown', (e) => {
        if (e.target === ov) closeModal();
      });
    });
    root.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', closeModal));
    if (state.modal === 'account') {
      const ref = root.querySelector('[data-refresh-users]');
      if (ref) ref.addEventListener('click', loadAdminUsers);
      const out = root.querySelector('[data-logout]');
      if (out) {
        out.addEventListener('click', async () => {
          if (out.disabled) return;
          out.disabled = true;
          try {
            await api.authLogout();
          } catch {
            /* ignore */
          }
          location.reload();
        });
      }
    }
    if (state.modal === 'update') {
      const inst = root.querySelector('[data-install-update]');
      if (inst) inst.addEventListener('click', installUpdateFlow);
      root.querySelectorAll('[data-open-url]').forEach((b) => {
        b.addEventListener('click', () => {
          if (b.dataset.openUrl) api.openExternal(b.dataset.openUrl);
        });
      });
    }

    if (state.modal === 'models') {
      const search = $('#model-search');
      if (search) {
        search.addEventListener('input', () => {
          state.modelSearch = search.value;
          renderModelsList();
        });
      }
      $$('.ftab', root).forEach((t) => {
        t.addEventListener('click', () => {
          state.modelFilter = t.dataset.filter;
          $$('.ftab', root).forEach((x) => x.classList.toggle('active', x === t));
          renderModelsList();
        });
      });
      const refreshBtn = $('#modal-refresh');
      if (refreshBtn) {
        refreshBtn.addEventListener('click', async () => {
          refreshBtn.classList.add('spinning');
          await loadCatalog(true);
          if (state.modal === 'models') {
            renderModal();
          }
          toast('تم تحديث قائمة النماذج', 'success', 2000);
        });
      }
      const list = $('#models-list');
      if (list) {
        list.addEventListener('click', (e) => {
          const settingsBtn = e.target.closest('[data-open-settings]');
          if (settingsBtn) {
            openSettingsModal(settingsBtn.dataset.openSettings);
            return;
          }
          const row = e.target.closest('[data-model]');
          if (row) selectModel(row.dataset.model);
        });
      }
    }

    if (state.modal === 'settings') {
      $$('[data-key-input]', root).forEach((inp) => {
        inp.addEventListener('change', () => saveProviderKey(inp.dataset.keyInput, inp.value));
        inp.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') inp.blur();
        });
      });
      $$('[data-url-input]', root).forEach((inp) => {
        inp.addEventListener('change', () => saveLocalUrl(inp.dataset.urlInput, inp.value));
        inp.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') inp.blur();
        });
      });
      const updUrl = $('#set-update-url');
      if (updUrl) {
        updUrl.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') updUrl.blur();
        });
        updUrl.addEventListener('change', async () => {
          state.settings = await api.setSettings({ updateUrl: updUrl.value.trim() });
          renderUpdate();
          toast('تم حفظ قناة التحديثات', 'success', 2200);
        });
      }
      const checkBtn = root.querySelector('[data-check-update]');
      if (checkBtn) {
        checkBtn.addEventListener('click', async () => {
          checkBtn.disabled = true;
          checkBtn.textContent = 'جارٍ التحقق…';
          const res = await checkUpdates(false);
          if (state.modal === 'settings') renderModal();
          if (res && res.available) openUpdateModal();
          else if (res && res.configured === false) toast('لم تُضبط قناة التحديثات — ضع رابط update.json أولاً', 'warn', 4200);
          else if (res && res.error) toast('تعذّر التحقق من التحديثات: ' + res.error, 'error', 5000);
          else toast(`أنت على أحدث إصدار (v${(res && res.current) || '?'})`, 'success', 2800);
        });
      }
      root.querySelectorAll('[data-open-url]').forEach((b) => {
        b.addEventListener('click', () => {
          if (b.dataset.openUrl) api.openExternal(b.dataset.openUrl);
        });
      });
      root.querySelectorAll('[data-theme-set]').forEach((b) => {
        b.addEventListener('click', async () => {
          state.settings = await api.setSettings({ theme: b.dataset.themeSet });
          applyTheme();
          if (state.modal === 'settings') renderModal();
        });
      });
      const auto = $('#set-auto-edits');
      if (auto) {
        auto.addEventListener('change', async () => {
          state.settings = await api.setSettings({ autoApproveEdits: auto.checked });
          renderHeader();
          toast(auto.checked ? 'تم تفعيل الموافقة التلقائية على تعديل الملفات' : 'تم تعطيل الموافقة التلقائية', 'info', 2200);
        });
      }
      root.querySelectorAll('[data-del-perm]').forEach((b) => {
        b.addEventListener('click', async () => {
          const type = b.dataset.permType === 'deny' ? 'deny' : 'allow';
          const rules = state.settings.approvalRules || { allow: [], deny: [] };
          const next = { allow: [...(rules.allow || [])], deny: [...(rules.deny || [])] };
          next[type] = next[type].filter((r) => r.id !== b.dataset.delPerm);
          state.settings = await api.setSettings({ approvalRules: next });
          renderModal();
          toast('تم حذف الصلاحية', 'success', 2000);
        });
      });
      const clearPerms = root.querySelector('[data-clear-approval-rules]');
      if (clearPerms) {
        clearPerms.addEventListener('click', async () => {
          state.settings = await api.setSettings({ approvalRules: { allow: [], deny: [] } });
          renderModal();
          toast('تم مسح كل الصلاحيات المحفوظة', 'success', 2200);
        });
      }
      const autoModel = $('#set-auto-model');
      if (autoModel) {
        autoModel.addEventListener('change', async () => {
          state.settings = await api.setSettings({ autoModel: autoModel.checked });
          renderHeader();
          toast(
            autoModel.checked ? 'تم تفعيل اختيار النموذج حسب المهمة' : 'تم التعطيل — سيُستخدم النموذج المحدد فقط',
            'info',
            2600
          );
        });
      }
      const autoFailover = $('#set-auto-failover');
      if (autoFailover) {
        autoFailover.addEventListener('change', async () => {
          state.settings = await api.setSettings({ autoFailover: autoFailover.checked });
          toast(
            autoFailover.checked ? 'سيبدّل التطبيق تلقائياً عند نفاد الحد' : 'تم تعطيل التبديل التلقائي',
            'info',
            2600
          );
        });
      }
      const speak = $('#set-speak-replies');
      if (speak) {
        speak.addEventListener('change', async () => {
          state.settings = await api.setSettings({ speakReplies: speak.checked });
          if (!speak.checked) stopSpeaking();
          else speakReply('مرحباً، أنا Hero Code');
          toast(speak.checked ? 'تم تفعيل قراءة الردود بصوت عالٍ' : 'تم إيقاف قراءة الردود', 'info', 2400);
        });
      }
      const voiceLang = $('#set-voice-lang');
      if (voiceLang) {
        voiceLang.addEventListener('change', async () => {
          state.settings = await api.setSettings({ voiceLang: voiceLang.value });
          toast('تم حفظ لغة الصوت', 'success', 1800);
        });
      }
      const useMemory = $('#set-use-memory');
      if (useMemory) {
        useMemory.addEventListener('change', async () => {
          state.settings = await api.setSettings({ useMemory: useMemory.checked });
          toast(useMemory.checked ? 'سيحفظ Hero ما يتعلّمه في HERO.md' : 'تم إيقاف ذاكرة المشروع', 'info', 2400);
        });
      }
      const learnRouting = $('#set-learn-routing');
      if (learnRouting) {
        learnRouting.addEventListener('change', async () => {
          state.settings = await api.setSettings({ learnRouting: learnRouting.checked });
          toast(learnRouting.checked ? 'سيختار Hero النماذج بناءً على نتائج سابقة' : 'تم إيقاف التعلّم من النتائج', 'info', 2400);
        });
      }
      renderMemoryPanel();
      renderRemotePanel();
      startRemotePolling();
      root.querySelectorAll('[data-open-memory]').forEach((b) => {
        b.addEventListener('click', async () => {
          const r = await api.openMemory();
          if (!r || !r.ok) toast((r && r.error) || 'تعذّر فتح ملف الذاكرة', 'warn');
        });
      });
      root.querySelectorAll('[data-reset-learning]').forEach((b) => {
        b.addEventListener('click', async () => {
          await api.resetMemory();
          toast('تم تصفير ما تعلّمه Hero عن النماذج', 'info', 2400);
          renderMemoryPanel();
        });
      });
      root.querySelectorAll('[data-recheck]').forEach((b) => {
        b.addEventListener('click', async () => {
          toast('جارٍ إعادة فحص المزودين المحليين…', 'info', 1800);
          await loadCatalog(true);
          if (state.modal === 'settings') renderModal();
        });
      });
      root.querySelectorAll('[data-del-custom]').forEach((b) => {
        b.addEventListener('click', async () => {
          const next = (state.settings.customProviders || []).filter((c) => c.id !== b.dataset.delCustom);
          state.settings = await api.setSettings({ customProviders: next });
          ensureDefaultModel();
          renderModal();
          loadCatalog(true);
        });
      });
      const addBtn = root.querySelector('[data-add-custom]');
      if (addBtn) addBtn.addEventListener('click', addCustomProvider);
    }
  }

  async function saveProviderKey(pid, value) {
    const apiKeys = { ...state.settings.apiKeys };
    const v = String(value || '').trim();
    if (v) apiKeys[pid] = v;
    else delete apiKeys[pid];
    state.settings = await api.setSettings({ apiKeys });
    const row = document.querySelector(`[data-provider-row="${pid}"]`);
    if (row) {
      const st = row.querySelector('[data-status]');
      if (st) {
        st.textContent = v ? '● جاهز' : '○ غير مهيّأ';
        st.className = `sr-status ${v ? 'ok' : 'no'}`;
      }
    }
    toast(v ? 'تم حفظ المفتاح — جارٍ تحديث النماذج المتاحة…' : 'تم حذف المفتاح', v ? 'success' : 'info', 2400);
    loadCatalog(true);
  }

  async function saveLocalUrl(field, value) {
    const defaults = {
      ollamaUrl: 'http://localhost:11434',
      lmstudioUrl: 'http://127.0.0.1:1234',
      freeLlmUrl: 'http://127.0.0.1:31415/v1',
    };
    const url = String(value || '').trim() || defaults[field] || '';
    state.settings = await api.setSettings({ [field]: url });
    toast(
      field === 'freeLlmUrl' ? 'تم حفظ عنوان FreeLLMAPI — جارٍ إعادة الفحص…' : 'تم حفظ عنوان الخادم المحلي — جارٍ الفحص…',
      'success',
      2200
    );
    await loadCatalog(true);
    if (state.modal === 'settings') renderModal();
  }

  async function addCustomProvider() {
    const name = ($('#cp-name') && $('#cp-name').value.trim()) || '';
    const baseUrl = ($('#cp-url') && $('#cp-url').value.trim()) || '';
    const apiKey = ($('#cp-key') && $('#cp-key').value.trim()) || '';
    const models = ($('#cp-models') && $('#cp-models').value.trim()) || '';
    if (!name || !baseUrl || !models) {
      toast('املأ الاسم ورابط Base URL وقائمة النماذج على الأقل', 'warn');
      return;
    }
    if (!/^https?:\/\//i.test(baseUrl)) {
      toast('رابط Base URL يجب أن يبدأ بـ http:// أو https://', 'warn');
      return;
    }
    const cp = { id: 'custom:' + uid().slice(0, 8), name, baseUrl, apiKey, models };
    state.settings = await api.setSettings({ customProviders: [...(state.settings.customProviders || []), cp] });
    toast('تمت إضافة المزود المخصص', 'success', 2400);
    renderModal();
    loadCatalog(true);
  }

  /* ================================ ربط الأحداث ================================ */

  function bindEvents() {
    els.btnNewSession.addEventListener('click', newSession);
    els.btnModels.addEventListener('click', openModelsModal);
    els.btnModelPicker.addEventListener('click', openModelsModal);
    els.btnComposerModel.addEventListener('click', openModelsModal);
    els.btnSettings.addEventListener('click', () => openSettingsModal());
    if (els.btnAccount) els.btnAccount.addEventListener('click', openAccountModal);
    els.btnRefresh.addEventListener('click', refreshCatalogManual);
    els.toggleAutoEdits.addEventListener('change', async () => {
      state.settings = await api.setSettings({ autoApproveEdits: els.toggleAutoEdits.checked });
      toast(
        els.toggleAutoEdits.checked
          ? 'تم تفعيل الموافقة التلقائية على تعديل الملفات'
          : 'تم تعطيل الموافقة التلقائية على تعديل الملفات',
        'info',
        2200
      );
    });

    if (els.toggleAutoModel) {
      els.toggleAutoModel.addEventListener('change', async () => {
        state.settings = await api.setSettings({ autoModel: els.toggleAutoModel.checked });
        renderHeader();
        toast(
          els.toggleAutoModel.checked
            ? 'تم تفعيل اختيار النموذج تلقائياً حسب المهمة'
            : 'تم إيقاف الاختيار التلقائي — سيُستخدم النموذج المحدد فقط',
          'info',
          2600
        );
      });
    }

    if (els.btnMic) els.btnMic.addEventListener('click', toggleVoice);
    if (els.btnCall) {
      els.btnCall.innerHTML = CALL_ICON;
      els.btnCall.addEventListener('click', startCall);
    }
    if (els.btnCallEnd) els.btnCallEnd.addEventListener('click', endCall);
    if (els.btnCallMute) els.btnCallMute.addEventListener('click', toggleCallMute);
    if (els.callOrbWrap) {
      els.callOrbWrap.addEventListener('click', handleCallOrbClick);
      els.callOrbWrap.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          handleCallOrbClick();
        }
      });
    }
    if (els.btnUpdate) {
      els.btnUpdate.addEventListener('click', () => {
        if (state.updateBusy) {
          openUpdateModal();
          return;
        }
        if (state.update && state.update.available) openUpdateModal();
        else checkUpdates(true);
      });
    }
    if (els.btnRecCancel) els.btnRecCancel.addEventListener('click', () => stopRecording(true));
    if (els.btnTier) {
      els.btnTier.addEventListener('click', async () => {        const cur = TIERS.includes(state.settings.routeTier) ? state.settings.routeTier : 'auto';
        const next = TIERS[(TIERS.indexOf(cur) + 1) % TIERS.length];
        state.settings = await api.setSettings({ routeTier: next });
        renderHeader();
        toast(`مستوى التوجيه: ${TIER_LABELS[next]}`, 'info', 2200);
      });
    }

    if (els.btnAttachFolder) {
      els.btnAttachFolder.innerHTML = FOLDER_ICON;
      els.btnAttachFolder.addEventListener('click', pickAttachFolder);
    }
    if (els.btnAttach) {
      els.btnAttach.innerHTML = CLIP_ICON;
      els.btnAttach.addEventListener('click', pickAttachments);
    }
    if (els.attachBar) {
      els.attachBar.addEventListener('click', (e) => {
        const del = e.target.closest('[data-att-del]');
        if (del) removeAttachment(del.dataset.attDel);
      });
    }
    window.addEventListener('hero:drop-files', (e) => {
      const paths = e && Array.isArray(e.detail) ? e.detail : [];
      if (paths.length) importDroppedFiles(paths);
    });
    ['dragenter', 'dragover'].forEach((ev) =>
      document.addEventListener(
        ev,
        (e) => {
          if (!e.dataTransfer || !Array.from(e.dataTransfer.types || []).includes('Files')) return;
          e.preventDefault();
          if (els.composer) els.composer.classList.add('dropping');
        },
        true
      )
    );
    ['dragleave', 'dragend', 'drop'].forEach((ev) =>
      document.addEventListener(
        ev,
        () => {
          if (els.composer) els.composer.classList.remove('dropping');
        },
        true
      )
    );
    document.addEventListener('drop', (e) => {
      if (e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files')) e.preventDefault();
    });

    els.btnSend.addEventListener('click', () => {
      if (state.running) stopRun();
      else sendMessage();
    });

    els.input.addEventListener('input', () => {
      autoGrow();
      renderComposer();
    });
    els.input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        if (!state.running) sendMessage();
      }
    });

    els.workspaceCard.addEventListener('click', (e) => {
      if (e.target.closest('[data-action="pick-folder"]')) pickWorkspace();
    });

    els.sessionsList.addEventListener('click', (e) => {
      const del = e.target.closest('[data-del-session]');
      if (del) {
        e.stopPropagation();
        deleteSession(del.dataset.delSession);
        return;
      }
      const item = e.target.closest('[data-session]');
      if (item) openSession(item.dataset.session);
    });

    els.chatInner.addEventListener('click', async (e) => {
      const apBtn = e.target.closest('[data-ap-decision]');
      if (apBtn) {
        respondApproval(apBtn.dataset.approvalId, apBtn.dataset.tc, apBtn.dataset.apDecision);
        return;
      }
      const rateBtn = e.target.closest('[data-rate]');
      if (rateBtn) {
        const session = state.current;
        const idx = Number(rateBtn.dataset.msgIdx);
        const rating = Number(rateBtn.dataset.rate) > 0 ? 1 : -1;
        const msg = session && Array.isArray(session.messages) ? session.messages[idx] : null;
        if (!msg) return;
        const next = msg.rating === rating ? 0 : rating;
        if (next) msg.rating = next;
        else delete msg.rating;
        api.saveSession(session).catch(() => {});
        if (next) {
          api
            .rateMessage({
              sessionId: session.id,
              index: idx,
              rating: next,
              modelKey: msg.modelKey || session.model || null,
              task: msg.task || 'general',
            })
            .catch(() => {});
        }
        renderMessages();
        toast(
          next === 1 ? 'تم — سيُفضّل Hero هذا النموذج والأسلوب مستقبلاً' : next === -1 ? 'تم — لن يكرّر Hero هذا الأسلوب' : 'تم إلغاء التقييم',
          'success',
          2200
        );
        return;
      }
      const toggle = e.target.closest('[data-toggle-tool]');
      if (toggle) {
        const id = toggle.dataset.toggleTool;
        const card = toggle.closest('.tool');
        const isOpen = card ? card.classList.contains('open') : false;
        state.openTools.set(id, !isOpen);
        renderMessages();
        return;
      }
      const speakBtn = e.target.closest('[data-speak]');
      if (speakBtn) {
        const synth = window.speechSynthesis;
        if (speakBtn.classList.contains('on') || (synth && synth.speaking)) {
          stopSpeaking();
          speakBtn.classList.remove('on');
          return;
        }
        const turn = speakBtn.closest('.turn');
        const md = turn ? turn.querySelector('.md') : null;
        const ok = speakText(md ? md.textContent : '', () => speakBtn.classList.remove('on'));
        if (ok) {
          speakBtn.classList.add('on');
          toast('جارٍ قراءة الرد — اضغط على الزر للإيقاف', 'info', 2400);
        }
        return;
      }
      const copyBtn = e.target.closest('.code-copy');
      if (copyBtn) {
        const block = copyBtn.closest('.code-block');
        const code = block ? block.querySelector('pre code') : null;
        if (code) {
          try {
            await navigator.clipboard.writeText(code.textContent || '');
            copyBtn.textContent = 'تم النسخ ✓';
            setTimeout(() => {
              copyBtn.textContent = 'نسخ';
            }, 1500);
          } catch {
            toast('تعذّر النسخ إلى الحافظة', 'warn');
          }
        }
        return;
      }
      const link = e.target.closest('a[href]');
      if (link) {
        e.preventDefault();
        const href = link.getAttribute('href') || '';
        if (/^https?:\/\//i.test(href)) api.openExternal(href);
        return;
      }
      const action = e.target.closest('[data-action]');
      if (action) {
        const act = action.dataset.action;
        if (act === 'pick-folder') pickWorkspace();
        else if (act === 'open-settings') openSettingsModal();
        return;
      }
      const openFileBtn = e.target.closest('[data-open-file]');
      if (openFileBtn) {
        openFileBtn.disabled = true;
        try {
          const r = await api.openFile(openFileBtn.dataset.openFile);
          if (!r || !r.ok) toast((r && r.error) || 'تعذّر فتح الملف', 'warn');
        } catch (err) {
          toast(String((err && err.message) || err), 'warn');
        }
        openFileBtn.disabled = false;
        return;
      }
      const revealFileBtn = e.target.closest('[data-reveal-file]');
      if (revealFileBtn) {
        try {
          const r = await api.revealFile(revealFileBtn.dataset.revealFile);
          if (!r || !r.ok) toast((r && r.error) || 'تعذّر إظهار الملف', 'warn');
        } catch (err) {
          toast(String((err && err.message) || err), 'warn');
        }
        return;
      }
      const sug = e.target.closest('[data-suggest]');
      if (sug) {
        els.input.value = sug.dataset.suggest || '';
        autoGrow();
        renderComposer();
        if (sug.dataset.suggestAttach) {
          pickAttachments();
        } else {
          els.input.focus();
        }
      }
    });

    document.addEventListener('keydown', (e) => {
      if (state.call.active) {
        if (e.key === 'Escape') {
          e.preventDefault();
          endCall();
          return;
        }
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'm') {
          e.preventDefault();
          toggleCallMute();
          return;
        }
        return;
      }
      if (e.key === 'Escape' && state.voice.rec) {
        stopRecording(true);
        return;
      }
      if (e.key === 'Escape' && state.modal && !state.updateBusy) {
        closeModal();
        return;
      }
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (state.modal === 'models') closeModal();
        else openModelsModal();
      } else if (mod && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        newSession();
      } else if (mod && e.key.toLowerCase() === 'm') {
        e.preventDefault();
        toggleVoice();
      } else if (mod && e.key === ',') {
        e.preventDefault();
        if (state.modal === 'settings') closeModal();
        else openSettingsModal();
      }
    });

    api.onChatEvent(onChatEvent);
    api.onSessionsRefresh(() => {
      refreshSessions();
    });
    api.onUpdateEvent((ev) => {
      if (!ev) return;
      if (ev.type === 'available' && ev.update) {
        state.update = ev.update;
        renderUpdate();
        toast(`يتوفر إصدار جديد v${escapeHtml(ev.update.latest)} — اضغط أيقونة التحديث`, 'info', 6000);
      } else if (ev.type === 'progress') {
        state.updateProgress = { received: ev.received, total: ev.total };
        const pct = updatePct();
        if (pct !== state.updatePctShown) {
          state.updatePctShown = pct;
          renderUpdate();
          applyUpdateProgressDom();
        }
      }
    });
  }

  /* ================================ الإقلاع ================================ */

  let authGateBound = false;

  function showAuthGate() {
    const gate = $('#auth-gate');
    if (gate) gate.hidden = false;
  }

  function hideAuthGate() {
    const gate = $('#auth-gate');
    if (gate) gate.hidden = true;
  }

  function bindAuthGate() {
    if (authGateBound) return;
    authGateBound = true;
    const btn = $('#btn-google-login');
    const txt = $('#btn-google-login-text');
    const errBox = $('#auth-error');
    if (!btn) return;
    btn.addEventListener('click', async () => {
      if (btn.disabled) return;
      btn.disabled = true;
      btn.classList.add('busy');
      if (errBox) errBox.hidden = true;
      if (txt) txt.textContent = 'جارٍ فتح نافذة Google…';
      try {
        const st = await api.authLogin();
        if (!st || !st.session) throw new Error('لم يكتمل تسجيل الدخول — حاول مرة أخرى');
        state.auth = st;
        state.user = st.session;
        await init();
      } catch (err) {
        if (errBox) {
          errBox.textContent = cleanErr(err);
          errBox.hidden = false;
        }
      } finally {
        btn.disabled = false;
        btn.classList.remove('busy');
        if (txt) txt.textContent = 'تسجيل الدخول باستخدام Google';
      }
    });
  }

  async function init() {
    bindAuthGate();
    const authState = await api.authState().catch(() => null);
    state.auth = authState || { configured: false, enforced: false, session: null };
    state.user = state.auth.session || null;
    if (state.auth.enforced && !state.user) {
      showAuthGate();
      return;
    }
    hideAuthGate();
    els.btnNewSession = $('#btn-new-session');
    els.workspaceCard = $('#workspace-card');
    els.sessionsList = $('#sessions-list');
    els.btnModels = $('#btn-models');
    els.modelsCount = $('#models-count');
    els.btnSettings = $('#btn-settings');
    els.btnModelPicker = $('#btn-model-picker');
    els.btnTier = $('#btn-tier');
    els.toggleAutoEdits = $('#toggle-auto-edits');
    els.toggleAutoModel = $('#toggle-auto-model');
    els.btnRefresh = $('#btn-refresh');
    els.btnUpdate = $('#btn-update');
    els.btnAccount = $('#btn-account');
    els.chat = $('#chat');
    els.chatInner = $('#chat-inner');
    els.input = $('#input');
    els.btnComposerModel = $('#btn-composer-model');
    els.btnMic = $('#btn-mic');
    els.btnAttachFolder = $('#btn-attach-folder');
    els.btnAttach = $('#btn-attach');
    els.attachBar = $('#attach-bar');
    els.composer = $('#composer');
    els.recBar = $('#rec-bar');
    els.recText = $('#rec-text');
    els.recTime = $('#rec-time');
    els.recDot = $('#rec-dot');
    els.btnRecCancel = $('#btn-rec-cancel');
    els.btnSend = $('#btn-send');
    els.btnCall = $('#btn-call');
    els.callScreen = $('#call-screen');
    els.callOrbWrap = $('#call-orb-wrap');
    els.callPhase = $('#call-phase');
    els.callHeard = $('#call-heard');
    els.callHeardText = $('#call-heard-text');
    els.callReply = $('#call-reply');
    els.callReplyText = $('#call-reply-text');
    els.callDuration = $('#call-duration');
    els.callHint = $('#call-hint');
    els.btnCallMute = $('#btn-call-mute');
    els.btnCallEnd = $('#btn-call-end');
    els.tbVersion = $('#tb-version');
    els.tbTitle = $('#tb-title');

    state.info = await api.appInfo();
    state.settings = await api.getSettings();
    state.update = (await api.updateState().catch(() => null)) || null;
    applyTheme();
    els.tbVersion.textContent = `عربي · v${state.info.version}`;

    bindEvents();
    renderAll();

    // استعادة المحادثات فوراً دون انتظار كتالوج النماذج (قد يتأخر بسبب الشبكة)
    await refreshSessions();
    let resumed = null;
    if (state.settings.lastSessionId) {
      try {
        resumed = await api.getSession(state.settings.lastSessionId);
      } catch {
        resumed = null;
      }
    }
    if (resumed && Array.isArray(resumed.messages) && resumed.messages.length) {
      state.current = resumed;
    } else {
      const s = makeBlankSession();
      state.current = s;
      state.settings.lastSessionId = null;
      api.setSettings({ lastSessionId: null }).catch(() => {});
    }
    renderAll();
    els.input.focus();
    loadCatalog(false);
  }

  window.addEventListener('beforeunload', flushCurrentSession);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushCurrentSession();
  });

  document.addEventListener('DOMContentLoaded', () => {
    init().catch((err) => {
      console.error(err);
      toast('خطأ في تشغيل التطبيق: ' + cleanErr(err), 'error', 8000);
    });
  });
})();
