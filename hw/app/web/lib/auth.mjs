// สิทธิ์และ session ของ InvoiceFlow · cookie ลงนาม HMAC-SHA256 · ตรวจที่ server ทุกครั้ง
import crypto from 'node:crypto';
import { cookies } from 'next/headers';
import { pool, verifyPassword } from './db.mjs';

export const COOKIE = 'if_session';
const MAX_AGE = 12 * 60 * 60; // วินาที

// ไม่มี SESSION_SECRET → สุ่มต่อ process (รีสตาร์ตแล้วต้องล็อกอินใหม่) · ไม่เก็บ key ในโค้ด
// เก็บบน globalThis: Next bundle โมดูลนี้แยกให้หน้าเว็บกับ API ถ้าสุ่มต่อโมดูล cookie จาก /api/login จะใช้กับหน้าเว็บไม่ได้
const SECRET = process.env.SESSION_SECRET
  || (globalThis.__invoiceflowSessionSecret ??= crypto.randomBytes(32).toString('hex'));
const ROLES = ['submitter', 'reviewer', 'admin']; // G12

function safeEqual(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

const sign = (body) => crypto.createHmac('sha256', SECRET).update(body).digest('base64url');

// ตรวจรหัสกับตาราง users (บัญชีสร้างโดย seedUsers) · คืน {username, role, unit} หรือ null
export async function checkLogin(username, password) {
  const { rows } = await pool.query('SELECT username, password_hash, role, unit FROM users WHERE username = $1',
    [String(username ?? '')]);
  const u = rows[0];
  if (!u || !verifyPassword(String(password ?? ''), u.password_hash)) return null;
  return { username: u.username, role: u.role, unit: u.unit };
}

// token = base64url(JSON {u, role, unit, exp}).HMAC
export function makeToken(user, now = Date.now()) {
  const data = { u: user.username, role: user.role, unit: user.unit, exp: Math.floor(now / 1000) + MAX_AGE };
  const body = Buffer.from(JSON.stringify(data)).toString('base64url');
  return `${body}.${sign(body)}`;
}

export function readToken(token, now = Date.now()) {
  const [body, sig] = String(token || '').split('.');
  if (!body || !sig || !safeEqual(sig, sign(body))) return null;
  try {
    const { u, role, unit, exp } = JSON.parse(Buffer.from(body, 'base64url').toString());
    if (!u || !ROLES.includes(role) || !(exp * 1000 > now)) return null;
    return { username: u, role, unit: unit ?? null };
  } catch {
    return null;
  }
}

export const cookieOptions = { httpOnly: true, sameSite: 'lax', path: '/', maxAge: MAX_AGE };

// คืน {username, role, unit} หรือ null
export async function getUser() {
  const jar = await cookies();
  return readToken(jar.get(COOKIE)?.value);
}

// คืนผู้ใช้เมื่อมีบทบาทตรง มิฉะนั้น null (หน้าเว็บ redirect /login · API ใช้ guard)
export async function requireRole(...roles) {
  const user = await getUser();
  return user && roles.includes(user.role) ? user : null;
}

// สำหรับ API · {user} หรือ {deny: Response 401/403}
export async function guard(...roles) {
  const user = await getUser();
  if (!user) return { deny: Response.json({ error: 'กรุณาเข้าสู่ระบบ' }, { status: 401 }) };
  if (!roles.includes(user.role)) return { deny: Response.json({ error: 'ไม่มีสิทธิ์' }, { status: 403 }) };
  return { user };
}
