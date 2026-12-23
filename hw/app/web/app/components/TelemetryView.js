'use client';
import { usePoll } from './usePoll.js';
import { thaiTime } from './format.js';

// อัปเดตทุก 1 วินาที · state และ count คำนวณที่ /api/telemetry
export default function TelemetryView() {
  const { data, error } = usePoll('/api/telemetry');
  const ups = data?.upstreams ?? [];

  return (
    <>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="tiles">
        <div className="tile">
          <span className="muted">งานปกติที่รอ + กำลังอ่าน</span>
          <strong data-testid="telemetry-pending">{data?.pending ?? '—'}</strong>
          <span className="small muted">เพดาน 200</span>
        </div>
        <div className="tile">
          <span className="muted">งานด่วนที่ค้าง</span>
          <strong>{data?.pending_urgent ?? '—'}</strong>
        </div>
        <div className="tile">
          <span className="muted">Dispatcher</span>
          <strong>{data ? (data.paused ? 'หยุด' : 'ทำงาน') : '—'}</strong>
        </div>
      </div>
      <h2>upstream</h2>
      <div className="table-wrap">
        <table>
          <thead>
            <tr><th>ที่อยู่</th><th>สถานะ</th><th>จำนวนคำตอบ</th><th>ตอบล่าสุด</th></tr>
          </thead>
          <tbody>
            {ups.map((u) => (
              <tr key={u.upstream} data-testid="upstream-row" data-upstream={u.upstream} data-state={u.state} data-count={u.count}>
                <td data-label="ที่อยู่"><code>{u.upstream}</code></td>
                <td data-label="สถานะ"><span className={`badge ${u.state === 'up' ? 's-OK' : 's-ALERT'}`}>{u.state}</span></td>
                <td data-label="จำนวนคำตอบ">{u.count}</td>
                <td data-label="ตอบล่าสุด">{thaiTime(u.last_seen)}</td>
              </tr>
            ))}
            {data && !ups.length && <tr><td colSpan={4} className="muted">ยังไม่มีคำขอไปยัง upstream ตั้งแต่ reset</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
