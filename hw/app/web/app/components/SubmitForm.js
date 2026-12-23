'use client';
import { useRef, useState } from 'react';
import Link from 'next/link';

// ส่งทั้งชุดให้ /api/submit ตรวจ G1 G2 G3 G6 ที่ server · ถูกปฏิเสธแสดงข้อความใน submit-error
export default function SubmitForm() {
  const formRef = useRef(null);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const [busy, setBusy] = useState(false);

  async function onSubmit(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    setDone('');
    const form = new FormData();
    const input = formRef.current.elements;
    for (const f of input.files.files) form.append('files', f, f.name);
    form.append('urgent', input.urgent.checked ? 'true' : 'false');
    try {
      const res = await fetch('/api/submit', { method: 'POST', body: form });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        const wait = res.headers.get('Retry-After');
        throw new Error((body.error || `ส่งไม่สำเร็จ (HTTP ${res.status})`) + (wait ? ` · ลองใหม่ใน ${wait} วินาที` : ''));
      }
      const n = body.item_ids?.length ?? input.files.files.length;
      setDone(`รับแล้ว ${n} ใบ${input.urgent.checked ? ' (ด่วน)' : ''}`);
      formRef.current.reset();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form ref={formRef} onSubmit={onSubmit} className="stack">
      <label>
        รูปใบแจ้งหนี้
        <input type="file" name="files" multiple accept=".jpg,.jpeg,.png,image/jpeg,image/png" data-testid="submit-files" />
      </label>
      <label className="check">
        <input type="checkbox" name="urgent" data-testid="submit-urgent" />
        ด่วน (ครบกำหนดจ่ายวันนี้)
      </label>
      <button type="submit" data-testid="submit-send" disabled={busy}>{busy ? 'กำลังส่ง…' : 'ส่งชุดนี้'}</button>
      <p className="error" data-testid="submit-error" role="alert" hidden={!error}>{error}</p>
      {done && <p className="ok" role="status">{done} · <Link href="/results">ดูผล</Link></p>}
    </form>
  );
}
