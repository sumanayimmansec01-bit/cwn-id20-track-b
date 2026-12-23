import { pool } from '../../../../lib/db.mjs';
import { testDenied } from '../../_lib/testapi.mjs';

export const dynamic = 'force-dynamic';

// body {"paused": true|false} · มีผลก่อนการหยิบครั้งถัดไป
export async function POST(req) {
  const denied = testDenied(req);
  if (denied) return denied;
  const body = await req.json().catch(() => ({}));
  if (typeof body.paused !== 'boolean') return Response.json({ error: 'ต้องมี paused เป็น true/false' }, { status: 400 });
  await pool.query('UPDATE dispatcher_state SET paused = $1', [body.paused]);
  return Response.json({ paused: body.paused });
}
