'use client';
import { useState } from 'react';
import { usePoll } from './usePoll.js';

const UNIT_LABEL = { U1: 'U1 จัดซื้อ', U2: 'U2 คลังสินค้า' };

// G9–G11 · ตัวเลขทั้งหมดมาจาก /api/report (ชุดเดียวกับ CSV) · ดึงใหม่ทุก 1 วินาทีให้ตรงกับการแก้ผลล่าสุด
export default function ReportView({ today }) {
  const [date, setDate] = useState(today);
  const q = `date=${encodeURIComponent(date)}`;
  const { data, error } = usePoll(`/api/report?${q}`);
  const rows = data?.date === date ? data.rows : [];

  return (
    <>
      <div className="row wrap">
        <label>
          วันที่ส่ง (เวลาไทย)
          <input type="date" data-testid="report-date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} />
        </label>
        <a className="button" href={`/api/report/csv?${q}`} download={`report-${date}.csv`} data-testid="report-export-csv">
          ดาวน์โหลด CSV
        </a>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="table-wrap">
        <table className="report">
          <thead>
            <tr>
              <th>แผนก</th><th>ทั้งหมด</th><th>ปกติ</th><th>เตือน</th><th>ต้องจัดการทันที</th>
              <th>ใช้ไม่ได้</th><th>อ่านไม่สำเร็จ</th><th>อัตราปกติ (%)</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr
                key={r.unit}
                data-testid="report-row"
                data-unit={r.unit}
                data-ok-rate={r.ok_rate}
                data-alert={r.red ? 'red' : 'none'}
                data-total={r.total}
                data-n-ok={r.ok}
                data-n-warn={r.warn}
                data-n-alert={r.alert}
                data-n-invalid={r.invalid}
                data-n-error={r.error}
                className={r.red ? 'red' : ''}
              >
                <td data-label="แผนก">{UNIT_LABEL[r.unit] ?? r.unit}</td>
                <td data-label="ทั้งหมด">{r.total}</td>
                <td data-label="ปกติ">{r.ok}</td>
                <td data-label="เตือน">{r.warn}</td>
                <td data-label="ต้องจัดการทันที">{r.alert}</td>
                <td data-label="ใช้ไม่ได้">{r.invalid}</td>
                <td data-label="อ่านไม่สำเร็จ">{r.error}</td>
                <td data-label="อัตราปกติ (%)"><strong>{r.ok_rate}</strong>{r.red && ' ต่ำกว่า 80.0'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted small">อัตราปกติ = ปกติ ÷ (ปกติ + เตือน + ต้องจัดการทันที) × 100 ใช้สถานะหลังแก้ · ไม่นับใช้ไม่ได้และอ่านไม่สำเร็จ · ไม่มีตัวหารแสดง NA · ต่ำกว่า 80.0 เป็นสีแดง</p>
    </>
  );
}
