const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { writeWorkbook, readWorkbook, normalizeSheets } = require('./xlsx');
const { isDocx, extractDocxText } = require('./docx');
const { isPdf, extractPdfBuffer } = require('./pdf');

const IGNORE_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  '.next',
  '.nuxt',
  '.output',
  '.cache',
  '.turbo',
  '.svelte-kit',
  'coverage',
  '__pycache__',
  '.venv',
  'venv',
  '.idea',
  '.vscode',
  'target',
  'Pods',
  '.dart_tool',
]);

const MAX_READ_BYTES = 2 * 1024 * 1024;
const MAX_OUTPUT = 120000;

// جدول فك ترميز صفحة الكونسول العربية (CP720) عندما يتجاهل cmd.exe في Windows تحويل chcp 65001 لمخرجاته المدمجة
const CP720 = [128, 129, 233, 226, 132, 224, 134, 231, 234, 235, 232, 239, 238, 141, 142, 143, 144, 1617, 1618, 244, 164, 1600, 251, 249, 1569, 1570, 1571, 1572, 163, 1573, 1574, 1575, 1576, 1577, 1578, 1579, 1580, 1581, 1582, 1583, 1584, 1585, 1586, 1587, 1588, 1589, 171, 187, 9617, 9618, 9619, 9474, 9508, 9569, 9570, 9558, 9557, 9571, 9553, 9559, 9565, 9564, 9563, 9488, 9492, 9524, 9516, 9500, 9472, 9532, 9566, 9567, 9562, 9556, 9577, 9574, 9568, 9552, 9580, 9575, 9576, 9572, 9573, 9561, 9560, 9554, 9555, 9579, 9578, 9496, 9484, 9608, 9604, 9612, 9616, 9600, 1590, 1591, 1592, 1593, 1594, 1601, 181, 1602, 1603, 1604, 1605, 1606, 1607, 1608, 1609, 1610, 8801, 1611, 1612, 1613, 1614, 1615, 1616, 8776, 176, 8729, 183, 8730, 8319, 178, 9632, 160];

function decodeConsole(buf) {
  if (!buf || !buf.length) return '';
  const utf8 = buf.toString('utf8');
  if (!utf8.includes('\uFFFD')) return utf8;
  let out = '';
  for (const b of buf) out += b < 128 ? String.fromCharCode(b) : String.fromCharCode(CP720[b - 128] || 63);
  return out;
}

