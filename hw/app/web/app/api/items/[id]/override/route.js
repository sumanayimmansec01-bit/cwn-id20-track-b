import { guard } from '../../../../../lib/auth.mjs';
import { validReason } from '../../../../../lib/rules.mjs';
import { err, withTx } from '../../../_lib/common.mjs';

export const dynamic = 'force-dynamic';

const TARGET = ['OK', 'WARN', 'ALERT', 'INVALID', 'ERROR'];

// G8 · ผู้ตรวจทานเท่านั้น · เหตุผล ≥ 10 code point · original_status คงสถานะที่ระบบตัดสินไว้
export async function POST(req, { params }) {
  const { user, deny } = await guard('reviewer');
  if (deny) return deny;
  const id = Number((await params).id);
  const body = await req.json().catch(() => ({}));
  const to = String(body.status ?? '');
  if (!Number.isSafeInteger(id) || id < 1) return err(400, 'รหัสรายการไม่ถูกต้อง');
  if (!TARGET.includes(to)) return err(400, `สถานะต้องเป็น ${TARGET.join(' / ')}`);
  if (!validReason(body.reason)) return err(400, 'G8: เหตุผลต้องมีอย่างน้อย 10 ตัวอักษร');

  const out = await withTx(async (c) => {
    const { rows } = await c.query('SELECT status FROM items WHERE id = $1 FOR UPDATE', [id]);
    if (!rows.length) return { rollback: true, res: err(404, 'ไม่พบรายการ') };
    const from = rows[0].status;
    if (!TARGET.includes(from)) return { rollback: true, res: err(409, 'รายการยังประมวลผลไม่เสร็จ') };
    await c.query('UPDATE items SET status = $2, original_status = COALESCE(original_status, $3) WHERE id = $1',
      [id, to, from]);
    await c.query('INSERT INTO overrides (item_id, from_status, to_status, reason, by_user, at) VALUES ($1,$2,$3,$4,$5,now())',
      [id, from, to, body.reason.trim(), user.username]);
    return { res: Response.json({ id, from_status: from, to_status: to, by_user: user.username }) };
  });
  return out.res;
}
