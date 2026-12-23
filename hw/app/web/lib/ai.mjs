// เรียกโมเดลผ่าน NGINX ตาม DESIGN หัวข้อ 5 · 1 คำขอต่อ 1 ใบ
import { readFileSync } from 'node:fs';

const BASE = (process.env.AI_BASE_URL || 'http://nginx:8080').replace(/\/+$/, '');
const TIMEOUT_MS = 60_000;
// ด้านยาวของภาพก่อนส่ง (B07 เลือก 1280 ให้ตรงกับตอนเทรน/วัด) · โหมดจำลองไม่ย่อ
const IMAGE_SIZE = Number(process.env.IMAGE_SIZE || (process.env.AI_MODE === 'gpu' ? 1280 : 0));
const TEXT_FIELDS = ['invoice_no', 'invoice_date', 'seller', 'client'];

// prompt.md แบบเดียวกับ ai/eval/run_eval.py: ข้อความใต้หัวข้อ "## user" = คำสั่งใน user message · ที่เหลือ = system
const DEFAULT_SYSTEM = 'You read one invoice image and answer with exactly one JSON object: {"invoice_no", "invoice_date", "seller", "client", "net", "vat", "gross"}. Use null for a field you cannot read.';
const DEFAULT_USER = 'Read this invoice. Answer with the JSON object only.';