const TOOL_DEFS = [
  {
    type: 'function',
    function: {
      name: 'list_files',
      description:
        'List files and directories as a tree. Use it to explore the workspace or any folder the user points to (absolute path allowed).',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Directory path: relative to the workspace, or an absolute path (e.g. C:\Users\me\Desktop\projects) the user gave. Default "."' },
          depth: { type: 'integer', description: 'How many directory levels to recurse (1-5, default 2)' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_file',
      description:
        'Read a text file, a Word document (.docx/.docm) or a PDF (.pdf). Word files are converted to text/markdown tables and PDF files are extracted to text with table rows/cells preserved (cells separated by " | "). Output lines are prefixed with line numbers like "00012| ". Accepts paths relative to the workspace or any absolute path the user gave. Use offset and limit for large files.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'File path: relative to the workspace or an absolute path the user gave' },
          offset: { type: 'integer', description: 'First line to read (1-based, default 1)' },
          limit: { type: 'integer', description: 'Maximum number of lines to return (default 300, max 500)' },
        },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'write_file',
      description:
        'Create a new file or completely overwrite an existing file. Accepts paths relative to the workspace or any absolute path the user gave. Requires user approval. Prefer edit_file for small changes.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'File path: relative to the workspace or an absolute path the user gave' },
          content: { type: 'string', description: 'Full file content to write' },
        },
        required: ['path', 'content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'edit_file',
      description:
        'Replace an exact text snippet inside an existing file (workspace-relative or absolute path). old_string must match the file content exactly (including indentation). Requires user approval.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'File path: relative to the workspace or an absolute path the user gave' },
          old_string: { type: 'string', description: 'Exact text to find in the file' },
          new_string: { type: 'string', description: 'Replacement text' },
          replace_all: { type: 'boolean', description: 'Replace every occurrence (default false)' },
        },
        required: ['path', 'old_string', 'new_string'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'run_command',
      description:
        'Run a shell command (in the workspace folder, or in cwd) and return stdout, stderr and the exit code. Always requires user approval.',
      parameters: {
        type: 'object',
        properties: {
          command: { type: 'string', description: 'Shell command to execute' },
          cwd: { type: 'string', description: 'Working directory: relative to the workspace or an absolute path (default workspace root)' },
          timeout_ms: { type: 'integer', description: 'Timeout in milliseconds (default 60000, max 300000)' },
        },
        required: ['command'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'grep_search',
      description: 'Search for a regular expression in text files inside the workspace or any folder/file the user points to (absolute path allowed). Returns "path:line: text" matches.',
      parameters: {
        type: 'object',
        properties: {
          pattern: { type: 'string', description: 'Regular expression (case-insensitive)' },
          path: { type: 'string', description: 'Directory or file to search in: relative to the workspace or an absolute path (default ".")' },
          max_results: { type: 'integer', description: 'Maximum number of matches (default 60, max 200)' },
        },
        required: ['pattern'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'write_xlsx',
      description:
        'Create a real Excel (.xlsx) workbook (in the workspace or at an absolute path the user gave) from structured rows. Use it whenever the user wants data as an Excel file (invoices, receipts, tables, lists, reports, PDF statements, data extracted from images or handwriting). Supports multi-sheet workbooks via the sheets parameter. The file opens in Microsoft Excel / LibreOffice / Google Sheets. Requires user approval. Arabic sheets are right-to-left by default.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: '.xlsx file path: relative to the workspace (e.g. "invoices/invoice.xlsx") or an absolute path the user gave (extension added if missing)' },
          sheet_name: { type: 'string', description: 'Sheet name for single-sheet output (default "البيانات")' },
          headers: { type: 'array', items: { type: 'string' }, description: 'Header row: column names in order, exactly as the user requested' },
          rows: {
            type: 'array',
            description: 'Data rows: each row is an array of cell values aligned with headers, or an object keyed by header names. Numbers stay numeric in Excel.',
          },
          sheets: {
            type: 'array',
            description: 'Optional multi-sheet form: array of objects { name, headers, rows, widths, rtl }. Overrides sheet_name/headers/rows.',
          },
          widths: { type: 'array', items: { type: 'number' }, description: 'Optional column widths (characters)' },
          rtl: { type: 'boolean', description: 'Right-to-left sheet layout (default true)' },
        },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_xlsx',
      description:
        'Read an existing Excel (.xlsx) workbook and return its sheets with their rows as text (tab-separated, with row numbers). Use it to inspect, extract or merge existing Excel files before creating the result with write_xlsx. Read-only, no approval needed. Accepts paths relative to the workspace or any absolute path the user gave.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: '.xlsx file path: relative to the workspace or an absolute path the user gave (e.g. H:\folder\file.xlsx)' },
          sheet: { type: 'string', description: 'Optional sheet name to read only that sheet (default: all sheets)' },
          max_rows: { type: 'integer', description: 'Maximum rows per sheet to return (default 200, max 1000)' },
        },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'remember',
      description:
        "Save a durable fact into the project memory file HERO.md so future requests remember it. Use it when the user states a lasting preference or rule ('always…', 'from now on…', 'never…', 'don\'t forget…', 'remember…'), corrects a mistake you made, or when a multi-step approach succeeded and is worth reusing. Appends one bullet to HERO.md in the workspace; the user can edit that file. Do not use it for one-off task details or secrets.",
      parameters: {
        type: 'object',
        properties: {
          text: { type: 'string', description: 'One short self-contained sentence (user language). If omitted, returns the current memory.' },
          section: {
            type: 'string',
            enum: ['facts', 'prefs', 'playbook', 'mistakes'],
            description: 'facts = project facts, prefs = user preferences/style, playbook = reusable proven procedure, mistakes = pitfalls to avoid',
          },
          note: { type: 'string', description: 'Optional short reason or context (e.g. which task it came from)' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'recall',
      description:
        'Search past chat sessions and the project memory for a keyword/phrase. Use when the user refers to earlier work ("like we did before", "what was the invoice total", "the fix we made") or when you need context that is not in the current chat. Read-only.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Word or phrase to search for (Arabic or English)' },
          limit: { type: 'integer', description: 'Maximum snippets (default 6, max 12)' },
        },
        required: ['query'],
      },
    },
  },
];

function toPosix(p) {
  return p.split(path.sep).join('/');
}

function expandPath(p) {
  const raw = String(p === undefined || p === null || p === '' ? '.' : p);
  if (raw === '~') return os.homedir();
  if (raw.startsWith('~/') || raw.startsWith('~\\')) return path.join(os.homedir(), raw.slice(2));
  return raw;
}

function resolvePath(workspace, p) {
  const raw = expandPath(p);
  if (path.isAbsolute(raw)) return path.resolve(raw);
  if (!workspace) {
    throw new Error('لم يتم اختيار مجلد مشروع. اطلب من المستخدم اختيار مجلد المشروع من واجهة التطبيق أولاً.');
  }
  return path.resolve(workspace, raw);
}

function relOf(workspace, target) {
  if (!workspace) return toPosix(path.resolve(target));
  const root = path.resolve(workspace);
  const abs = path.resolve(target);
  const rel = path.relative(root, abs);
  if (!rel) return '.';
  if (rel.startsWith('..') || path.isAbsolute(rel)) return abs;
  return toPosix(rel);
}

function defaultOutputDir() {
  let base;
  try {
    base = require('electron').app.getPath('documents');
  } catch {
    base = path.join(os.homedir(), 'Documents');
  }
  const dir = path.join(base, 'Hero Code');
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch {
    /* تجاهل */
  }
  return dir;
}

async function listFiles(workspace, relPath, depthArg) {
  const start = resolvePath(workspace, relPath || '.');
  const st = await fsp.stat(start);
  if (!st.isDirectory()) throw new Error('المسار ليس مجلداً');
  const maxDepth = Math.min(5, Math.max(1, parseInt(depthArg, 10) || 2));
  const out = [];
  const MAX = 400;
  async function walk(dir, level, prefix) {
    if (out.length >= MAX) return;
    let entries;
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name));
    for (const e of entries) {
      if (out.length >= MAX) {
        out.push('… (تم الوصول إلى الحد الأقصى للعرض)');
        return;
      }
      if (e.isDirectory() && (IGNORE_DIRS.has(e.name) || e.name.startsWith('.'))) continue;
      const rel = prefix ? `${prefix}/${e.name}` : e.name;
      if (e.isDirectory()) {
        out.push(`${rel}/`);
        if (level < maxDepth) await walk(path.join(dir, e.name), level + 1, rel);
      } else {
        out.push(rel);
      }
    }
  }
  await walk(start, 1, '');
  return out.join('\n') || '(المجلد فارغ)';
}

