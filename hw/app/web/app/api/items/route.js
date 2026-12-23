import { guard } from '../../../lib/auth.mjs';
import { pool } from '../../../lib/db.mjs';

export const dynamic = 'force-dynamic';

// ทุกรายการที่มีสิทธิ์เห็นในครั้งเดียว ไม่แบ่งหน้า · ใหม่อยู่บน
// ผู้ส่งงานเห็นเฉพาะหน่วยงานตัวเอง · ผู้ตรวจทานเห็นทั้งหมด
export async function GET() {
  const { user, deny } = await guard('submitter', 'reviewer');
  if (deny) return deny;
  const own = user.role === 'submitter';
  const { rows } = await pool.query(
    `SELECT i.id, i.batch_id, i.name, i.unit, i.urgent, i.status, i.original_status, i.seq,
            i.attempts, i.upstream, i.request_id, i.answer, COALESCE(i.reasons, '[]') AS reasons, i.error, i.created_at, i.finished_at,
            COALESCE((SELECT json_agg(json_build_object('from_status', o.from_status, 'to_status', o.to_status,
                       'reason', o.reason, 'by_user', o.by_user, 'at', o.at) ORDER BY o.id)
                      FROM overrides o WHERE o.item_id = i.id), '[]') AS overrides
     FROM items i
     ${own ? 'WHERE i.unit = $1' : ''}
     ORDER BY i.id DESC`, own ? [user.unit] : []);
  return Response.json({ items: rows, user });
}
