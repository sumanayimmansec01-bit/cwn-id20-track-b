// ยอดเงินเก็บเป็นเซนต์ · แสดงเป็นดอลลาร์ทศนิยม 2 ตำแหน่ง
export const money = (c) =>
  Number.isInteger(c)
    ? `$${(c / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    : '—';

export const text = (v) => (v == null || v === '' ? '—' : String(v));

export const thaiTime = (iso) =>
  iso ? new Date(iso).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok', hour12: false }) : '—';

export const STATUS_LABEL = {
  QUEUED: 'รอคิว', PROCESSING: 'กำลังอ่าน', OK: 'ปกติ', WARN: 'เตือน',
  ALERT: 'ต้องจัดการทันที', INVALID: 'ใช้ไม่ได้', ERROR: 'อ่านไม่สำเร็จ',
};

export function StatusBadge({ status }) {
  return <span className={`badge s-${status}`}>{STATUS_LABEL[status] ?? status} <small>{status}</small></span>;
}
