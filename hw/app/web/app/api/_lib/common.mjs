// ตัวช่วยร่วมของ API · ไฟล์ในโฟลเดอร์ _lib ไม่เป็น route
import { pool } from '../../../lib/db.mjs';
import { retryAfter, okRate, isRed } from '../../../lib/rules.mjs';

export const bug = () => process.env.BUG_MODE === '1';
export const FINAL = ['OK', 'WARN', 'ALERT', 'INVALID', 'ERROR'];
export const UNITS = ['U1', 'U2'];
export const SUBMIT_LOCK = 'invoiceflow:submit'; // G6 · advisory lock เดียวกันทุกคำขอส่ง

export const err = (status, error, headers) => Response.json({ error }, { status, headers });

export async function withTx(fn) {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const out = await fn(c);
    await c.query(out?.rollback ? 'ROLLBACK' : 'COMMIT');
    return out;
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

export function mimeOf(name) {
  return /\.png$/i.test(name) ? 'image/png' : 'image/jpeg';
}

// G6 + INSERT ในธุรกรรมเดียว · files = [{name, mime, data}] ผ่าน G1–G3 มาแล้ว
// คืน {retryAfter} เมื่อเกินเพดาน หรือ {batchId, ids}
export function enqueue({ username, unit, urgent, files }) {
  return withTx(async (c) => {
    await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [SUBMIT_LOCK]);
    if (!urgent) {
      const { rows } = await c.query(
        "SELECT count(*)::int AS p FROM items WHERE urgent = false AND status IN ('QUEUED','PROCESSING')");
      const ra = retryAfter(rows[0].p, files.length);
      if (ra !== null) return { rollback: true, retryAfter: ra };
    }
    const b = await c.query(
      'INSERT INTO batches (user_id, unit, urgent) SELECT id, $2, $3 FROM users WHERE username = $1 RETURNING id',
      [username, unit, urgent]);
    if (!b.rows.length) throw new Error(`ไม่พบผู้ใช้ ${username} ในตาราง users`);
    const batchId = b.rows[0].id;
    const ids = [];
    for (const f of files) {
      const r = await c.query(
        `INSERT INTO items (batch_id, name, unit, urgent, status, attempts)
         VALUES ($1, $2, $3, $4, 'QUEUED', 0) RETURNING id`,
        [batchId, f.name, unit, urgent]);
      ids.push(r.rows[0].id);
      await c.query('INSERT INTO item_files (item_id, mime, data) VALUES ($1, $2, $3)',
        [r.rows[0].id, f.mime, f.data]);
    }
    return { batchId, ids };
  });
}

export function todayBangkok() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(new Date());
}

export const validDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d ?? '') && !Number.isNaN(Date.parse(d));

// G9–G11 · คืนแถวของ U1 U2 เสมอ (ไม่มีรายการ = 0 และ NA)
export async function reportRows(date) {
  const { rows } = await pool.query(
    `SELECT unit, status, count(*)::int AS n FROM items
     WHERE (created_at AT TIME ZONE 'Asia/Bangkok')::date = $1::date AND status = ANY($2)
     GROUP BY unit, status`, [date, FINAL]);
  return UNITS.map((unit) => {
    const n = Object.fromEntries(FINAL.map((s) => [s.toLowerCase(), 0]));
    for (const r of rows) if (r.unit === unit) n[r.status.toLowerCase()] = r.n;
    const total = FINAL.reduce((a, s) => a + n[s.toLowerCase()], 0);
    const rate = okRate(n.ok, n.warn, n.alert);
    return { date, unit, total, ...n, ok_rate: rate, red: isRed(rate) };
  });
}
