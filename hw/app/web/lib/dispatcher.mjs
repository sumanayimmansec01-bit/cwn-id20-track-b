// Dispatcher ของ Outbox · worker 8 ตัวใน process ของ web · DESIGN หัวข้อ 6 (G4 G5)
import { pool } from './db.mjs';
import { callAI } from './ai.mjs';
import { computeStatus } from './rules.mjs';

export const WORKERS = 8;
export const MAX_ATTEMPTS = 3;
const URGENT_RUN = 4; // G4: ด่วนติดกันได้ไม่เกิน 4 เมื่อมีปกติรอ
const IDLE_MS = 200;
const bug = () => process.env.BUG_MODE === '1';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const nextQueued = (urgent) =>
  `SELECT id, attempts FROM items WHERE status = 'QUEUED' AND urgent = ${urgent}
   ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED`;

// G4 · หยิบ 1 รายการ: ล็อกแถวเดียวของ dispatcher_state แล้วให้ seq ใน transaction เดียวกัน
export async function pickNext(db = pool) {
  const c = await db.connect();
  try {
    await c.query('BEGIN');
    const st = (await c.query('SELECT paused, urgent_streak FROM dispatcher_state WHERE id = 1 FOR UPDATE')).rows[0];
    if (!st || st.paused) {
      await c.query('COMMIT');
      return null;
    }
    const u = (await c.query(nextQueued(true))).rows[0];
    const n = (await c.query(nextQueued(false))).rows[0];
    const takeUrgent = u && (st.urgent_streak < URGENT_RUN || !n);
    const item = takeUrgent ? u : n;
    if (!item) {
      await c.query('COMMIT');
      return null;
    }
    const { next_seq: seq } = (await c.query(
      `UPDATE dispatcher_state SET next_seq = next_seq + 1,
         urgent_streak = CASE WHEN $1 THEN urgent_streak + 1 ELSE 0 END
       WHERE id = 1 RETURNING next_seq`,
      [Boolean(takeUrgent)],
    )).rows[0];
    await c.query(`UPDATE items SET status = 'PROCESSING', seq = $2 WHERE id = $1`, [item.id, seq]);
    await c.query('COMMIT');
    return { id: item.id, attempts: item.attempts, seq };
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

// X-Upstream "a, b, c": ตัวก่อนหน้า = ล้มเหลว (NGINX ลองตัวถัดไป) · ตัวท้าย = ผลจริงของคำขอ
export async function recordUpstream(header, ok, db = pool) {
  const list = String(header ?? '').split(/\s*,\s*|\s+:\s+/).map((s) => s.trim()).filter(Boolean);
  for (const [i, addr] of list.entries()) {
    await db.query(
      `INSERT INTO upstream_stats (upstream, count, last_ok, last_seen) VALUES ($1, 1, $2, now())
       ON CONFLICT (upstream) DO UPDATE SET count = upstream_stats.count + 1,
         last_ok = EXCLUDED.last_ok, last_seen = now()`,
      [addr, i === list.length - 1 ? ok : false],
    );
  }
}

// G5 · worker ถือรายการเดิม ลองซ้ำเองรวมไม่เกิน 3 ครั้ง · บันทึก attempts ก่อนส่ง · seq ไม่เปลี่ยน
export async function processItem(item, { db = pool, ai = callAI } = {}) {
  const f = (await db.query(
    `SELECT i.name, f.mime, f.data FROM items i JOIN item_files f ON f.item_id = i.id WHERE i.id = $1`,
    [item.id],
  )).rows[0];
  let attempts = item.attempts;
  let error = f ? null : 'ไม่พบไฟล์ของรายการ';
  while (f && attempts < MAX_ATTEMPTS) {
    attempts += 1;
    await db.query('UPDATE items SET attempts = $2 WHERE id = $1', [item.id, attempts]);
    try {
      const r = await ai({ name: f.name, mime: f.mime, data: f.data, attempt: attempts });
      await recordUpstream(r.upstream, true, db);
      const { status, reasons } = computeStatus(r.answer, { bug: bug() });
      await db.query(
        `UPDATE items SET status = $2, original_status = $2, raw = $3, answer = $4, reasons = $5,
           upstream = $6, request_id = $7, error = NULL, finished_at = now()
         WHERE id = $1`,
        [item.id, status, JSON.stringify(r.raw), JSON.stringify(r.answer), JSON.stringify(reasons),
          r.upstream, r.requestId],
      );
      return status;
    } catch (e) {
      error = e.message;
      await recordUpstream(e.upstream, Boolean(e.answered), db);
      await db.query(
        `UPDATE items SET error = $2, upstream = COALESCE($3, upstream),
           request_id = COALESCE($4, request_id), raw = COALESCE($5, raw)
         WHERE id = $1`,
        [item.id, error, e.upstream ?? null, e.requestId ?? null, e.raw ? JSON.stringify(e.raw) : null],
      );
      console.warn(`[dispatcher] item ${item.id} ครั้งที่ ${attempts} ล้มเหลว: ${error}`);
    }
  }
  await db.query(
    `UPDATE items SET status = 'ERROR', original_status = 'ERROR', answer = NULL, reasons = $2,
       error = COALESCE($3, error), finished_at = now()
     WHERE id = $1`,
    [item.id, JSON.stringify([`G5: ไม่สำเร็จครบ ${MAX_ATTEMPTS} ครั้ง`]), error],
  );
  return 'ERROR';
}

// G5 · เปิดระบบใหม่: คืน PROCESSING ที่ค้างเป็น QUEUED โดยไม่ล้าง attempts
export async function recoverStuck(db = pool) {
  const r = await db.query(`UPDATE items SET status = 'QUEUED' WHERE status = 'PROCESSING'`);
  return r.rowCount ?? 0;
}

async function worker(no, stopped) {
  while (!stopped()) {
    try {
      const item = await pickNext();
      if (item) await processItem(item);
      else await sleep(IDLE_MS);
    } catch (e) {
      console.error(`[dispatcher] worker ${no}: ${e.message}`);
      await sleep(1000);
    }
  }
}

// เรียกจาก instrumentation.js ครั้งเดียวต่อ process (กันซ้ำด้วย globalThis)
export async function startDispatcher() {
  const g = globalThis;
  if (g.__invoiceflowDispatcher) return g.__invoiceflowDispatcher;
  const state = { stop: false };
  g.__invoiceflowDispatcher = state;
  const n = await recoverStuck();
  if (n) console.log(`[dispatcher] คืน ${n} รายการที่ค้าง PROCESSING เป็น QUEUED`);
  state.workers = Array.from({ length: WORKERS }, (_, i) => worker(i + 1, () => state.stop));
  console.log(`[dispatcher] เริ่ม ${WORKERS} worker`);
  return state;
}
