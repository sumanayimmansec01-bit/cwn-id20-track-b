'use client';
import { useState } from 'react';
import { StatusBadge } from './format.js';

const TARGET = ['OK', 'WARN', 'ALERT', 'INVALID', 'ERROR'];

// G8 · server ตรวจเหตุผล ≥ 10 ตัวอักษร · ถูกปฏิเสธแสดงใน override-error และกล่องยังเปิดอยู่
export default function OverrideDialog({ item, onClose, onSaved }) {
  const [status, setStatus] = useState(item?.status ?? 'OK');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function onSubmit(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await fetch(`/api/items/${item.id}/override`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status, reason }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || `บันทึกไม่สำเร็จ (HTTP ${res.status})`);
      onSaved();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <div className="overlay" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <form role="dialog" aria-modal="true" aria-labelledby="ov-title" className="card dialog stack" onSubmit={onSubmit}>
        <h2 id="ov-title">แก้ผล {item?.name ?? ''}</h2>
        {item && (
          <p className="small">
            ตอนนี้ <StatusBadge status={item.status} /> · ระบบตัดสินไว้ {item.original_status ?? item.status}
          </p>
        )}
        <label>
          สถานะใหม่
          <select data-testid="override-status" value={status} onChange={(e) => setStatus(e.target.value)}>
            {TARGET.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </label>
        <label>
          เหตุผล (อย่างน้อย 10 ตัวอักษร)
          <textarea data-testid="override-reason" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />
        </label>
        <p className="error" data-testid="override-error" role="alert" hidden={!error}>{error}</p>
        <div className="row">
          <button type="submit" data-testid="override-submit" disabled={busy || !item}>บันทึก</button>
          <button type="button" className="secondary" onClick={onClose}>ยกเลิก</button>
        </div>
      </form>
    </div>
  );
}
