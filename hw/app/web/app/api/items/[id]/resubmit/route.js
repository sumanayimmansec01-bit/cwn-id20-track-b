import { guard } from '../../../../../lib/auth.mjs';
import { pool } from '../../../../../lib/db.mjs';
import { enqueue, err } from '../../../_lib/common.mjs';

export const dynamic = 'force-dynamic';

// ผู้ส่งงานส่งรายการ ERROR ของหน่วยงานตัวเองใหม่เป็นรายการใหม่ (ไฟล์เดิม · ตรวจ G6 เหมือนการส่ง)
export async function POST(req, { params }) {
  const { user, deny } = await guard('submitter');
  if (deny) return deny;
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id) || id < 1) return err(400, 'รหัสรายการไม่ถูกต้อง');
  const { rows } = await pool.query(
    `SELECT i.name, i.unit, i.urgent, i.status, f.mime, f.data
     FROM items i JOIN item_files f ON f.item_id = i.id WHERE i.id = $1`, [id]);
  const it = rows[0];
  if (!it || it.unit !== user.unit) return err(404, 'ไม่พบรายการ');
  if (it.status !== 'ERROR') return err(409, 'ส่งใหม่ได้เฉพาะรายการที่เป็น ERROR');

  const out = await enqueue({
    username: user.username, unit: it.unit, urgent: it.urgent,
    files: [{ name: it.name, mime: it.mime, data: it.data }],
  });
  if (out.retryAfter) {
    return err(429, `G6: คิวเต็ม ลองใหม่ใน ${out.retryAfter} วินาที`, { 'Retry-After': String(out.retryAfter) });
  }
  return Response.json({ batch_id: out.batchId, item_ids: out.ids, from_item: id }, { status: 201 });
}
