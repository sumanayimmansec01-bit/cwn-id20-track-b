import { guard } from '../../../lib/auth.mjs';
import { err, reportRows, todayBangkok, validDate } from '../_lib/common.mjs';

export const dynamic = 'force-dynamic';

// GET /api/report?date=YYYY-MM-DD (ไม่ระบุ = วันนี้ตามเวลาไทย) · ผู้ตรวจทานเท่านั้น
export async function GET(req) {
  const { deny } = await guard('reviewer');
  if (deny) return deny;
  const date = new URL(req.url).searchParams.get('date') || todayBangkok();
  if (!validDate(date)) return err(400, 'วันที่ต้องเป็น YYYY-MM-DD');
  return Response.json({ date, rows: await reportRows(date) });
}
