'use client';
import { useState } from 'react';
import { homeOf } from '../components/roles.js';

export default function LoginPage() {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function onSubmit(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    const form = new FormData(e.currentTarget);
    try {
      const res = await fetch('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: form.get('username'), password: form.get('password') }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'เข้าสู่ระบบไม่สำเร็จ');
      // โหลดหน้าใหม่ทั้งหน้าเพื่อให้เมนูด้านบนเห็น cookie ใหม่
      window.location.assign(homeOf(body.user?.role));
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <section className="card narrow">
      <h1>เข้าสู่ระบบ</h1>
      <form onSubmit={onSubmit} className="stack">
        <label>
          ชื่อผู้ใช้
          <input name="username" data-testid="login-username" autoComplete="username" />
        </label>
        <label>
          รหัสผ่าน
          <input name="password" type="password" data-testid="login-password" autoComplete="current-password" />
        </label>
        <button type="submit" data-testid="login-submit" disabled={busy}>
          {busy ? 'กำลังเข้าสู่ระบบ…' : 'เข้าสู่ระบบ'}
        </button>
        <p className="error" data-testid="login-error" role="alert" hidden={!error}>{error}</p>
      </form>
    </section>
  );
}
