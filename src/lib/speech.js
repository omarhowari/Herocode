/* تحويل الكلام إلى نص: FreeLLMAPI المحلي أولاً ثم Groq ثم Google (مفاتيح المستخدم على جهازه فقط) */

const { freeLlmApiConfig } = require('./catalog');

function toBlob(audio, mime) {
  const buf = Buffer.isBuffer(audio) ? audio : Buffer.from(audio);
  return new Blob([buf], { type: mime || 'audio/webm' });
}

async function viaFreeLlmApi(settings, audio, mime) {
  const { baseUrl, token } = freeLlmApiConfig(settings);
  if (!token) throw new Error('لا يوجد توكن FreeLLMAPI');
  for (const model of ['auto', 'whisper-large-v3-turbo']) {
    const fd = new FormData();
    fd.append('file', toBlob(audio, mime), 'voice.' + (String(mime).includes('ogg') ? 'ogg' : String(mime).includes('wav') ? 'wav' : String(mime).includes('mp4') ? 'mp4' : 'webm'));
    fd.append('model', model);
    const res = await fetch(`${baseUrl}/audio/transcriptions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: fd,
      signal: AbortSignal.timeout(45000),
    });
    const data = await res.json().catch(() => null);
    if (res.ok && data && typeof data.text === 'string' && data.text.trim()) return data.text.trim();
    const msg = (data && data.error && data.error.message) || `HTTP ${res.status}`;
    if (!/no transcription text/i.test(msg)) throw new Error(msg);
  }
  throw new Error('تعذّر التفريغ الصوتي عبر FreeLLMAPI');
}

async function viaGroq(settings, audio, mime) {
  const key = settings.apiKeys && settings.apiKeys.groq;
  if (!key) throw new Error('لا يوجد مفتاح Groq');
  const fd = new FormData();
  fd.append('file', toBlob(audio, mime), 'voice.webm');
  fd.append('model', 'whisper-large-v3-turbo');
  fd.append('response_format', 'json');
  const res = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}` },
    body: fd,
    signal: AbortSignal.timeout(45000),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw new Error((data && data.error && data.error.message) || `HTTP ${res.status}`);
  return String(data.text || '').trim();
}

async function viaGoogle(settings, audio, mime) {
  const key = settings.apiKeys && settings.apiKeys.google;
  if (!key) throw new Error('لا يوجد مفتاح Google');
  const b64 = Buffer.from(audio).toString('base64');
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(key)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [
        {
          parts: [
            { inline_data: { mime_type: mime || 'audio/webm', data: b64 } },
            { text: 'فرّغ هذا المقطع الصوتي إلى نص مكتوب بنفس اللغة المنطوقة بدقة، وأعد النص فقط دون أي إضافات.' },
          ],
        },
      ],
      generationConfig: { temperature: 0 },
    }),
    signal: AbortSignal.timeout(45000),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw new Error((data && data.error && data.error.message) || `HTTP ${res.status}`);
  const text = ((data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts) || [])
    .map((p) => p.text || '')
    .join(' ')
    .trim();
  if (!text) throw new Error('لم يُعد Google نصاً');
  return text;
}

async function transcribe({ audio, mime, settings }) {
  if (!audio || !audio.byteLength) throw new Error('التسجيل فارغ');
  const attempts = [];
  if (settings.apiKeys && settings.apiKeys.groq) attempts.push(['Groq', viaGroq]);
  if (settings.apiKeys && settings.apiKeys.google) attempts.push(['Google', viaGoogle]);
  attempts.push(['FreeLLMAPI', viaFreeLlmApi]);

  const errors = [];
  for (const [name, fn] of attempts) {
    try {
      const text = await fn(settings, audio, mime);
      if (text) return { text, via: name };
    } catch (err) {
      errors.push(`${name}: ${err.message}`);
    }
  }
  const detail = errors.join(' | ').slice(0, 300);
  const e = new Error(
    `تعذّر تحويل الصوت إلى نص. تأكد من تشغيل FreeLLMAPI أو أضف مفتاح Groq مجاني من الإعدادات. (${detail})`
  );
  throw e;
}

module.exports = { transcribe };
