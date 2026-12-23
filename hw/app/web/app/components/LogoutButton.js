'use client';

export default function LogoutButton() {
  async function logout() {
    await fetch('/api/logout', { method: 'POST' }).catch(() => {});
    window.location.assign('/login');
  }
  return <button type="button" className="link" onClick={logout}>ออกจากระบบ</button>;
}
