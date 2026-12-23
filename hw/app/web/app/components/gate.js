import { redirect } from 'next/navigation';
import { requireRole } from '../../lib/auth.mjs';
import { rolesOf } from './roles.js';

// ตรวจสิทธิ์ที่ server ก่อนแสดงหน้า · ไม่มีสิทธิ์หรือยังไม่ล็อกอิน → /login
export async function gate(href) {
  const user = await requireRole(...rolesOf(href));
  if (!user) redirect('/login');
  return user;
}
