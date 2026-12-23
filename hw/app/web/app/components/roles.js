// ใครเข้าหน้าไหนได้ (G12) · ใช้ทั้งเมนูและการพากลับ /login
export const PAGES = [
  { href: '/submit', label: 'ส่งใบแจ้งหนี้', roles: ['submitter'] },
  { href: '/results', label: 'ผลการอ่าน', roles: ['submitter', 'reviewer'] },
  { href: '/report', label: 'รายงานรายวัน', roles: ['reviewer'] },
  { href: '/telemetry', label: 'สถานะระบบ', roles: ['admin'] },
];

export const ROLE_LABEL = { submitter: 'พนักงานบัญชี', reviewer: 'ผู้จัดการบัญชี', admin: 'ผู้ดูแลระบบ' };

export const rolesOf = (href) => PAGES.find((p) => p.href === href).roles;

export function homeOf(role) {
  return PAGES.find((p) => p.roles.includes(role))?.href ?? '/login';
}
