'use client';
import { useState } from 'react';
import { usePoll } from './usePoll.js';
import { money, text, thaiTime, StatusBadge } from './format.js';
import OverrideDialog from './OverrideDialog.js';

const FINAL = ['OK', 'WARN', 'ALERT', 'INVALID', 'ERROR'];

// เหตุผลของสถานะ: อ่านไม่สำเร็จ → ข้อความผิดพลาด · อื่น ๆ → กติกาที่เข้า (R1–R4) จาก server
function reasonsOf(it) {
  if (it.status === 'QUEUED' || it.status === 'PROCESSING') return [];
  if ((it.original_status ?? it.status) === 'ERROR') {
    return [`อ่านไม่สำเร็จ ${it.attempts ?? 0} ครั้ง${it.error ? `: ${it.error}` : ''}`];
  }
  const r = Array.isArray(it.reasons) ? it.reasons : [];
  return r.length ? r : ['ไม่เข้ากติกาใด'];
}

function Answer({ a }) {
  if (!a) return <span className="muted">—</span>;
  return (
    <dl className="answer">
      <dt>เลขที่</dt><dd>{text(a.invoice_no)}</dd>
      <dt>วันที่</dt><dd>{text(a.invoice_date)}</dd>
      <dt>ผู้ขาย</dt><dd>{text(a.seller)}</dd>
      <dt>ผู้ซื้อ</dt><dd>{text(a.client)}</dd>
      <dt>ก่อนภาษี</dt><dd>{money(a.net_c)}</dd>
      <dt>ภาษี</dt><dd>{money(a.vat_c)}</dd>
      <dt>ยอดรวม</dt><dd>{money(a.gross_c)}</dd>
      <dt>ความมั่นใจ</dt><dd>{a.conf_pct ?? '—'}%</dd>
    </dl>
  );
}

export default function ResultsView({ role }) {
  const { data, error, reload } = usePoll('/api/items');
  // เก็บเฉพาะ id ที่กำลังแก้ · ตารางรีเฟรชทุก 1 วินาที แต่กล่องแก้ผลอยู่นอกตารางจึงไม่ถูกปิดหรือล้างค่า
  const [editId, setEditId] = useState(null);
  const [notice, setNotice] = useState('');
  const items = data?.items ?? [];
  const editing = items.find((it) => it.id === editId);

  async function resubmit(it) {
    setNotice('');
    const res = await fetch(`/api/items/${it.id}/resubmit`, { method: 'POST' });
    const body = await res.json().catch(() => ({}));
    setNotice(res.ok ? `ส่ง ${it.name} ใหม่แล้ว (เป็นรายการใหม่)` : body.error || `ส่งใหม่ไม่สำเร็จ (HTTP ${res.status})`);
    reload();
  }

  return (
    <>
      {error && <p className="error" role="alert">{error}</p>}
      {notice && <p className="ok" role="status">{notice}</p>}
      <p className="muted">อัปเดตอัตโนมัติทุก 1 วินาที · ทั้งหมด {items.length} รายการ · ใหม่อยู่บน</p>
      <div className="table-wrap">
        <table className="results">
          <thead>
            <tr>
              <th>ไฟล์</th><th>แผนก</th><th>สถานะ</th><th>ผลของโมเดล</th><th>เหตุผล</th>
              <th>ลำดับ · ครั้งที่ส่ง</th><th>upstream · request id</th><th></th>
            </tr>
          </thead>
          <tbody>
            {items.map((it) => (
              <tr
                key={it.id}
                data-testid="result-row"
                data-item={it.name}
                data-unit={it.unit}
                data-urgent={String(Boolean(it.urgent))}
                data-status={it.status}
                data-original-status={it.original_status ?? ''}
                data-seq={it.seq ?? ''}
                data-attempts={it.attempts ?? 0}
                data-upstream={it.upstream ?? ''}
                data-request-id={it.request_id ?? ''}
              >
                <td data-label="ไฟล์">
                  <strong className="break">{it.name}</strong>
                  {it.urgent && <span className="badge urgent">ด่วน</span>}
                  <div className="muted small">{thaiTime(it.created_at)}</div>
                </td>
                <td data-label="แผนก">{it.unit}</td>
                <td data-label="สถานะ">
                  <StatusBadge status={it.status} />
                  {it.original_status && it.original_status !== it.status && (
                    <div className="small muted">ระบบตัดสินไว้: {it.original_status}</div>
                  )}
                </td>
                <td data-label="ผลของโมเดล"><Answer a={it.answer} /></td>
                <td data-label="เหตุผล">
                  <ul className="reasons">{reasonsOf(it).map((r) => <li key={r}>{r}</li>)}</ul>
                  {(it.overrides ?? []).map((o, i) => (
                    <div key={i} className="small override-log">
                      แก้ {o.from_status} → {o.to_status} โดย {o.by_user} · {thaiTime(o.at)} · {o.reason}
                    </div>
                  ))}
                </td>
                <td data-label="ลำดับ · ครั้ง">#{it.seq ?? '—'} · {it.attempts ?? 0}/3</td>
                <td data-label="upstream" className="small break">
                  {text(it.upstream)}<br /><code>{text(it.request_id)}</code>
                </td>
                <td className="actions">
                  {role === 'reviewer' && FINAL.includes(it.status) && (
                    <button type="button" data-testid="override-open" onClick={() => setEditId(it.id)}>แก้ผล</button>
                  )}
                  {role === 'submitter' && it.status === 'ERROR' && (
                    <button type="button" className="secondary" data-testid="resubmit" onClick={() => resubmit(it)}>ส่งใหม่</button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {editId !== null && (
        <OverrideDialog
          key={editId}
          item={editing}
          onClose={() => setEditId(null)}
          onSaved={() => { setEditId(null); reload(); }}
        />
      )}
    </>
  );
}