export function splitPrompt(text) {
  const [head, ...rest] = String(text).split(/^##\s*user\s*$/im);
  return {
    system: head.replace(/^##\s*system\s*$/gim, '').trim(),
    user: rest.length ? rest.join('## user').trim() : DEFAULT_USER,
  };
}

function loadPrompt() {
  try {
    return splitPrompt(readFileSync(/*turbopackIgnore: true*/ process.env.PROMPT_FILE || 'prompt.md', 'utf8'));
  } catch {
    if (process.env.AI_MODE === 'gpu') console.warn('[ai] อ่าน PROMPT_FILE ไม่ได้ · ใช้ prompt สำรอง');
    return { system: DEFAULT_SYSTEM, user: DEFAULT_USER };
  }
}
const PROMPT = loadPrompt();

let sharp;
async function shrink(data, mime) {
  if (!IMAGE_SIZE) return { data, mime };
  if (sharp === undefined) {
    sharp = await import('sharp').then((m) => m.default).catch(() => null);
    if (!sharp) console.warn('[ai] ไม่มี sharp · ส่งภาพขนาดเดิม (ตั้ง IMAGE_SIZE ไว้แต่ย่อไม่ได้)');
  }
  if (!sharp) return { data, mime };
  try {
    const out = await sharp(data)
      .resize({ width: IMAGE_SIZE, height: IMAGE_SIZE, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 95 })
      .toBuffer();
    return { data: out, mime: 'image/jpeg' };
  } catch (e) {
    // ไฟล์ทดสอบของโหมดจำลองอาจไม่ใช่ภาพจริง · mock อ่านผลจากชื่อไฟล์ จึงส่งไบต์เดิม
    if (process.env.AI_MODE !== 'gpu') return { data, mime };
    throw new Error(`ย่อภาพไม่ได้: ${e.message}`);
  }
}

// "$ 8 825,67" → 882567 · แปลงไม่ได้ → null
export function toCents(v) {
  if (v == null) return null;
  const s = String(v).replace(/[$\s]/g, '').replace(/,/g, '.');
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
  return Math.round(Number(s) * 100);
}

const cleanText = (v) => (v == null ? null : String(v).trim() || null);

// conf_pct = ⌊exp(ผลรวม logprob ของ token ที่ประกอบเป็นค่า gross) × 100⌋
export function confPct(tokens, grossRaw) {
  if (!Array.isArray(tokens) || tokens.length === 0) return 0;
  const starts = [];
  let text = '';
  for (const t of tokens) {
    starts.push(text.length);
    text += t?.token ?? '';
  }
  let from, to;
  const m = /"gross"\s*:\s*("(?:[^"\\]|\\.)*"|null|-?[\d.]+)/.exec(text);
  if (m) {
    const quoted = m[1].startsWith('"');
    from = m.index + m[0].length - m[1].length + (quoted ? 1 : 0);
    to = from + m[1].length - (quoted ? 2 : 0);
  } else {
    // stream ของ token มีเฉพาะส่วนของค่า (เช่น mock) · หาค่าตรง ๆ
    const v = grossRaw == null ? 'null' : String(grossRaw);
    from = text.indexOf(v);
    if (from < 0) return 0;
    to = from + v.length;
  }
  let sum = 0;
  let hit = false;
  tokens.forEach((t, i) => {
    const s = starts[i];
    const e = s + (t?.token ?? '').length;
    if (e > from && s < to && Number.isFinite(t.logprob)) {
      sum += t.logprob;
      hit = true;
    }
  });
  if (!hit) return 0;
  return Math.min(100, Math.max(0, Math.floor(Math.exp(sum) * 100 + 1e-9)));
}

export function parseContent(content) {
  const s = String(content ?? '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  const obj = JSON.parse(s);
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new Error('ไม่ใช่ JSON object');
  return obj;
}

export function toAnswer(obj, tokens) {
  const a = {};
  for (const f of TEXT_FIELDS) a[f] = cleanText(obj[f]);
  a.net_c = toCents(obj.net);
  a.vat_c = toCents(obj.vat);
  a.gross_c = toCents(obj.gross);
  a.conf_pct = confPct(tokens, obj.gross);
  return a;
}

function fail(message, extra = {}) {
  return Object.assign(new Error(message), extra);
}

export async function callAI({ name, mime, data, attempt }) {
  const img = await shrink(Buffer.from(data), mime);
  const body = {
    model: 'invoiceflow',
    temperature: 0,
    max_tokens: 256,
    logprobs: true,
    top_logprobs: 1,
    messages: [
      { role: 'system', content: PROMPT.system },
      {
        role: 'user',
        content: [
          { type: 'image_url', image_url: { url: `data:${img.mime};base64,${img.data.toString('base64')}` } },
          { type: 'text', text: PROMPT.user },
        ],
      },
    ],
  };

  let res, text;
  try {
    res = await fetch(`${BASE}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.AI_API_KEY ?? ''}`,
        'Content-Type': 'application/json',
        'X-Item-Name': encodeURIComponent(name),
        'X-Attempt': String(attempt),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    text = await res.text();
  } catch (e) {
    const timeout = e?.name === 'TimeoutError' || e?.name === 'AbortError';
    throw fail(timeout ? 'เกิน 60 วินาที' : `เรียก AI ไม่สำเร็จ: ${e?.cause?.code || e.message}`, {
      requestId: res?.headers.get('x-request-id') || null,
      upstream: res?.headers.get('x-upstream') || null,
    });
  }

  const requestId = res.headers.get('x-request-id') || null;
  const upstream = res.headers.get('x-upstream') || null;
  if (res.status !== 200) {
    throw fail(`HTTP ${res.status}`, { requestId, upstream, raw: { status: res.status, body: text.slice(0, 500) } });
  }

  let content, tokens, obj;
  try {
    const json = JSON.parse(text);
    content = json.choices?.[0]?.message?.content;
    tokens = json.choices?.[0]?.logprobs?.content ?? [];
    obj = parseContent(content);
  } catch (e) {
    // upstream ตอบแล้ว (HTTP 200) แต่แปลงไม่ได้ · ครั้งนี้นับว่าไม่สำเร็จตาม G5
    throw fail(`JSON แปลงไม่ได้: ${e.message}`, {
      requestId, upstream, answered: true, raw: { text: content ?? text.slice(0, 2000) },
    });
  }
  return { raw: { text: content, logprobs: tokens }, answer: toAnswer(obj, tokens), requestId, upstream };
}
