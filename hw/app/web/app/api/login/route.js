import { NextResponse } from 'next/server';
import { checkLogin, makeToken, COOKIE, cookieOptions } from '../../../lib/auth.mjs';

export const dynamic = 'force-dynamic';

// รับ JSON หรือ form · {username, password}
export async function POST(req) {
  const type = req.headers.get('content-type') || '';
  let body = {};
  try {
    body = type.includes('application/json') ? await req.json() : Object.fromEntries(await req.formData());
  } catch {}
  const user = await checkLogin(String(body.username ?? '').trim(), body.password);
  if (!user) {
    return NextResponse.json({ error: 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง' }, { status: 401 });
  }
  const res = NextResponse.json({ user });
  res.cookies.set(COOKIE, makeToken(user), cookieOptions);
  return res;
}
