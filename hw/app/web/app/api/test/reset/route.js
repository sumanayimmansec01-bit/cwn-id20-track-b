import { testDenied } from '../../_lib/testapi.mjs';
import { SUBMIT_LOCK, withTx } from '../../_lib/common.mjs';

export const dynamic = 'force-dynamic';

// ล้างรายการ ผล สถิติ · seq กลับเป็น 0 · คงบัญชีผู้ใช้ · เปิด Dispatcher
export async function POST(req) {
  const denied = testDenied(req);
  if (denied) return denied;
  await withTx(async (c) => {
    await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [SUBMIT_LOCK]);
    // ล็อก dispatcher_state ก่อน items ลำดับเดียวกับ pickNext · กัน deadlock กับ worker ที่กำลังหยิบ
    await c.query('SELECT 1 FROM dispatcher_state WHERE id = 1 FOR UPDATE');
    await c.query('TRUNCATE overrides, item_files, items, batches RESTART IDENTITY CASCADE');
    await c.query('DELETE FROM upstream_stats');
    await c.query('UPDATE dispatcher_state SET paused = false, next_seq = 0, urgent_streak = 0');
  });
  return Response.json({ ok: true });
}