async function readFile(workspace, args) {
  const target = resolvePath(workspace, args.path);
  const st = await fsp.stat(target);
  if (st.isDirectory()) throw new Error('المسار مجلد وليس ملفاً. استخدم list_files لعرض المحتويات.');
  const docx = isDocx(target);
  const pdf = isPdf(target);
  if (st.size > (docx || pdf ? 60 * 1024 * 1024 : MAX_READ_BYTES)) throw new Error('الملف كبير جداً. استخدم grep_search أو run_command.');
  let text;
  if (docx) text = extractDocxText(await fsp.readFile(target));
  else if (pdf) {
    const res = await extractPdfBuffer(await fsp.readFile(target), { maxChars: 400000 });
    if (res.empty) throw new Error('ملف PDF بلا نص قابل للاستخراج (قد يكون صفحات ممسوحة) — اطلب من المستخدم صوراً للصفحات لقراءتها بالرؤية.');
    text = res.text;
  } else text = await fsp.readFile(target, 'utf8');
  const lines = text.split(/\r?\n/);
  const offset = Math.max(1, parseInt(args.offset, 10) || 1);
  const limit = Math.min(500, Math.max(1, parseInt(args.limit, 10) || 300));
  const slice = lines.slice(offset - 1, offset - 1 + limit);
  const numbered = slice.map((l, i) => `${String(offset + i).padStart(5, '0')}| ${l}`).join('\n');
  let footer = '';
  if (offset > 1 || offset - 1 + limit < lines.length) {
    footer = `\n… (الملف يحتوي ${lines.length} سطراً إجمالاً؛ اعرض المزيد عبر offset/limit)`;
  }
  return numbered + footer;
}

