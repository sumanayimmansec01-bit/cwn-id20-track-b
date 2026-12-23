import { guard } from '../../../../lib/auth.mjs';
import { err, reportRows, todayBangkok, validDate } from '../../_lib/common.mjs';

export const dynamic = 'force-dynamic';

const COLS = ['date', 'unit', 'total', 'ok', 'warn', 'alert', 'invalid', 'error', 'ok_rate']; // G11

// CSV ไม่มี BOM · ตัวเลขชุดเดียวกับ /api/report
export async function GET(req) {
  const { deny } = await guard('reviewer');
  if (deny) return deny;
  const date = new URL(req.url).searchParams.get('date') || todayBangkok();
  if (!validDate(date)) return err(400, 'วันที่ต้องเป็น YYYY-MM-DD');
  const rows = await reportRows(date);
  const csv = [COLS.join(','), ...rows.map((r) => COLS.map((c) => r[c]).join(','))].join('\n') + '\n';
  return new Response(csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="report-${date}.csv"`,
    },
  });
}
