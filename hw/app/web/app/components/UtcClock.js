'use client';
import { useEffect, useState } from 'react';

const fmt = (ms) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ') + ' UTC';

// เริ่มจากเวลาของเซิร์ฟเวอร์ตอนสร้างหน้า แล้วเดินต่อทุก 1 วินาที (ไม่ใช้นาฬิกาของเครื่องผู้ใช้เป็นฐาน)
export default function UtcClock({ serverMs }) {
  const [now, setNow] = useState(serverMs);
  useEffect(() => {
    const start = Date.now();
    const t = setInterval(() => setNow(serverMs + Date.now() - start), 1000);
    return () => clearInterval(t);
  }, [serverMs]);
  return <time dateTime={new Date(now).toISOString()}>{fmt(now)}</time>;
}