async function writeFile(workspace, args, ctx) {
  if (typeof args.path !== 'string' || typeof args.content !== 'string') {
    throw new Error('write_file يتطلب path و content');
  }
  const target = resolvePath(workspace, args.path);
  const rel = relOf(workspace, target);
  const exists = fs.existsSync(target);
  if (!ctx.settings.autoApproveEdits) {
    const ok = await ctx.askApproval(ctx.toolCallId, {
      kind: 'write',
      path: rel,
      exists,
      contentPreview: args.content.slice(0, 8000),
      contentLength: args.content.length,
    });
    if (!ok) return 'REJECTED: رفض المستخدم كتابة الملف. لا تعد المحاولة؛ اقترح بديلاً أو اسأل المستخدم.';
  }
  await fsp.mkdir(path.dirname(target), { recursive: true });
  await fsp.writeFile(target, args.content, 'utf8');
  const lines = args.content.split('\n').length;
  return `تمت كتابة الملف ${rel} (${args.content.length} حرف، ${lines} سطر).${exists ? '' : ' (ملف جديد)'}`;
}

async function editFile(workspace, args, ctx) {
  const { path: p, old_string: oldStr, new_string: newStr, replace_all: replaceAll } = args;
  if (typeof p !== 'string' || typeof oldStr !== 'string' || typeof newStr !== 'string') {
    throw new Error('edit_file يتطلب path و old_string و new_string');
  }
  if (!oldStr) throw new Error('old_string لا يمكن أن يكون فارغاً');
  if (oldStr === newStr) throw new Error('old_string و new_string متطابقان؛ لا يوجد تغيير.');
  const target = resolvePath(workspace, p);
  const rel = relOf(workspace, target);
  let content;
  try {
    content = await fsp.readFile(target, 'utf8');
  } catch {
    throw new Error(`تعذّر قراءة الملف ${rel}. تأكد من وجوده عبر list_files.`);
  }
  const parts = content.split(oldStr);
  const count = parts.length - 1;
  if (count === 0) {
    throw new Error(
      `لم يتم العثور على النص المطلوب في ${rel}. اقرأ الملف أولاً عبر read_file وتأكد من التطابق التام بما فيه المسافات البادئة والأسطر.`
    );
  }
  if (count > 1 && !replaceAll) {
    throw new Error(
      `النص المطلوب يظهر ${count} مرات في ${rel}. أضف سياقاً أكثر لتمييز الموضع، أو اضبط replace_all=true لاستبدالها كلها.`
    );
  }
  if (!ctx.settings.autoApproveEdits) {
    const ok = await ctx.askApproval(ctx.toolCallId, {
      kind: 'edit',
      path: rel,
      oldString: oldStr.slice(0, 3000),
      newString: newStr.slice(0, 3000),
      replaceAll: Boolean(replaceAll),
      occurrences: count,
    });
    if (!ok) return 'REJECTED: رفض المستخدم تعديل الملف. لا تعد المحاولة؛ اقترح بديلاً أو اسأل المستخدم.';
  }
  const next = replaceAll ? parts.join(newStr) : content.replace(oldStr, newStr);
  await fsp.writeFile(target, next, 'utf8');
  return `تم تعديل ${rel} (${replaceAll ? count : 1} استبدال).`;
}

