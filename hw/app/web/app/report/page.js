import { gate } from '../components/gate.js';
import ReportView from '../components/ReportView.js';

export const dynamic = 'force-dynamic';

export default async function ReportPage() {
  await gate('/report');
  // เปิดมาเป็นวันนี้ตามเวลา Asia/Bangkok (วันของเซิร์ฟเวอร์)
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(new Date());
  return (
    <section className="card">
      <h1>รายงานรายวันแยกแผนก</h1>
      <ReportView today={today} />
    </section>
  );
}
