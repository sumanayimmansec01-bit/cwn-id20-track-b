import Link from 'next/link';
import { PAGES, ROLE_LABEL } from './roles.js';
import LogoutButton from './LogoutButton.js';

export default function Nav({ user }) {
  const links = user ? PAGES.filter((p) => p.roles.includes(user.role)) : [];
  return (
    <header className="nav">
      <Link href="/" className="brand">InvoiceFlow</Link>
      <nav>
        {links.map((p) => <Link key={p.href} href={p.href}>{p.label}</Link>)}
      </nav>
      {user ? (
        <div className="who">
          <span>{user.username} · {ROLE_LABEL[user.role]}{user.unit ? ` ${user.unit}` : ''}</span>
          <LogoutButton />
        </div>
      ) : (
        <Link href="/login">เข้าสู่ระบบ</Link>
      )}
    </header>
  );
}