function killTree(child) {
  if (!child || child.killed) return;
  try {
    if (process.platform === 'win32' && child.pid) {
      spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
    } else {
      child.kill('SIGKILL');
    }
  } catch {
    try {
      child.kill();
    } catch {
      /* ignore */
    }
  }
}

function runCommand(workspace, args, ctx) {
  if (!args.command || typeof args.command !== 'string') return Promise.reject(new Error('run_command يتطلب command'));
  const cwd = args.cwd ? resolvePath(workspace, args.cwd) : workspace ? path.resolve(workspace) : os.homedir();
  const relCwd = relOf(workspace, cwd);
  const timeoutMs = Math.min(300000, Math.max(1000, parseInt(args.timeout_ms, 10) || 60000));
  return ctx
    .askApproval(ctx.toolCallId, { kind: 'command', command: args.command, cwd: relCwd })
    .then((approved) => {
      if (!approved) return 'REJECTED: رفض المستخدم تنفيذ الأمر. لا تعد المحاولة؛ اقترح بديلاً أو اسأل المستخدم.';
      return new Promise((resolve) => {
        const outChunks = [];
        const errChunks = [];
        let outBytes = 0;
        let errBytes = 0;
        let timedOut = false;
        let settled = false;
        const isWin = process.platform === 'win32';
        const spawnOpts = {
          cwd,
          windowsHide: true,
          env: { ...process.env, CI: '1', FORCE_COLOR: '0', NO_COLOR: '1', PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
        };
        let tmpFile = null;
        let child = null;
        // أوامر متعددة الأسطر لا تعمل عبر shell:true في cmd.exe — نكتبها كملف مؤقت
        if (isWin && /[\r\n]/.test(args.command)) {
          const tmpBase = `hero-cmd-${process.pid}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
          const inline = args.command.match(/^\s*(py|python3?|node)(?:\.exe)?\s+-([ce])\s+"([\s\S]*)"\s*$/i);
          try {
            if (inline) {
              const bin = inline[1].toLowerCase();
              const code = inline[3].replace(/\\"/g, '"');
              tmpFile = path.join(os.tmpdir(), `${tmpBase}${bin === 'node' ? '.js' : '.py'}`);
              fs.writeFileSync(tmpFile, code, 'utf8');
              child = spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', inline[1], tmpFile], { ...spawnOpts, shell: false });
            } else {
              tmpFile = path.join(os.tmpdir(), `${tmpBase}.cmd`);
              fs.writeFileSync(tmpFile, `@echo off\r\nchcp 65001>nul\r\n${args.command}\r\n`, 'utf8');
              child = spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', tmpFile], { ...spawnOpts, shell: false });
            }
          } catch {
            tmpFile = null;
            child = null;
          }
        }
        if (!child) {
          const shellCmd = isWin ? `chcp 65001>nul & ${args.command}` : args.command;
          child = spawn(shellCmd, { ...spawnOpts, shell: true });
        }
        const finish = (code, signal) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (tmpFile) {
            try {
              fs.unlinkSync(tmpFile);
            } catch {
              /* ignore */
            }
          }
          if (ctx.signal) ctx.signal.removeEventListener('abort', onAbort);
          const stdout = decodeConsole(Buffer.concat(outChunks));
          const stderr = decodeConsole(Buffer.concat(errChunks));
          const trim = (s) => (s.length > MAX_OUTPUT ? s.slice(0, MAX_OUTPUT) + '\n… (تم اقتصاص المخرجات)' : s);
          resolve(
            `exit_code: ${code === null || code === undefined ? (timedOut ? 'timeout' : signal || 'unknown') : code}${
              timedOut ? ' (انتهت المهلة)' : ''
            }\n--- stdout ---\n${trim(stdout) || '(فارغ)'}\n--- stderr ---\n${trim(stderr) || '(فارغ)'}`
          );
        };
        const timer = setTimeout(() => {
          timedOut = true;
          killTree(child);
        }, timeoutMs);
        const onAbort = () => {
          killTree(child);
          finish(null, 'aborted');
        };
        if (ctx.signal) {
          if (ctx.signal.aborted) return onAbort();
          ctx.signal.addEventListener('abort', onAbort, { once: true });
        }
        child.stdout.on('data', (d) => {
          if (outBytes < MAX_OUTPUT * 4) {
            outChunks.push(d);
            outBytes += d.length;
          }
        });
        child.stderr.on('data', (d) => {
          if (errBytes < MAX_OUTPUT * 4) {
            errChunks.push(d);
            errBytes += d.length;
          }
        });
        child.on('error', (err) => {
          errChunks.push(Buffer.from(`\n${err.message}`, 'utf8'));
          finish(1, null);
        });
        child.on('close', (code, signal) => finish(code, signal));
      });
    });
}

async function grepSearch(workspace, args) {
  if (!args.pattern) throw new Error('grep_search يتطلب pattern');
  let re;
  try {
    re = new RegExp(args.pattern, 'i');
  } catch {
    re = new RegExp(args.pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
  }
  const start = resolvePath(workspace, args.path || '.');
  const maxResults = Math.min(200, Math.max(1, parseInt(args.max_results, 10) || 60));
  const results = [];
  let scanned = 0;
  let truncated = false;

  async function scanFile(file) {
    if (results.length >= maxResults || scanned > 4000) {
      truncated = true;
      return;
    }
    scanned++;
    let st;
    try {
      st = await fsp.stat(file);
    } catch {
      return;
    }
    if (!st.isFile() || st.size > 1024 * 1024) return;
    let text;
    try {
      text = await fsp.readFile(file, 'utf8');
    } catch {
      return;
    }
    if (text.includes('\u0000')) return;
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      if (re.test(lines[i])) {
        results.push(`${relOf(workspace, file)}:${i + 1}: ${lines[i].trim().slice(0, 240)}`);
        if (results.length >= maxResults) {
          truncated = true;
          return;
        }
      }
    }
  }

  async function walk(dir) {
    if (results.length >= maxResults || scanned > 4000) return;
    let entries;
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (results.length >= maxResults) return;
      if (e.isDirectory()) {
        if (IGNORE_DIRS.has(e.name) || e.name.startsWith('.')) continue;
        await walk(path.join(dir, e.name));
      } else if (e.isFile()) {
        await scanFile(path.join(dir, e.name));
      }
    }
  }

  const st = await fsp.stat(start);
  if (st.isDirectory()) await walk(start);
  else await scanFile(start);

  if (!results.length) return '(لا توجد نتائج)';
  return results.join('\n') + (truncated ? '\n… (تم اقتصاص النتائج)' : '');
}

function xlsxPreview(normalized) {
  const lines = [];
  for (const s of normalized) {
    const cols = Math.max(s.headers.length, ...s.rows.map((r) => (Array.isArray(r) ? r.length : 0)), 0);
    lines.push(`الورقة «${s.name}» — ${cols} عمود × ${s.rows.length} صف`);
    if (s.headers.length) lines.push(s.headers.join(' | '));
    for (const r of s.rows.slice(0, 8)) lines.push((Array.isArray(r) ? r : []).map((v) => String(v ?? '')).join(' | '));
    if (s.rows.length > 8) lines.push(`… (${s.rows.length - 8} صف آخر)`);
    lines.push('');
  }
  return lines.join('\n').trim().slice(0, 8000);
}

async function writeXlsx(workspace, args, ctx) {
  if (typeof args.path !== 'string' || !args.path.trim()) throw new Error('write_xlsx يتطلب path');
  let relPath = args.path.trim();
  if (!/\.xlsx$/i.test(relPath)) relPath += '.xlsx';
  const target = resolvePath(workspace, relPath);
  const rel = relOf(workspace, target);
  const rawSheets =
    Array.isArray(args.sheets) && args.sheets.length
      ? args.sheets
      : [{ name: args.sheet_name || args.name || 'البيانات', headers: args.headers, rows: args.rows, widths: args.widths, rtl: args.rtl }];
  const normalized = normalizeSheets(rawSheets);
  const hasData = normalized.some((s) => s.headers.length || s.rows.length);
  if (!hasData) throw new Error('لا توجد بيانات لإنشاء ملف Excel — مرّر headers و rows (أو sheets)');
  const exists = fs.existsSync(target);
  if (!ctx.settings.autoApproveEdits) {
    const preview = xlsxPreview(normalized);
    const ok = await ctx.askApproval(ctx.toolCallId, {
      kind: 'xlsx',
      path: rel,
      exists,
      contentPreview: preview,
      contentLength: preview.length,
    });
    if (!ok) return 'REJECTED: رفض المستخدم إنشاء ملف Excel. لا تعد المحاولة؛ اقترح بديلاً أو اسأل المستخدم.';
  }
  await fsp.mkdir(path.dirname(target), { recursive: true });
  const info = writeWorkbook(target, normalized);
  const parts = info.sheets.map((s) => `«${s.name}»: ${s.dataRows} صف × ${s.cols} عمود`).join('، ');
  const truncated = info.sheets.some((s) => s.truncated) ? ' (تم اقتصاص بعض الصفوف الزائدة عن الحد)' : '';
  return `تم إنشاء ملف Excel: ${rel} (${parts}).${truncated}`;
}

async function readXlsx(workspace, args) {
  if (typeof args.path !== 'string' || !args.path.trim()) throw new Error('read_xlsx يتطلب path');
  const target = resolvePath(workspace, args.path.trim());
  let st;
  try {
    st = await fsp.stat(target);
  } catch {
    throw new Error(`الملف غير موجود: ${target}`);
  }
  if (!st.isFile()) throw new Error('المسار مجلد وليس ملف Excel');
  if (st.size > 80 * 1024 * 1024) throw new Error('ملف Excel كبير جداً (أكثر من 80MB)');
  const maxRows = Math.min(1000, Math.max(1, parseInt(args.max_rows, 10) || 200));
  const wb = readWorkbook(target, { maxRows: maxRows + 1, maxCols: 100 });
  if (!wb.sheets.length) return 'لا توجد أوراق في الملف.';
  let want = null;
  if (args.sheet) {
    const q = String(args.sheet).trim().toLowerCase();
    want = wb.sheets.find((x) => x.name.trim().toLowerCase() === q) || null;
    if (!want) {
      throw new Error(`الورقة «${args.sheet}» غير موجودة. الأوراق المتاحة: ${wb.sheets.map((x) => x.name).join('، ')}`);
    }
  }
  const list = want ? [want] : wb.sheets;
  const parts = [];
  let used = 0;
  const LIMIT = 60000;
  for (const sh of list) {
    const rows = sh.rows;
    const colCount = rows.reduce((m, r) => Math.max(m, r.length), 0);
    const shown = rows.slice(0, maxRows).filter((r) => r.some((v) => String(v ?? '').trim() !== ''));
    let block = '\n=== الورقة «' + sh.name + '» — ' + rows.length + ' صف × ' + colCount + ' عمود ===\n';
    for (let i = 0; i < shown.length; i++) {
      const cells = shown[i].map((v) => String(v ?? '').replace(/[\t\r\n]+/g, ' '));
      const line = i + 1 + '\t' + cells.join('\t');
      if (used + block.length + line.length > LIMIT) {
        block += '… (تم اقتصاص المخرجات — استخدم max_rows أو sheet لقراءة جزء محدد)\n';
        used = LIMIT + 1;
        break;
      }
      block += line + '\n';
    }
    if (rows.length > maxRows) block += `… (${rows.length - maxRows} صف إضافي لم يُعرض؛ ارفع max_rows أو اقرأ ورقة محددة)\n`;
    parts.push(block);
    used += block.length;
    if (used > LIMIT) {
      parts.push('… (باقي الأوراق لم تُعرض بسبب حجم المخرجات — استخدم sheet لاختيار ورقة)\n');
      break;
    }
  }
  return `الملف: ${target}` + parts.join('');
}

async function rememberTool(workspace, args) {
  const mem = require('./memory');
  const text = typeof args.text === 'string' ? args.text.trim() : '';
  if (!text) {
    const cur = await mem.readMemory(workspace);
    const lines = Object.entries(cur.sections)
      .filter(([, items]) => items.length)
      .map(([k, items]) => `${mem.SECTIONS[k].title}:\n${items.map((b) => ` - ${b}`).join('\n')}`);
    return lines.length
      ? `ذاكرة ${mem.MEMORY_FILE} الحالية:\n${lines.join('\n')}`
      : `لا توجد معلومات محفوظة بعد في ${mem.MEMORY_FILE}.`;
  }
  const res = await mem.appendMemory(workspace, { section: args.section, text, note: args.note });
  if (!res.added) return `المعلومة محفوظة مسبقاً في ${mem.MEMORY_FILE} — لم يُضف شيء.`;
  return `تم حفظ المعلومة في ${mem.MEMORY_FILE} (قسم ${mem.SECTIONS[res.section].title}).`;
}

async function recallTool(workspace, args) {
  const mem = require('./memory');
  const query = String(args.query || '').trim();
  if (!query) throw new Error('recall يتطلب query');
  const limit = Math.min(12, Math.max(1, Number(args.limit) || 6));
  const hits = await mem.searchSessions(query, { limit });
  const local = mem.readMemorySync(workspace, 1200);
  const inMemory = local && local.toLowerCase().includes(query.toLowerCase()) ? `\n\n${mem.MEMORY_FILE}:\n${local}` : '';
  if (!hits.length && !inMemory.trim()) return `لا توجد نتائج لـ«${query}» في الجلسات المحفوظة ولا في ${mem.MEMORY_FILE}.`;
  return `نتائج البحث عن «${query}»:\n${mem.formatHits(hits)}${inMemory}`;
}

async function executeTool(name, rawArgs, ctx) {
  let args;
  try {
    args = typeof rawArgs === 'string' ? (rawArgs.trim() ? JSON.parse(rawArgs) : {}) : rawArgs || {};
  } catch {
    return `ERROR: تعذّر تحليل معاملات الأداة (JSON غير صالح): ${String(rawArgs).slice(0, 200)}`;
  }
  try {
    const ws = ctx.workspace;
    switch (name) {
      case 'list_files':
        return await listFiles(ws, args.path, args.depth);
      case 'read_file':
        return await readFile(ws, args);
      case 'write_file':
        return await writeFile(ws, args, ctx);
      case 'edit_file':
        return await editFile(ws, args, ctx);
      case 'run_command':
        return await runCommand(ws, args, ctx);
      case 'grep_search':
        return await grepSearch(ws, args);
      case 'write_xlsx':
        return await writeXlsx(ws, args, ctx);
      case 'read_xlsx':
        return await readXlsx(ws, args);
      case 'remember':
        return await rememberTool(ws, args);
      case 'recall':
        return await recallTool(ws, args);
      default:
        return `ERROR: أداة غير معروفة: ${name}`;
    }
  } catch (err) {
    return `ERROR: ${err && err.message ? err.message : String(err)}`;
  }
}

module.exports = { TOOL_DEFS, executeTool, defaultOutputDir };
