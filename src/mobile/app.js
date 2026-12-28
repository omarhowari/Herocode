(function () {
  const app = document.getElementById('app');
  const TOKEN_KEY = 'hero.token';
  const USER_KEY = 'hero.user';
  const MODEL_KEY = 'hero.model';

  const state = {
    token: localStorage.getItem(TOKEN_KEY) || '',
    username: localStorage.getItem(USER_KEY) || '',
    view: 'loading',
    sessions: [],
    current: null,
    live: null,
    polling: false,
    pollTimer: null,
    chatId: null,
    lastSig: '',
    sending: false,
    userScrolled: false,
    inputFocused: false,
    loginError: '',
    needsSetup: false,
    toastTimer: null,
    modelKey: localStorage.getItem(MODEL_KEY) || '',
    modelsData: null,
    modelsBusy: false,
    modelSheetOpen: false,
    modelSearch: '',
    modelError: '',
    showPasswordForm: false,
  };

  const rootEl = document.documentElement;
  let viewportRaf = 0;
  let sendPressedWithInput = false;

  function nearChatBottom(el) {
    return !el || el.scrollHeight - el.scrollTop - el.clientHeight < 120;
  }

  function syncViewport() {
    const vv = window.visualViewport;
    const height = vv && vv.height ? vv.height : window.innerHeight;
    const top = vv && vv.offsetTop ? vv.offsetTop : 0;
    rootEl.style.setProperty('--app-height', Math.max(1, Math.round(height)) + 'px');
    rootEl.style.setProperty('--app-top', Math.max(0, Math.round(top)) + 'px');
  }

  function pinChatBottom() {
    if (state.view !== 'chat') return;
    const el = document.getElementById('msgs');
    if (el) el.scrollTop = el.scrollHeight;
  }

  function handleViewportChange() {
    if (viewportRaf) cancelAnimationFrame(viewportRaf);
    viewportRaf = requestAnimationFrame(() => {
      viewportRaf = 0;
      const el = document.getElementById('msgs');
      const wasNearBottom = state.view !== 'chat' || !state.userScrolled || nearChatBottom(el);
      if (window.scrollX || window.scrollY) window.scrollTo(0, 0);
      syncViewport();
      if (wasNearBottom) {
        pinChatBottom();
        requestAnimationFrame(pinChatBottom);
        setTimeout(pinChatBottom, 120);
      }
    });
  }

  function heroBridge() {
    try {
      return window.HeroApp && typeof window.HeroApp === 'object' ? window.HeroApp : null;
    } catch (e) {
      return null;
    }
  }

  function bridgeGoogleConfigured() {
    const b = heroBridge();
    if (!b) return false;
    try {
      if (typeof b.isGoogleConfigured === 'function') return Boolean(b.isGoogleConfigured());
      if (typeof b.getGoogleIdToken === 'function') return Boolean(b.getGoogleIdToken());
    } catch (e) {
      /* تجاهل */
    }
    return false;
  }

  function hasGoogleToken() {
    const b = heroBridge();
    if (!b || typeof b.getGoogleIdToken !== 'function') return false;
    try {
      return Boolean(b.getGoogleIdToken());
    } catch (e) {
      return false;
    }
  }

  function bridgeGetSession() {
    const b = heroBridge();
    if (!b || typeof b.getSession !== 'function') return null;
    try {
      const raw = b.getSession();
      if (!raw) return null;
      const s = JSON.parse(raw);
      return s && s.token ? s : null;
    } catch (e) {
      return null;
    }
  }

  function applySession(r) {
    state.token = r.token;
    state.username = r.displayName || r.username || '';
    localStorage.setItem(TOKEN_KEY, r.token);
    localStorage.setItem(USER_KEY, state.username);
    const b = heroBridge();
    if (b && typeof b.setSession === 'function') {
      try {
        b.setSession(state.token, state.username);
      } catch (e) {
        /* تجاهل */
      }
    }
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function fmt(text) {
    const parts = String(text || '').split('```');
    let out = '';
    for (let i = 0; i < parts.length; i++) {
      if (i % 2 === 0) {
        out += escapeHtml(parts[i])
          .replace(/`([^`\n]+)`/g, '<code>$1</code>')
          .replace(/\n/g, '<br>');
      } else {
        let body = parts[i];
        const nl = body.indexOf('\n');
        if (nl >= 0) body = body.slice(nl + 1);
        out += `<pre><code>${escapeHtml(body)}</code></pre>`;
      }
    }
    return out;
  }

  function arTime(ts) {
    if (!ts) return '';
    const diff = Date.now() - ts;
    if (diff < 60000) return 'الآن';
    if (diff < 3600000) return `منذ ${Math.floor(diff / 60000)} د`;
    if (diff < 86400000) return `منذ ${Math.floor(diff / 3600000)} س`;
    if (diff < 7 * 86400000) return `منذ ${Math.floor(diff / 86400000)} ي`;
    const d = new Date(ts);
    return `${d.getDate()}/${d.getMonth() + 1}`;
  }

  function toolLabel(name) {
    const map = {
      run_command: 'تنفيذ أمر',
      read_file: 'قراءة ملف',
      write_file: 'كتابة ملف',
      edit_file: 'تعديل ملف',
      list_files: 'استعراض مجلد',
      search_files: 'بحث في الملفات',
      create_xlsx: 'إنشاء ملف Excel',
      web_search: 'بحث في الإنترنت',
      fetch_url: 'جلب صفحة',
      update_memory: 'تحديث الذاكرة',
      save_memory: 'حفظ معلومة',
    };
    return map[name] || name || 'أداة';
  }

  let rediscoverBusy = false;
  let rediscoverAt = 0;

  function tryRediscover() {
    const b = heroBridge();
    if (!b || typeof b.discoverServer !== 'function') return;
    const now = Date.now();
    if (rediscoverBusy || now - rediscoverAt < 25000) return;
    rediscoverBusy = true;
    rediscoverAt = now;
    let done = false;
    const finish = (url) => {
      if (done) return;
      done = true;
      rediscoverBusy = false;
      window.__heroDiscoverCb = null;
      const clean = String(url || '').replace(/\/+$/, '');
      if (clean && clean !== location.origin) {
        location.href = clean + '/m';
      }
    };
    window.__heroDiscoverCb = finish;
    setTimeout(() => finish(''), 9000);
    try {
      b.discoverServer();
    } catch (e) {
      finish('');
    }
  }

  function toast(msg) {
    const old = document.querySelector('.toast');
    if (old) old.remove();
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = msg;
    document.body.appendChild(el);
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => el.remove(), 2800);
  }

  async function api(path, opts) {
    const o = opts || {};
    const headers = { 'Content-Type': 'application/json' };
    if (state.token) headers.Authorization = 'Bearer ' + state.token;
    let res;
    try {
      res = await fetch(path, {
        method: o.method || 'GET',
        headers,
        body: o.body ? JSON.stringify(o.body) : undefined,
        cache: 'no-store',
      });
    } catch (e) {
      tryRediscover();
      throw new Error('تعذّر الاتصال بالكمبيوتر — تأكد أن Hero Code مفتوح على الكمبيوتر والإنترنت متاح');
    }
    let data = null;
    try {
      data = await res.json();
    } catch (e) {
      /* ليست JSON */
    }
    if (res.status === 401) {
      clearSession();
      if (!o._retried && hasGoogleToken()) {
        const authErr = await exchangeGoogleToken();
        if (!authErr) return api(path, { ...o, _retried: true });
        showLogin(authErr);
        throw new Error(authErr);
      }
      showLogin((data && data.error) || 'انتهت الجلسة — سجّل الدخول من جديد');
      throw new Error('انتهت الجلسة');
    }
    if (!res.ok) throw new Error((data && data.error) || `خطأ ${res.status}`);
    return data;
  }

  function clearSession() {
    state.token = '';
    state.username = '';
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
    const b = heroBridge();
    if (b && typeof b.clearSession === 'function') {
      try {
        b.clearSession();
      } catch (e) {
        /* تجاهل */
      }
    }
  }

  async function exchangeGoogleToken() {
    const b = heroBridge();
    let idToken = '';
    try {
      idToken = b && typeof b.getGoogleIdToken === 'function' ? b.getGoogleIdToken() : '';
    } catch (e) {
      idToken = '';
    }
    if (!idToken) return 'سجّل الدخول بحساب Google';
    let res;
    let data = null;
    try {
      res = await fetch('/api/google/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
        cache: 'no-store',
      });
      data = await res.json().catch(() => null);
    } catch (e) {
      tryRediscover();
      return 'تعذّر الاتصال بالكمبيوتر — تأكد أن Hero Code مفتوح على الكمبيوتر والإنترنت متاح';
    }
    if (!res.ok || !data || !data.token) return (data && data.error) || 'تعذّر الدخول بحساب Google';
    applySession(data);
    return '';
  }

  function stopPolling() {
    state.polling = false;
    clearTimeout(state.pollTimer);
    state.pollTimer = null;
  }

  /* ------------------------------ النماذج ------------------------------ */

  function findModel(key) {
    const d = state.modelsData;
    if (!d || !Array.isArray(d.models)) return null;
    return d.models.find((m) => m && m.key === key) || null;
  }

  function modelDisplay(key) {
    if (!key) return '';
    const m = findModel(key);
    if (m) return m.label || m.name || m.id || String(key).replace(/^[^:]+::/, '');
    return String(key).replace(/^[^:]+::/, '');
  }

  async function ensureModels(force) {
    if (!state.token) return null;
    if (state.modelsData && !force) return state.modelsData;
    if (state.modelsBusy) return state.modelsData;
    state.modelsBusy = true;
    state.modelError = '';
    try {
      const r = await api('/api/models');
      state.modelsData = r || { providers: [], models: [] };
      if (state.modelSheetOpen) renderModelRows();
      if (state.view === 'chat') updateChat(true);
      return state.modelsData;
    } catch (err) {
      state.modelError = String((err && err.message) || err);
      if (state.modelSheetOpen) renderModelRows();
      return state.modelsData;
    } finally {
      state.modelsBusy = false;
    }
  }

  function openModelSheet() {
    state.modelSheetOpen = true;
    state.modelSearch = '';
    renderModelSheet();
    if (!state.modelsData) ensureModels(false);
  }

  function closeModelSheet() {
    state.modelSheetOpen = false;
    const el = document.getElementById('model-sheet');
    if (el) {
      el.hidden = true;
      el.innerHTML = '';
    }
  }

  function renderModelSheet() {
    const el = document.getElementById('model-sheet');
    if (!el) return;
    if (!state.modelSheetOpen) {
      el.hidden = true;
      el.innerHTML = '';
      return;
    }
    el.hidden = false;
    el.innerHTML = `<div class="sheet-backdrop" data-sheet-close></div>
      <div class="sheet" role="dialog" aria-modal="true" aria-label="اختيار النموذج">
        <div class="sheet-head">
          <div class="sh-title">اختر النموذج</div>
          <button class="sheet-close" type="button" data-sheet-close title="إغلاق">×</button>
        </div>
        <input class="sheet-search" id="model-search" type="search" placeholder="ابحث عن نموذج…" value="${escapeHtml(state.modelSearch)}" autocomplete="off" spellcheck="false" />
        <div class="sheet-body" id="model-sheet-body"></div>
      </div>`;
    el.querySelectorAll('[data-sheet-close]').forEach((b) => b.addEventListener('click', closeModelSheet));
    const search = document.getElementById('model-search');
    if (search) {
      search.addEventListener('input', () => {
        state.modelSearch = search.value || '';
        renderModelRows();
      });
    }
    const body = document.getElementById('model-sheet-body');
    if (body) {
      body.addEventListener('click', (e) => {
        const row = e.target.closest('[data-pick]');
        if (row) pickModel(row.dataset.pick || '');
      });
    }
    renderModelRows();
  }

  function renderModelRows() {
    const body = document.getElementById('model-sheet-body');
    if (!body) return;
    const data = state.modelsData;
    if (!data) {
      body.innerHTML = state.modelError
        ? `<div class="sheet-empty">${escapeHtml(state.modelError)}</div>`
        : '<div class="sheet-empty">جارٍ تحميل النماذج…</div>';
      return;
    }
    const q = String(state.modelSearch || '').trim().toLowerCase();
    const models = Array.isArray(data.models) ? data.models : [];
    const providers = Array.isArray(data.providers) ? data.providers : [];
    const autoOn = !state.modelKey;
    const parts = [];
    parts.push(`<button class="pick-row auto-row ${autoOn ? 'selected' : ''}" type="button" data-pick="__auto__">
      <div class="pr-main">
        <div class="pr-name">تلقائي حسب المهمة</div>
        <div class="pr-sub">Hero يختار أنسب نموذج مجاني لكل طلب ويبدّل تلقائياً عند نفاد الحد</div>
      </div>
      <div class="pr-badges"><span class="pr-badge auto">تلقائي</span></div>
      ${autoOn ? '<span class="pr-check">✓</span>' : ''}
    </button>`);
    const ordered = providers
      .filter((p) => p && (p.id === 'qoder' || p.configured))
      .slice()
      .sort((a, b) =>
        a.id === 'qoder' ? -1 : b.id === 'qoder' ? 1 : (Number(a.order) || 99) - (Number(b.order) || 99)
      );
    let totalShown = 0;
    for (const p of ordered) {
      let own = models.filter((m) => m && m.provider === p.id);
      if (p.id !== 'qoder') own = own.filter((m) => m.free);
      if (q) {
        own = own.filter((m) =>
          `${m.name || ''} ${m.label || ''} ${m.id || ''} ${m.providerName || ''} ${m.description || ''}`
            .toLowerCase()
            .includes(q)
        );
      }
      if (!own.length) continue;
      totalShown += own.length;
      const isQoder = p.id === 'qoder';
      const stateBadge = isQoder && !p.configured
        ? '<span class="pr-badge warn">غير متاح الآن</span>'
        : '<span class="pr-badge ok">جاهز</span>';
      parts.push(`<div class="pg-wrap">
        <div class="pg-title">
          <span class="pg-name">${escapeHtml(p.name || p.id)}</span>
          ${p.freeTier || isQoder ? '<span class="pr-badge free">مجاني</span>' : ''}
          ${stateBadge}
        </div>
        ${p.tagline ? `<div class="pg-tagline">${escapeHtml(p.tagline)}</div>` : ''}
        ${own
          .map((m) => {
            const sel = state.modelKey === m.key;
            const dis = m.available === false;
            const badges = [];
            if (m.free) badges.push('<span class="pr-badge free">مجاني</span>');
            if (m.vision) badges.push('<span class="pr-badge tool">رؤية</span>');
            if (m.reasoning) badges.push('<span class="pr-badge tool">استدلال</span>');
            if (dis) badges.push('<span class="pr-badge warn">غير متاح الآن</span>');
            const sub = dis
              ? 'شغّل FreeLLMAPI أو أضف مزوّداً مجانياً لتفعيله'
              : m.description || String(m.id || '').replace(/^[^:]+::/, '');
            return `<button class="pick-row ${sel ? 'selected' : ''} ${dis ? 'disabled' : ''}" type="button" data-pick="${escapeHtml(
              m.key
            )}" ${dis ? 'disabled' : ''}>
              <div class="pr-main">
                <div class="pr-name">${escapeHtml(m.label || m.name || m.id)}</div>
                <div class="pr-sub">${escapeHtml(sub)}</div>
              </div>
              <div class="pr-badges">${badges.join('')}</div>
              ${sel ? '<span class="pr-check">✓</span>' : ''}
            </button>`;
          })
          .join('')}
      </div>`);
    }
    if (state.modelError) parts.push(`<div class="sheet-empty">${escapeHtml(state.modelError)}</div>`);
    else if (!totalShown) parts.push('<div class="sheet-empty">لا توجد نماذج مطابقة — جرّب بحثاً آخر.</div>');
    body.innerHTML = parts.join('');
  }

  function pickModel(key) {
    if (key === '__auto__' || !key) {
      state.modelKey = '';
      localStorage.removeItem(MODEL_KEY);
      closeModelSheet();
      if (state.view === 'chat') updateChat(true);
      toast('التوجيه التلقائي حسب المهمة');
      return;
    }
    const m = findModel(key);
    if (m && m.available === false) {
      toast('هذا النموذج غير متاح الآن — شغّل FreeLLMAPI أو أضف مزوّداً مجانياً');
      return;
    }
    state.modelKey = key;
    localStorage.setItem(MODEL_KEY, key);
    closeModelSheet();
    if (state.view === 'chat') updateChat(true);
    toast(`تم اختيار: ${modelDisplay(key)}`);
  }

  /* ------------------------------ الدخول ------------------------------ */

  function showLogin(msg) {
    stopPolling();
    state.view = 'login';
    state.loginError = msg || '';
    state.chatId = null;
    state.showPasswordForm = false;
    renderLogin();
    fetch('/api/ping')
      .then((r) => r.json())
      .then((p) => {
        const prev = state.needsSetup;
        state.needsSetup = Boolean(p && p.needsSetup);
        if (state.view === 'login' && prev !== state.needsSetup) renderLogin();
      })
      .catch(() => {});
  }

  function changeServerLink() {
    if (!(window.HeroApp && typeof window.HeroApp.changeServer === 'function')) return '';
    return '<button class="btn-ghost" type="button" id="change-server">⚙ تغيير رابط الكمبيوتر</button>';
  }

  function loginHint() {
    if (!state.needsSetup) return '';
    if (bridgeGoogleConfigured()) {
      return '<div class="hint-box">سجّل الدخول على الكمبيوتر بنفس حساب Google وأنشئ رابط الهاتف من الإعدادات ← <b>الهاتف (التحكم عن بُعد)</b>، ثم سجّل الدخول هنا بالزر نفسه.</div>';
    }
    return '<div class="hint-box">لم يُنشأ حساب بعد. افتح Hero Code على الكمبيوتر ← الإعدادات ← <b>الهاتف (التحكم عن بُعد)</b> ← اربط الهاتف ببريدك وكلمة مرور، ثم سجّل الدخول هنا بنفس البريد الإلكتروني.</div>';
  }

  function renderLogin() {
    const nativeGoogle = bridgeGoogleConfigured();
    if (nativeGoogle && !state.showPasswordForm) {
      app.innerHTML = `<div class="login">
        <div class="brand">
          <h1>Hero Code</h1>
          <p>وكيل البرمجة على كمبيوترك — من هاتفك</p>
        </div>
        ${loginHint()}
        ${state.loginError ? `<div class="err-box">${escapeHtml(state.loginError)}</div>` : ''}
        <div class="lg-title">تسجيل الدخول أو إنشاء حساب بحساب Google</div>
        <div class="lg-note">استخدم نفس حساب Google المسجّل به على الكمبيوتر.<br>أول مرة؟ يتم إنشاء الحساب وربطه تلقائياً.</div>
        <button class="btn-google" type="button" id="lg-google"><span class="g-mark">G</span><span>تسجيل الدخول بحساب Google</span></button>
        <button class="btn-ghost" type="button" id="lg-use-pass">الدخول بكلمة المرور بدلاً من ذلك</button>
        ${changeServerLink()}
      </div>`;
      const gbtn = document.getElementById('lg-google');
      if (gbtn) {
        gbtn.addEventListener('click', () => {
          try {
            window.HeroApp.signInWithGoogle();
          } catch (e) {
            state.loginError = 'تعذّر فتح تسجيل الدخول بحساب Google';
            renderLogin();
          }
        });
      }
      const sw = document.getElementById('lg-use-pass');
      if (sw) {
        sw.addEventListener('click', () => {
          state.showPasswordForm = true;
          renderLogin();
        });
      }
      const c1 = document.getElementById('change-server');
      if (c1) c1.addEventListener('click', () => window.HeroApp.changeServer());
      return;
    }
    app.innerHTML = `<div class="login">
      <div class="brand">
        <h1>Hero Code</h1>
        <p>وكيل البرمجة على كمبيوترك — من هاتفك</p>
      </div>
      ${loginHint()}
      ${state.loginError ? `<div class="err-box">${escapeHtml(state.loginError)}</div>` : ''}
      <div>
        <label for="lg-user">البريد الإلكتروني</label>
        <input id="lg-user" type="text" inputmode="email" autocomplete="username" autocapitalize="none" spellcheck="false" placeholder="نفس بريد الكمبيوتر" value="${escapeHtml(state.username)}" />
      </div>
      <div>
        <label for="lg-pass">كلمة المرور</label>
        <input id="lg-pass" type="password" autocomplete="current-password" placeholder="كلمة المرور" />
      </div>
      <button class="btn-primary" type="button" id="lg-btn">تسجيل الدخول</button>
      ${nativeGoogle ? '<button class="btn-ghost" type="button" id="lg-use-google">الدخول بحساب Google</button>' : ''}
      ${changeServerLink()}
    </div>`;
    const btn = document.getElementById('lg-btn');
    const user = document.getElementById('lg-user');
    const pass = document.getElementById('lg-pass');
    const submit = async () => {
      const u = user.value.trim();
      const p = pass.value;
      if (!u || !p) {
        state.loginError = 'أدخل البريد الإلكتروني وكلمة المرور';
        renderLogin();
        return;
      }
      btn.disabled = true;
      btn.textContent = 'جارٍ الدخول…';
      try {
        const r = await api('/api/login', { method: 'POST', body: { username: u, password: p } });
        state.loginError = '';
        applySession(r);
        await goList(false);
      } catch (err) {
        state.loginError = String((err && err.message) || err);
        renderLogin();
      }
    };
    btn.addEventListener('click', submit);
    pass.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') submit();
    });
    user.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') pass.focus();
    });
    const ug = document.getElementById('lg-use-google');
    if (ug) {
      ug.addEventListener('click', () => {
        state.showPasswordForm = false;
        renderLogin();
      });
    }
    const cs = document.getElementById('change-server');
    if (cs) cs.addEventListener('click', () => window.HeroApp.changeServer());
  }

  /* ------------------------------ قائمة الجلسات ------------------------------ */

  async function goList(push) {
    stopPolling();
    state.view = 'list';
    state.current = null;
    state.live = null;
    state.chatId = null;
    if (push) history.pushState({ view: 'list' }, '');
    renderList(true);
    try {
      const r = await api('/api/sessions');
      state.sessions = r.sessions || [];
      if (state.view === 'list') renderList(false);
    } catch (err) {
      if (state.view === 'list') toast(String((err && err.message) || err));
      if (state.view !== 'list') return;
    }
    try {
      const me = await api('/api/me');
      state.workspace = me.workspace || '';
      state.runningIds = me.running || [];
      if (state.view === 'list') renderList(false);
    } catch (e) {
      /* تجاهل */
    }
    ensureModels(false);
  }

  function renderList(loading) {
    const items = state.sessions || [];
    app.innerHTML = `<div class="topbar">
        <div class="tb-title">Hero Code<span class="tb-sub">${escapeHtml(state.username)}${state.workspace ? ' · ' + escapeHtml(state.workspace) : ''}</span></div>
        <button class="tb-btn" type="button" id="btn-refresh" title="تحديث">⟳</button>
        <button class="tb-btn" type="button" id="btn-logout" title="تسجيل الخروج">⏻</button>
      </div>
      <div class="list-view">
        <button class="btn-primary new-chat" type="button" id="btn-new">＋ محادثة جديدة</button>
        ${
          loading && !items.length
            ? '<div class="empty">جارٍ التحميل…</div>'
            : items.length
              ? items
                  .map(
                    (s) => `<div class="session-card" data-open="${escapeHtml(s.id)}" role="button" tabindex="0">
                      <div class="sc-main">
                        <div class="sc-title">${escapeHtml(s.title || 'جلسة جديدة')}</div>
                        <div class="sc-meta">
                          <span>${arTime(s.updatedAt || s.createdAt)}</span>
                          ${state.runningIds && state.runningIds.includes(s.id) ? '<span style="color:var(--amber)">● قيد التنفيذ</span>' : ''}
                        </div>
                      </div>
                      <span class="sc-count">${Number(s.count) || 0}</span>
                      <button class="sc-del" type="button" data-del="${escapeHtml(s.id)}" title="حذف">🗑</button>
                    </div>`
                  )
                  .join('')
              : '<div class="empty">لا توجد محادثات بعد — ابدأ محادثة جديدة واطلب أي مهمة وسينفّذها Hero على كمبيوترك.</div>'
        }
      </div>`;
    document.getElementById('btn-new').addEventListener('click', newSession);
    document.getElementById('btn-refresh').addEventListener('click', () => goList(false));
    document.getElementById('btn-logout').addEventListener('click', async () => {
      const b = heroBridge();
      try {
        await api('/api/logout', { method: 'POST', body: {} });
      } catch (e) {
        /* تجاهل */
      }
      clearSession();
      if (b && typeof b.logout === 'function') {
        try {
          b.logout();
          return;
        } catch (e) {
          /* تجاهل */
        }
      }
      showLogin('');
    });
    app.querySelectorAll('[data-open]').forEach((el) => {
      el.addEventListener('click', (e) => {
        if (e.target.closest('[data-del]')) return;
        openSession(el.dataset.open, true);
      });
    });
    app.querySelectorAll('[data-del]').forEach((el) => {
      el.addEventListener('click', async (e) => {
        e.stopPropagation();
        const id = el.dataset.del;
        if (!confirm('حذف هذه المحادثة نهائياً؟')) return;
        try {
          await api('/api/sessions/' + encodeURIComponent(id), { method: 'DELETE' });
          state.sessions = state.sessions.filter((x) => x.id !== id);
          renderList(false);
        } catch (err) {
          toast(String((err && err.message) || err));
        }
      });
    });
  }

  async function newSession() {
    try {
      const r = await api('/api/sessions', { method: 'POST', body: {} });
      const s = r.session;
      state.sessions = [s, ...(state.sessions || [])];
      openSession(s.id, true);
    } catch (err) {
      toast(String((err && err.message) || err));
    }
  }

  /* ------------------------------ المحادثة ------------------------------ */

  async function openSession(id, push) {
    stopPolling();
    state.view = 'chat';
    state.chatId = id;
    state.current = null;
    state.live = null;
    state.lastSig = '';
    state.pollErrors = 0;
    state.userScrolled = false;
    state.inputFocused = false;
    if (push) history.pushState({ view: 'chat', id }, '');
    renderChatShell();
    ensureModels(false);
    try {
      const r = await api('/api/sessions/' + encodeURIComponent(id));
      state.current = r.session;
      state.live = r.live || null;
      updateChat();
      startPolling();
    } catch (err) {
      toast(String((err && err.message) || err));
      if (state.view !== 'login') goList(false);
    }
  }

  function renderChatShell() {
    app.innerHTML = `<div class="chat-view">
      <div class="topbar">
        <button class="tb-btn" type="button" id="btn-back" title="رجوع">→</button>
        <div class="tb-title" id="chat-title">…<button class="model-sub" type="button" id="btn-model-pick" title="اختيار النموذج"><span id="chat-model">تلقائي</span><span class="ms-caret">▾</span></button></div>
        <button class="tb-btn" type="button" id="btn-refresh-chat" title="تحديث">⟳</button>
      </div>
      <div class="msgs" id="msgs"></div>
      <div class="live" id="live"></div>
      <div class="composer">
        <textarea id="input" rows="1" placeholder="اكتب مهمتك هنا…"></textarea>
        <button class="send-btn" type="button" id="btn-send" title="إرسال">➤</button>
      </div>
      <div id="model-sheet" class="sheet-wrap" hidden></div>
    </div>`;
    document.getElementById('btn-back').addEventListener('click', () => history.back());
    document.getElementById('btn-refresh-chat').addEventListener('click', () => tick(true));
    const pickBtn = document.getElementById('btn-model-pick');
    if (pickBtn) pickBtn.addEventListener('click', openModelSheet);
    const input = document.getElementById('input');
    input.addEventListener('focus', () => {
      state.inputFocused = true;
      requestAnimationFrame(pinChatBottom);
    });
    input.addEventListener('blur', () => {
      state.inputFocused = false;
    });
    input.addEventListener('input', () => {
      input.style.height = 'auto';
      input.style.height = Math.min(130, input.scrollHeight) + 'px';
      updateComposer(false);
      if (!state.userScrolled) requestAnimationFrame(pinChatBottom);
    });
    const sendBtn = document.getElementById('btn-send');
    sendBtn.addEventListener('pointerdown', () => {
      sendPressedWithInput = state.inputFocused || document.activeElement === input;
    });
    sendBtn.addEventListener('mousedown', (e) => e.preventDefault());
    sendBtn.addEventListener('click', onSendOrStop);
    const msgs = document.getElementById('msgs');
    msgs.addEventListener(
      'scroll',
      () => {
        state.userScrolled = !nearChatBottom(msgs);
      },
      { passive: true }
    );
    msgs.addEventListener('click', (e) => {
      const b = e.target.closest('[data-approval]');
      if (!b || b.disabled) return;
      const fallback = b.dataset.yes === '1' ? 'once' : b.dataset.yes === '0' ? 'reject' : 'once';
      respondApproval(b.dataset.approval, b.dataset.decision || fallback, b);
    });
  }

  function startPolling() {
    stopPolling();
    state.polling = true;
    const loop = async () => {
      if (!state.polling || state.view !== 'chat') return;
      await tick(false);
      if (state.polling && state.view === 'chat') {
        state.pollTimer = setTimeout(loop, state.live && state.live.running ? 800 : 1500);
      }
    };
    state.pollTimer = setTimeout(loop, 300);
  }

  async function tick(force) {
    if (state.view !== 'chat' || !state.chatId) return;
    const id = state.chatId;
    try {
      const r = await api('/api/sessions/' + encodeURIComponent(id));
      if (state.view !== 'chat' || state.chatId !== id) return;
      state.current = r.session;
      state.live = r.live || null;
      state.pollErrors = 0;
      updateChat(!force);
    } catch (err) {
      state.pollErrors = (state.pollErrors || 0) + 1;
      if (state.pollErrors === 1 || state.pollErrors % 8 === 0) toast(String((err && err.message) || err));
    }
  }

  function renderMessages(session) {
    const msgs = (session && session.messages) || [];
    const out = [];
    for (const m of msgs) {
      if (!m) continue;
      if (m.role === 'user') {
        out.push(`<div class="msg user">${fmt(m.display || m.content || '')}</div>`);
      } else if (m.role === 'assistant') {
        const body = m.content ? fmt(m.content) : '';
        if (!body) continue;
        out.push(`<div class="msg assistant">${body}${m.model ? `<span class="model-tag">${escapeHtml(m.model)}</span>` : ''}</div>`);
      }
    }
    return out.join('');
  }

  function approvalCard(a) {
    let title = '⚠ طلب موافقة';
    let detail = '';
    if (a.kind === 'command') {
      title = '⚠ طلب تنفيذ أمر على الكمبيوتر';
      detail = '$ ' + (a.command || '') + (a.cwd && a.cwd !== '.' ? '\n# cwd: ' + a.cwd : '');
    } else if (a.kind === 'write') {
      title = `⚠ طلب ${a.exists ? 'إعادة كتابة' : 'إنشاء'} ملف: ${a.path || ''}`;
      detail = a.contentPreview || '';
    } else if (a.kind === 'edit') {
      title = `⚠ طلب تعديل ملف: ${a.path || ''}`;
      detail = '- ' + (a.oldString || '') + '\n+ ' + (a.newString || '');
    } else if (a.kind === 'xlsx') {
      title = `⚠ طلب ${a.exists ? 'إعادة كتابة' : 'إنشاء'} ملف Excel: ${a.path || ''}`;
      detail = a.contentPreview || '';
    } else {
      detail = JSON.stringify(a, null, 2).slice(0, 1500);
    }
    if (detail.length > 2500) detail = detail.slice(0, 2500) + '\n… (مقتطع)';
    const hint =
      a.kind === 'command'
        ? 'السماح دائماً = لن يسألك مجدداً عن أي أمر طرفية · للجلسة = حتى إغلاق التطبيق · رفض دائماً = منع هذا الأمر لاحقاً'
        : 'السماح دائماً = لن يسألك مجدداً عن أي كتابة أو تعديل ملفات · للجلسة = حتى إغلاق التطبيق · رفض دائماً = منع تعديل هذا الملف لاحقاً';
    const id = escapeHtml(a.id);
    return `<div class="approval-card">
      <div class="ap-title">${escapeHtml(title)}</div>
      <div class="ap-detail">${escapeHtml(detail)}</div>
      <div class="ap-hint">${escapeHtml(hint)}</div>
      <div class="ap-actions">
        <button class="btn-approve" type="button" data-approval="${id}" data-decision="once">موافقة مرة واحدة</button>
        <button class="btn-always" type="button" data-approval="${id}" data-decision="always">السماح دائماً</button>
        <button class="btn-session" type="button" data-approval="${id}" data-decision="session">السماح للجلسة</button>
        <button class="btn-reject" type="button" data-approval="${id}" data-decision="reject">رفض</button>
        <button class="btn-deny" type="button" data-approval="${id}" data-decision="deny">رفض دائماً</button>
      </div>
    </div>`;
  }

  function renderLive(live) {
    if (!live) return '';
    const parts = [];
    for (const n of live.notices || []) parts.push(`<div class="notice">${escapeHtml(n)}</div>`);
    for (const t of live.tools || []) {
      parts.push(`<div class="tool-line ${t.status === 'done' ? 'done' : ''}"><span class="dot"></span><span>${escapeHtml(toolLabel(t.name))}${
        t.status === 'done' ? ' — تم' : '…'
      }</span></div>`);
    }
    for (const s of live.steps || []) {
      if (s && s.role === 'assistant' && s.content) {
        parts.push(`<div class="msg assistant">${fmt(s.content)}${s.model ? `<span class="model-tag">${escapeHtml(s.model)}</span>` : ''}</div>`);
      }
    }
    if (live.reasoning) parts.push(`<div class="reasoning">${escapeHtml(live.reasoning.slice(-800))}</div>`);
    if (live.text) parts.push(`<div class="bubble-live cursor-blink">${fmt(live.text)}</div>`);
    if (live.approval) parts.push(approvalCard(live.approval));
    for (const e of live.errors || []) parts.push(`<div class="live-err">${escapeHtml(e)}</div>`);
    if (live.running && !live.text && !live.approval) {
      parts.push(`<div class="typing">${live.activeModel && live.activeModel.name ? escapeHtml(live.activeModel.name) + ' يعمل' : 'جارٍ التفكير'}…</div>`);
    }
    return parts.join('');
  }

  function updateChat(skipIfSame) {
    if (state.view !== 'chat' || !state.chatId) return;
    const session = state.current;
    const live = state.live;
    const running = Boolean(live && live.running);
    const titleEl = document.getElementById('chat-title');
    const modelEl = document.getElementById('chat-model');
    if (titleEl && session) {
      titleEl.firstChild.nodeValue = session.title || 'جلسة جديدة';
    }
    if (modelEl) {
      let modelName = '';
      if (live && live.running && live.activeModel && live.activeModel.name) {
        modelName = String(live.activeModel.name).replace(/^[^:]+::/, '');
      } else if (state.modelKey) {
        modelName = modelDisplay(state.modelKey);
      } else if (live && live.activeModel && live.activeModel.name) {
        modelName = String(live.activeModel.name).replace(/^[^:]+::/, '');
      } else if (session && session.model) {
        modelName = modelDisplay(session.model);
      }
      modelEl.textContent = modelName || 'تلقائي';
      modelEl.classList.toggle('selected', Boolean(state.modelKey));
    }
    const msgsEl = document.getElementById('msgs');
    const liveEl = document.getElementById('live');
    if (!msgsEl || !liveEl) return;
    const sig = JSON.stringify([session ? session.messages : null, live]);
    if (skipIfSame && sig === state.lastSig) {
      updateComposer(running);
      return;
    }
    state.lastSig = sig;
    const msgsHtml = renderMessages(session);
    const liveHtml = renderLive(live);
    const nearBottom = !state.userScrolled || nearChatBottom(msgsEl);
    const prevScrollTop = msgsEl.scrollTop;
    msgsEl.innerHTML =
      msgsHtml + (liveHtml ? `<div class="live" style="padding:0">${liveHtml}</div>` : '') || '<div class="empty">اكتب مهمتك وسينفّذها Hero على كمبيوترك.</div>';
    liveEl.innerHTML = '';
    msgsEl.scrollTop = nearBottom ? msgsEl.scrollHeight : prevScrollTop;
    updateComposer(running);
  }

  function updateComposer(running) {
    const btn = document.getElementById('btn-send');
    const input = document.getElementById('input');
    if (!btn || !input) return;
    if (running || (state.live && state.live.running)) {
      btn.classList.add('stop');
      btn.textContent = '■';
      btn.title = 'إيقاف';
      btn.disabled = false;
      input.disabled = false;
    } else {
      btn.classList.remove('stop');
      btn.textContent = '➤';
      btn.title = 'إرسال';
      btn.disabled = state.sending || !input.value.trim();
      input.disabled = false;
    }
  }

  async function onSendOrStop() {
    const input = document.getElementById('input');
    const wasFocused = sendPressedWithInput || state.inputFocused || document.activeElement === input;
    sendPressedWithInput = false;
    const restoreInput = () => {
      if (!wasFocused || !input) return;
      requestAnimationFrame(() => {
        try {
          input.focus({ preventScroll: true });
        } catch (e) {
          input.focus();
        }
        handleViewportChange();
      });
    };
    const live = state.live;
    if (live && live.running) {
      try {
        await api('/api/sessions/' + encodeURIComponent(state.chatId) + '/stop', { method: 'POST', body: {} });
        toast('جارٍ إيقاف الطلب…');
        restoreInput();
        setTimeout(() => tick(false), 600);
      } catch (err) {
        toast(String((err && err.message) || err));
      }
      return;
    }
    const text = (input && input.value.trim()) || '';
    if (!text || state.sending) return;
    if (!state.chatId) return;
    state.sending = true;
    state.userScrolled = false;
    updateComposer(false);
    try {
      const body = state.modelKey ? { text, modelKey: state.modelKey, autoRoute: false } : { text, autoRoute: true };
      await api('/api/sessions/' + encodeURIComponent(state.chatId) + '/chat', { method: 'POST', body });
      input.value = '';
      input.style.height = 'auto';
      state.sending = false;
      state.lastSig = '';
      // إظهار رسالة المستخدم فوراً حتى قبل وصول الرد
      if (state.current) {
        state.current.messages = (state.current.messages || []).concat([{ role: 'user', content: text, display: text }]);
        if (!state.current.title || state.current.title === 'جلسة جديدة') state.current.title = text.slice(0, 46);
      }
      updateChat(true);
      tick(false);
      restoreInput();
      if (state.polling) {
        clearTimeout(state.pollTimer);
        state.pollTimer = setTimeout(async function loop() {
          if (!state.polling || state.view !== 'chat') return;
          await tick(false);
          if (state.polling && state.view === 'chat') state.pollTimer = setTimeout(loop, state.live && state.live.running ? 800 : 1500);
        }, 350);
      }
    } catch (err) {
      state.sending = false;
      updateComposer(false);
      toast(String((err && err.message) || err));
      if (state.current) {
        // إزالة الرسالة المتفائلة إن فشل الإرسال
      }
    }
  }

  async function respondApproval(approvalId, decision, btnEl) {
    const card = btnEl.closest('.approval-card');
    if (card) card.querySelectorAll('button').forEach((b) => (b.disabled = true));
    try {
      await api('/api/sessions/' + encodeURIComponent(state.chatId) + '/approval', {
        method: 'POST',
        body: { approvalId, decision },
      });
      const msg =
        decision === 'always'
          ? 'تمت الموافقة دائماً'
          : decision === 'session'
            ? 'تمت الموافقة لهذه الجلسة'
            : decision === 'deny'
              ? 'تم الرفض دائماً'
              : decision === 'reject'
                ? 'تم الرفض'
                : 'تمت الموافقة';
      toast(msg);
    } catch (err) {
      toast(String((err && err.message) || err));
    }
    state.lastSig = '';
    tick(false);
  }

  /* ------------------------------ البدء ------------------------------ */

  window.addEventListener('popstate', () => {
    if (state.view === 'chat') goList(false);
  });

  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', handleViewportChange);
    window.visualViewport.addEventListener('scroll', handleViewportChange);
  }
  window.addEventListener('resize', handleViewportChange);
  window.addEventListener('orientationchange', handleViewportChange);
  window.addEventListener(
    'scroll',
    () => {
      if (window.scrollX || window.scrollY) window.scrollTo(0, 0);
    },
    { passive: true }
  );
  document.addEventListener('focusin', () => {
    if (state.view !== 'chat') return;
    setTimeout(handleViewportChange, 60);
    setTimeout(handleViewportChange, 280);
  });
  syncViewport();

  (async function init() {
    history.replaceState({ view: 'list' }, '');
    if (!state.token) {
      const bs = bridgeGetSession();
      if (bs && bs.token) {
        state.token = bs.token;
        state.username = bs.username || '';
        localStorage.setItem(TOKEN_KEY, state.token);
        localStorage.setItem(USER_KEY, state.username);
      }
    }
    if (state.token) {
      await goList(false);
      return;
    }
    if (hasGoogleToken()) {
      const err = await exchangeGoogleToken();
      if (!err) {
        await goList(false);
        return;
      }
      showLogin(err);
      return;
    }
    showLogin('');
  })();
})();
