// API ทดสอบ · เปิดเมื่อ ENABLE_TEST_API=1 และ header X-Test-Key ตรงกับ TEST_KEY
export function testDenied(req) {
  if (process.env.ENABLE_TEST_API !== '1') return Response.json({ error: 'not found' }, { status: 404 });
  const key = process.env.TEST_KEY || 'hw-test-key';
  if (req.headers.get('x-test-key') !== key) return Response.json({ error: 'forbidden' }, { status: 403 });
  return null;
}
