import { redirect } from 'next/navigation';
import { getUser } from '../lib/auth.mjs';
import { homeOf } from './components/roles.js';

export const dynamic = 'force-dynamic';

// หน้าแรกพาไปหน้าหลักของแต่ละบทบาท · ยังไม่ล็อกอิน → /login
export default async function Home() {
  redirect(homeOf((await getUser())?.role));
}
