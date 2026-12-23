import { gate } from '../components/gate.js';
import SubmitForm from '../components/SubmitForm.js';

export const dynamic = 'force-dynamic';

export default async function SubmitPage() {
  const user = await gate('/submit');
  return (
    <section className="card">
      <h1>ส่งใบแจ้งหนี้ · แผนก {user.unit}</h1>
      <p className="muted">เลือกรูป JPG หรือ PNG ใบละ 1 ไฟล์ ไม่เกิน 5 MB · ชุดละ 1–30 ใบ · ชุดด่วนไม่เกิน 5 ใบ</p>
      <SubmitForm />
    </section>
  );
}
