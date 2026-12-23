import { guard } from '../../../lib/auth.mjs';
import { validateBatch } from '../../../lib/rules.mjs';
import { bug, enqueue, err, mimeOf } from '../_lib/common.mjs';

export const dynamic = 'force-dynamic';

const TRUE = ['1', 'true', 'on', 'yes'];

// multipart: files (หลายไฟล์) · urgent · ตรวจ G1–G3 ทั้งชุดก่อน แล้ว G6 + INSERT ในธุรกรรมเดียว
export async function POST(req) {
  const { user, deny } = await guard('submitter');
  if (deny) return deny;

  let form;
  try {
    form = await req.formData();
  } catch {
    return err(400, 'ต้องส่งแบบ multipart/form-data ช่อง files และ urgent');
  }
  const files = form.getAll('files').filter((f) => typeof f === 'object' && typeof f.arrayBuffer === 'function');
  const urgent = TRUE.includes(String(form.get('urgent') ?? '').toLowerCase());

  const reason = validateBatch(files.map((f) => ({ name: f.name, size: f.size })), urgent, { bug: bug() });
  if (reason) return err(400, reason);

  const data = await Promise.all(files.map(async (f) => ({
    name: f.name, mime: mimeOf(f.name), data: Buffer.from(await f.arrayBuffer()),
  })));
  const out = await enqueue({ username: user.username, unit: user.unit, urgent, files: data });
  if (out.retryAfter) {
    return err(429, `G6: คิวเต็ม ยังไม่รับชุดนี้ ลองใหม่ใน ${out.retryAfter} วินาที`,
      { 'Retry-After': String(out.retryAfter) });
  }
  return Response.json({ batch_id: out.batchId, item_ids: out.ids, urgent }, { status: 201 });
}
