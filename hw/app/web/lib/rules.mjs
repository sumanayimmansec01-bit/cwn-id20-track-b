// กติกา R1–R4 และ G1–G10 ของ InvoiceFlow · เทียบด้วยจำนวนเต็มทั้งหมด
// bug=true (BUG_MODE=1) ทำผิด 3 จุดตาม docs/BUGS-SECRET.md: R1 · R2 · G3

const RANK = { OK: 0, WARN: 1, ALERT: 2, INVALID: 3 }; // G7
const HEADER_FIELDS = ['invoice_no', 'invoice_date', 'seller', 'client'];
const MAX_BATCH = 30; // G1
const MAX_BYTES = 5 * 1024 * 1024; // G2
const MAX_URGENT = 5; // G3
const QUEUE_CAP = 200; // G6

const int = (v) => (Number.isInteger(v) ? v : null);

export function computeStatus(answer, { bug = false } = {}) {
  const a = answer ?? {};
  const net = int(a.net_c), vat = int(a.vat_c), gross = int(a.gross_c);
  const m = HEADER_FIELDS.filter((f) => a[f] == null).length;
  const hits = [];

  if (net !== null && vat !== null && gross !== null) {
    const d = Math.abs(net + vat - gross);
    if (bug ? d >= 1 : d > 1) hits.push(['ALERT', `R1: ยอดไม่ลงตัว D=${d}`]);
  }
  if (gross !== null && (bug ? gross > 1_000_000 : gross >= 1_000_000)) {
    hits.push(['WARN', `R2: ยอดสูง gross_c=${gross}`]);
  }
  if (m === 1) hits.push(['WARN', 'R3: ข้อมูลหัวใบขาด 1 ช่อง']);
  else if (m >= 2) hits.push(['ALERT', `R3: ข้อมูลหัวใบขาด ${m} ช่อง`]);
  if (gross === null || gross <= 0) hits.push(['INVALID', 'R4: อ่านยอดรวมไม่ได้']);

  let status = 'OK';
  for (const [s] of hits) if (RANK[s] > RANK[status]) status = s;
  return { status, reasons: hits.map(([, r]) => r) };
}

// G1–G3 · คืน null เมื่อรับ หรือข้อความเหตุผลเมื่อปฏิเสธทั้งชุด
export function validateBatch(files, urgent, { bug = false } = {}) {
  const n = Array.isArray(files) ? files.length : 0;
  if (n < 1 || n > MAX_BATCH) return `G1: ชุดละ 1–${MAX_BATCH} รายการ (ได้ ${n})`;
  for (const f of files) {
    if (!/\.(jpe?g|png)$/i.test(f?.name ?? '')) return `G2: รับเฉพาะ JPG/PNG (${f?.name})`;
    if (!Number.isInteger(f.size) || f.size < 1 || f.size > MAX_BYTES) {
      return `G2: ไฟล์ต้องไม่เกิน ${MAX_BYTES} ไบต์ (${f.name} = ${f.size})`;
    }
  }
  const maxUrgent = bug ? MAX_URGENT + 1 : MAX_URGENT;
  if (urgent && n > maxUrgent) return `G3: ชุดด่วนไม่เกิน ${MAX_URGENT} รายการ (ได้ ${n})`;
  return null;
}

// G6 · P = ปกติที่ QUEUED+PROCESSING · คืน null เมื่อรับ หรือวินาทีของ Retry-After
export function retryAfter(P, n) {
  const over = P + n - QUEUE_CAP;
  if (over <= 0) return null;
  return Math.max(60, Math.ceil(over / 8) * 60);
}

// G9 · ปัดครึ่งขึ้น 1 ตำแหน่งด้วยจำนวนเต็ม (หน่วย 0.1%)
export function okRate(ok, warn, alert) {
  const den = ok + warn + alert;
  if (den <= 0) return 'NA';
  const tenths = Math.floor((2000 * ok + den) / (2 * den));
  return `${Math.floor(tenths / 10)}.${tenths % 10}`;
}

// G10 · แดงเมื่อ < 80.0 · เทียบเป็นหน่วย 0.1 (จำนวนเต็ม)
export function isRed(okRateText) {
  const m = /^(\d+)\.(\d)$/.exec(String(okRateText));
  if (!m) return false; // NA หรือรูปแบบอื่น
  return Number(m[1]) * 10 + Number(m[2]) < 800;
}

// G8 · ≥ 10 code point หลังตัดช่องว่างหัวท้าย
export function validReason(text) {
  return typeof text === 'string' && [...text.trim()].length >= 10;
}
