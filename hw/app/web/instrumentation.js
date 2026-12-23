// Next.js เรียก register() ครั้งเดียวตอนเปิด server · สร้างตาราง บัญชีทดสอบ แล้วเริ่ม Dispatcher
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const { migrate, seedUsers } = await import('./lib/db.mjs');
  const { startDispatcher } = await import('./lib/dispatcher.mjs');
  await migrate();
  await seedUsers();
  await startDispatcher();
}
