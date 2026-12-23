'use client';
import { useCallback, useEffect, useRef, useState } from 'react';

// ดึง JSON จาก url ทันทีและทุก ms มิลลิวินาที · 401/403 → กลับ /login
export function usePoll(url, ms = 1000) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const busy = useRef(false);

  const load = useCallback(async () => {
    if (busy.current) return; // คำขอก่อนหน้ายังไม่จบ ข้ามรอบนี้
    busy.current = true;
    try {
      const res = await fetch(url, { cache: 'no-store' });
      if (res.status === 401 || res.status === 403) return window.location.assign('/login');
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
      setData(body);
      setError('');
    } catch (e) {
      setError(`โหลดข้อมูลไม่สำเร็จ: ${e.message}`);
    } finally {
      busy.current = false;
    }
  }, [url]);

  useEffect(() => {
    load();
    const t = setInterval(load, ms);
    return () => clearInterval(t);
  }, [load, ms]);

  return { data, error, reload: load };
}
