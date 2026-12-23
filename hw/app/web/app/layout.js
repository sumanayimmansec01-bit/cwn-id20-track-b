import './globals.css';
import { getUser } from '../lib/auth.mjs';
import Nav from './components/Nav.js';
import BuildStamp from './components/BuildStamp.js';

export const dynamic = 'force-dynamic';

export const metadata = { title: 'InvoiceFlow · อ่านใบแจ้งหนี้และตรวจยอด' };
export const viewport = { width: 'device-width', initialScale: 1 };

export default async function RootLayout({ children }) {
  const user = await getUser();
  return (
    <html lang="th">
      <body>
        <Nav user={user} />
        <main className="page">{children}</main>
        <BuildStamp />
      </body>
    </html>
  );
}
