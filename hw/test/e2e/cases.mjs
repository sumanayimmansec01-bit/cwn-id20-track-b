// ทุก Test Case อยู่ที่นี่ที่เดียว ใช้ทั้งรันจริงและสร้าง TEST-PLAN.md
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { expect } from '@playwright/test';

export const D = JSON.parse(fs.readFileSync(new URL('./data.json', import.meta.url)));
const PASS = 'Hw-test-pass', KEY = { 'X-Test-Key': 'hw-test-key' }, FINAL = ['OK', 'WARN', 'ALERT', 'INVALID', 'ERROR'];
const JPG = fs.readFileSync(new URL('./pixel.jpg', import.meta.url));
const f = (name, size, ext = 'jpg') => ({ name: `${name}.${ext}`, mimeType: ext === 'gif' ? 'image/gif' : 'image/jpeg',
  buffer: size ? Buffer.concat([JPG, Buffer.alloc(size - JPG.length)]) : JPG });
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const many = (n, base = D.ok, tag = 'i') => Array.from({ length: n }, (_, i) => f(`${base}_${tag}${i + 1}`));

export async function reset(p) { expect((await p.request.post('/api/test/reset', { headers: KEY })).status()).toBeLessThan(300); }
const pause = async (p, paused) => expect((await p.request.post('/api/test/dispatcher', { headers: KEY, data: { paused } })).status()).toBeLessThan(300);
async function login(p, u, pw = PASS) {
  await p.context().clearCookies(); await p.goto('/login');
  await p.getByTestId('login-username').fill(u); await p.getByTestId('login-password').fill(pw); await p.getByTestId('login-submit').click();
  if (pw === PASS) await p.waitForURL(x => !x.pathname.startsWith('/login'));
}
async function submit(p, files, urgent = false) { // คืน status ของ API หรือ 0 เมื่อหน้าเว็บปฏิเสธเอง
  await p.goto('/submit'); await p.getByTestId('submit-files').setInputFiles(files);
  if (urgent) await p.getByTestId('submit-urgent').check();
  let res = null; const on = r => { if (r.request().method() === 'POST' && r.url().includes('/api/submit')) res = r; };
  p.on('response', on); await p.getByTestId('submit-send').click();
  await expect.poll(async () => !!res || await p.getByTestId('submit-error').isVisible(), { timeout: 30000 }).toBeTruthy();
  p.off('response', on); return { status: res ? res.status() : 0, headers: res ? res.headers() : {} };
}
const accepted = r => { expect(r.status).toBeGreaterThanOrEqual(200); expect(r.status).toBeLessThan(300); };
const rejected = async (p, r) => { expect(r.status === 0 || r.status >= 400).toBeTruthy(); await expect(p.getByTestId('submit-error')).toBeVisible(); await expect(p.getByTestId('submit-error')).not.toBeEmpty(); };
const rows = p => p.getByTestId('result-row').evaluateAll(els => els.map(e => ({ ...e.dataset })));
async function settle(p, n, timeout = 60000) {
  await p.goto('/results');
  await expect.poll(async () => (await rows(p)).filter(r => FINAL.includes(r.status)).length, { timeout }).toBe(n);
  return rows(p);
}
const by = (rs, name) => rs.find(r => r.item === `${name}.jpg`);
const report = async (p, unit = 'U1') => { await p.goto('/report'); const r = p.locator(`[data-testid=report-row][data-unit=${unit}]`); await expect(r).toHaveCount(1); return r.evaluate(e => ({ ...e.dataset })); };
async function override(p, name, status, reason) {
  await p.goto('/results'); await p.locator(`[data-testid=result-row][data-item="${name}.jpg"]`).getByTestId('override-open').click();
  await p.getByTestId('override-status').selectOption(status); await p.getByTestId('override-reason').fill(reason); await p.getByTestId('override-submit').click();
}
const compose = (...a) => execFileSync('docker', ['compose', ...(process.env.COMPOSE_ARGS || '').split(' ').filter(Boolean), ...a], { cwd: new URL('../../app/', import.meta.url), stdio: 'pipe' });
// เศษส่วนเล็กที่สุดที่ปัดครึ่งขึ้นแล้วได้ค่า tenths ที่ต้องการ
export function frac(tenths) { for (let n = 1; n < 400; n++) for (let k = 0; k <= n; k++) if (Math.floor((2000 * k + n) / (2 * n)) === tenths) return [k, n - k]; }
const red = async (p, tenths, want) => {
  const [ok, bad] = frac(tenths); await login(p, 'staff1');
  const all = [...many(ok, D.ok, 'k'), ...many(bad, D.alert, 'x')];
  for (let i = 0; i < all.length; i += 30) accepted(await submit(p, all.slice(i, i + 30)));
  await settle(p, all.length, 90000); await login(p, 'reviewer1'); const r = await report(p);
  expect(r.okRate).toBe((tenths / 10).toFixed(1)); expect(r.alert).toBe(want);
};
const setup1 = async p => { await login(p, 'staff1'); accepted(await submit(p, [f(D.alert)])); await settle(p, 1); await login(p, 'reviewer1'); };
const c = (id, title, expected, covers, run) => ({ id, title, expected, covers, run });

export const cases = [
  c('TC-SYS-1', 'เปิดระบบและตรวจ /api/health', '200 และ {"status":"ok"}', 'FR-15', async p => {
    const r = await p.request.get('/api/health'); expect(r.status()).toBe(200); expect((await r.json()).status).toBe('ok'); await p.goto('/login'); await expect(p.getByTestId('login-submit')).toBeVisible(); }),
  c('TC-SYS-2', 'API ทดสอบต้องมี key', 'ไม่มี key ถูกปฏิเสธ 401/403', 'FR-15', async p => {
    await p.goto('/login'); expect([401, 403]).toContain((await p.request.post('/api/test/reset')).status()); }),
  c('TC-SYS-3', 'build-stamp อยู่ทุกหน้า', 'มีป้ายเครื่อง โหมด commit แบบสั้น และเวลา UTC ปัจจุบัน', 'FR-15 FR-17', async p => {
    const chk = async () => { const s = p.getByTestId('build-stamp'); await expect(s).toContainText(D.tag); await expect(s).toContainText('mock');
      const t = await s.innerText(), u = t.match(/(\d{4}-\d\d-\d\d)[T ](\d\d:\d\d:\d\d)/); expect(t).toMatch(/\b[0-9a-f]{7,12}\b/); expect(Math.abs(Date.parse(`${u[1]}T${u[2]}Z`) - Date.now())).toBeLessThan(120000); };
    await p.goto('/login'); await chk(); await login(p, 'staff1'); for (const x of ['/submit', '/results']) { await p.goto(x); await chk(); }
    await login(p, 'reviewer1'); await p.goto('/report'); await chk(); await login(p, 'admin1'); await p.goto('/telemetry'); await chk(); }),
  c('TC-AUTH-1', 'ล็อกอินครบ 4 บัญชี', 'เข้าได้ทุกบัญชี', 'FR-01', async p => { for (const u of ['staff1', 'staff2', 'reviewer1', 'admin1']) await login(p, u); }),
  c('TC-AUTH-2', 'รหัสผ่านผิด', 'อยู่หน้าเดิมและแสดง login-error', 'FR-01', async p => { await login(p, 'staff1', 'wrong-pass'); await expect(p.getByTestId('login-error')).toBeVisible(); expect(new URL(p.url()).pathname).toBe('/login'); }),
  ...D.rules.map(([id, name, st, why, cov]) => c(id, `\`${name}.jpg\` (${why})`, st, `${cov} FR-08`, async p => { await login(p, 'staff1'); accepted(await submit(p, [f(name)])); expect((await settle(p, 1))[0].status).toBe(st); })),
  c('TC-G1-1', 'ชุด 30 รายการ', 'รับ และได้สถานะครบใน 60 วินาที', 'BR-G1 FR-02', async p => { await login(p, 'staff1'); accepted(await submit(p, many(30))); expect((await settle(p, 30)).every(r => r.status === 'OK')).toBeTruthy(); }),
  c('TC-G1-2', 'ชุด 31 รายการ', 'ปฏิเสธทั้งชุด ไม่บันทึก', 'BR-G1 FR-04', async p => { await login(p, 'staff1'); await rejected(p, await submit(p, many(31))); await p.goto('/results'); expect(await rows(p)).toHaveLength(0); }),
  c('TC-G1-3', 'ชุด 0 รายการ', 'ปฏิเสธ', 'BR-G1 FR-04', async p => { await login(p, 'staff1'); await p.goto('/submit'); const b = p.getByTestId('submit-send'); if (await b.isEnabled()) { await b.click(); await expect(p.getByTestId('submit-error')).toBeVisible(); } await p.goto('/results'); expect(await rows(p)).toHaveLength(0); }),
  c('TC-G1-4', 'ชุด 29 รายการ', 'รับครบ', 'BR-G1', async p => { await login(p, 'staff1'); accepted(await submit(p, many(29))); await settle(p, 29); }),
  c('TC-G2-1', 'ไฟล์ 5,242,880 ไบต์', 'รับ', 'BR-G2', async p => { await login(p, 'staff1'); accepted(await submit(p, [f(D.ok, 5242880)])); expect((await settle(p, 1))[0].status).toBe('OK'); }),
  c('TC-G2-2', 'ไฟล์ 5,242,881 ไบต์ปนกับไฟล์ปกติ', 'ปฏิเสธทั้งชุด', 'BR-G2 FR-04', async p => { await login(p, 'staff1'); await rejected(p, await submit(p, [f(D.ok), f(`${D.ok}_big`, 5242881)])); await p.goto('/results'); expect(await rows(p)).toHaveLength(0); }),
  c('TC-G2-3', 'ไฟล์ .gif ปนกับไฟล์ปกติ', 'ปฏิเสธทั้งชุด', 'BR-G2 FR-04', async p => { await login(p, 'staff1'); await rejected(p, await submit(p, [f(D.ok), f(`${D.ok}_g`, 0, 'gif')])); await p.goto('/results'); expect(await rows(p)).toHaveLength(0); }),
  c('TC-G2-4', 'ไฟล์ 5,242,879 ไบต์', 'รับ', 'BR-G2', async p => { await login(p, 'staff1'); accepted(await submit(p, [f(D.ok, 5242879)])); expect((await settle(p, 1))[0].status).toBe('OK'); }),
  c('TC-G2-5', 'ไฟล์ .png', 'รับ และได้สถานะตามชื่อไฟล์', 'BR-G2 FR-02', async p => { await login(p, 'staff1'); accepted(await submit(p, [{ name: `${D.ok}.png`, mimeType: 'image/png', buffer: PNG }])); expect((await settle(p, 1))[0].status).toBe('OK'); }),
  c('TC-G3-1', 'ชุดด่วน 5 รายการ', 'รับ และ data-urgent = true', 'BR-G3 FR-03', async p => { await login(p, 'staff1'); accepted(await submit(p, many(5), true)); expect((await settle(p, 5)).every(r => r.urgent === 'true')).toBeTruthy(); }),
  c('TC-G3-2', 'ชุดด่วน 6 รายการ', 'ปฏิเสธทั้งชุด', 'BR-G3 FR-03 FR-04', async p => { await login(p, 'staff1'); await rejected(p, await submit(p, many(6), true)); await p.goto('/results'); expect(await rows(p)).toHaveLength(0); }),
  c('TC-G3-3', 'ชุดด่วน 4 รายการ', 'รับ', 'BR-G3 FR-03', async p => { await login(p, 'staff1'); accepted(await submit(p, many(4), true)); await settle(p, 4); }),
  c('TC-G4-1', 'หยุด Dispatcher → ปกติ 10 + ด่วน 5 + 5 → เปิด', 'ด่วนติดกันไม่เกิน 4 และด่วนหมดก่อนปกติรายการที่ 3', 'BR-G4 FR-05', async p => {
    await login(p, 'staff1'); await pause(p, true); accepted(await submit(p, many(10, D.ok, 'n'))); accepted(await submit(p, many(5, D.ok, 'u'), true)); accepted(await submit(p, many(5, D.ok, 'v'), true)); await pause(p, false);
    const s = (await settle(p, 20)).sort((a, b) => a.seq - b.seq); expect(s.map(r => +r.seq)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
    expect(s.map(r => r.urgent === 'true' ? 'u' : 'n').join('')).toBe('uuuunuuuunuunnnnnnnn');
    expect(s.filter(r => r.urgent === 'false').map(r => r.item)).toEqual(many(10, D.ok, 'n').map(x => x.name));
    expect(s.filter(r => r.urgent === 'true').map(r => r.item)).toEqual([...many(5, D.ok, 'u'), ...many(5, D.ok, 'v')].map(x => x.name)); }),
  c('TC-G4-2', 'มีแต่ด่วน 10 รายการ ไม่มีปกติรอ', 'หยิบด่วนติดกันได้ครบ 10', 'BR-G4 FR-05', async p => { await login(p, 'staff1'); await pause(p, true); for (const t of ['u', 'v']) accepted(await submit(p, many(5, D.ok, t), true)); await pause(p, false); const s = await settle(p, 10); expect(s.map(r => +r.seq).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]); }),
  c('TC-G5-1', 'ล้มเหลว 2 ครั้งแล้วสำเร็จ (fail2)', 'ได้ OK และ data-attempts = 3', 'BR-G5 FR-06', async p => { await login(p, 'staff1'); accepted(await submit(p, [f(`${D.ok}_fail2`)])); const [r] = await settle(p, 1); expect([r.status, r.attempts]).toEqual(['OK', '3']); expect(r.requestId).toMatch(/^[0-9a-f]{32}$/); }),
  c('TC-G5-2', 'poison ปนกับรายการปกติ 3 รายการ', 'poison = ERROR attempts 3 · ที่เหลือ OK', 'BR-G5 FR-06', async p => { await login(p, 'staff1'); accepted(await submit(p, [f(`${D.ok}_poison`), ...many(3)])); const s = await settle(p, 4); const x = by(s, `${D.ok}_poison`); expect([x.status, x.attempts]).toEqual(['ERROR', '3']); expect(s.filter(r => r.status === 'OK')).toHaveLength(3); }),
  c('TC-G5-3', 'ส่งรายการ ERROR ใหม่', 'เกิดรายการใหม่ในคิว', 'FR-10', async p => { await login(p, 'staff1'); accepted(await submit(p, [f(`${D.ok}_poison`)])); await settle(p, 1); await p.getByTestId('result-row').getByRole('button', { name: /ส่งใหม่|ส่งซ้ำ|ส่งอีก/ }).click(); await expect.poll(async () => (await rows(p)).length).toBe(2); }),
  c('TC-G6-1', 'คิวปกติค้าง 200 แล้วส่งเพิ่ม', '200 รับ · 201 ได้ 429 + Retry-After 60 · ด่วนยังรับ', 'BR-G6 FR-04 FR-13', async p => {
    await login(p, 'staff1'); await pause(p, true); for (let i = 0; i < 6; i++) accepted(await submit(p, many(30, D.ok, `b${i}_`))); accepted(await submit(p, many(20, D.ok, 'c')));
    const r = await submit(p, [f(`${D.ok}_over`)]); expect(r.status).toBe(429); expect(r.headers['retry-after']).toBe('60'); await expect(p.getByTestId('submit-error')).toBeVisible();
    accepted(await submit(p, [f(`${D.ok}_urgent`)], true)); await login(p, 'admin1'); await p.goto('/telemetry'); await expect(p.getByTestId('telemetry-pending')).toContainText('200'); }),
  c('TC-G6-2', 'คิวปกติรวมเป็น 199 พอดี แล้วส่งอีก 1 และอีก 1', '199 รับ · 200 รับ · 201 ได้ 429', 'BR-G6', async p => {
    await login(p, 'staff1'); await pause(p, true); for (let i = 0; i < 6; i++) accepted(await submit(p, many(30, D.ok, `b${i}_`))); accepted(await submit(p, many(19, D.ok, 'c')));
    accepted(await submit(p, [f(`${D.ok}_p200`)])); expect((await submit(p, [f(`${D.ok}_p201`)])).status).toBe(429); }),
  c('TC-G6-3', 'คิวปกติ 190 แล้วส่ง 30 (เกินเพดาน 20)', '429 และ Retry-After = 180', 'BR-G6', async p => {
    await login(p, 'staff1'); await pause(p, true); for (let i = 0; i < 6; i++) accepted(await submit(p, many(30, D.ok, `b${i}_`))); accepted(await submit(p, many(10, D.ok, 'c')));
    const r = await submit(p, many(30, D.ok, 'd')); expect([r.status, r.headers['retry-after']]).toEqual([429, '180']); }),
  c('TC-G8-1', 'เหตุผล 9 ตัวอักษร (มีช่องว่างหัวท้าย)', 'ปฏิเสธ สถานะเดิมอยู่', 'BR-G8 FR-09', async p => { await setup1(p); await override(p, D.alert, 'OK', '  123456789  '); await expect(p.getByTestId('override-error')).toBeVisible(); await p.goto('/results'); await expect.poll(async () => (await rows(p)).length).toBe(1); expect((await rows(p))[0].status).toBe('ALERT'); }),
  c('TC-G8-2', 'เหตุผลไทย 10 code point พอดี', 'รับ และเก็บสถานะเดิม ผู้แก้ และเหตุผล', 'BR-G8 FR-09', async p => { await setup1(p); const t = 'ตรวจแล้วนะ'; expect([...t].length).toBe(10); await override(p, D.alert, 'OK', t); await expect.poll(async () => (await rows(p))[0].status).toBe('OK'); expect((await rows(p))[0].originalStatus).toBe('ALERT');
    const j = JSON.stringify(await (await p.request.get('/api/items')).json()); expect(j).toContain('reviewer1'); expect(j).toContain(t); }),
  c('TC-G8-3', 'เหตุผล 11 ตัวอักษร', 'รับ', 'BR-G8 FR-09', async p => { await setup1(p); await override(p, D.alert, 'WARN', '12345678901'); await expect.poll(async () => (await rows(p))[0].status).toBe('WARN'); }),
  c('TC-G9-1', 'OK 1 · ALERT 2 · INVALID 1', 'อัตรา 33.3 ไม่นับ INVALID · total 4', 'BR-G9 FR-11', async p => { await login(p, 'staff1'); accepted(await submit(p, [f(D.ok), ...many(2, D.alert), f(D.invalid)])); await settle(p, 4); await login(p, 'reviewer1'); const r = await report(p); expect([r.okRate, r.total, r.nOk, r.nAlert, r.nInvalid]).toEqual(['33.3', '4', '1', '2', '1']); }),
  c('TC-G9-2', 'ไม่มีรายการที่เป็นตัวหาร', 'NA และไม่แดง', 'BR-G9 FR-11', async p => { await login(p, 'staff1'); accepted(await submit(p, [f(D.invalid)])); await settle(p, 1); await login(p, 'reviewer1'); for (const u of ['U1', 'U2']) { const r = await report(p, u); expect([r.okRate, r.alert]).toEqual(['NA', 'none']); } }),
  c('TC-G9-3', 'แก้ผล ALERT เป็น OK', 'อัตราเปลี่ยนจาก 0.0 เป็น 100.0', 'BR-G9 FR-11', async p => { await setup1(p); expect((await report(p)).okRate).toBe('0.0'); await override(p, D.alert, 'OK', 'ตรวจกับต้นฉบับแล้ว'); await expect.poll(async () => (await rows(p))[0].status).toBe('OK'); expect((await report(p)).okRate).toBe('100.0'); }),
  c('TC-G9-4', 'OK 1 · ALERT 1 · ERROR 1', 'อัตรา 50.0 ไม่นับ ERROR · total 3', 'BR-G9 FR-11', async p => { await login(p, 'staff1'); accepted(await submit(p, [f(D.ok), f(D.alert), f(`${D.ok}_poison`)])); await settle(p, 3); await login(p, 'reviewer1'); const r = await report(p); expect([r.okRate, r.total, r.nError]).toEqual(['50.0', '3', '1']); }),
  c('TC-G9-5', 'OK 1 จาก 16 รายการ (6.25%)', 'ปัดครึ่งขึ้นเป็น 6.3', 'BR-G9', async p => { await login(p, 'staff1'); accepted(await submit(p, [f(D.ok), ...many(15, D.alert)])); await settle(p, 16); await login(p, 'reviewer1'); expect((await report(p)).okRate).toBe('6.3'); }),
  c('TC-G10-1', `อัตรา ${((D.redline - 1) / 10).toFixed(1)}`, 'แดง', 'BR-G10', p => red(p, D.redline - 1, 'red')),
  c('TC-G10-2', `อัตรา ${(D.redline / 10).toFixed(1)}`, 'ไม่แดง', 'BR-G10', p => red(p, D.redline, 'none')),
  c('TC-G10-3', `อัตรา ${((D.redline + 1) / 10).toFixed(1)}`, 'ไม่แดง', 'BR-G10', p => red(p, D.redline + 1, 'none')),
  c('TC-G11-1', 'ดาวน์โหลด CSV', 'หัวคอลัมน์ตรง และตัวเลขตรงกับ report-row', 'BR-G11 FR-12', async p => {
    await login(p, 'staff1'); accepted(await submit(p, [f(D.ok), f(D.alert)])); await settle(p, 2); await login(p, 'reviewer1'); const r = await report(p); const date = await p.getByTestId('report-date').inputValue();
    const [d] = await Promise.all([p.waitForEvent('download'), p.getByTestId('report-export-csv').click()]); const L = fs.readFileSync(await d.path(), 'utf8').trim().split(/\r?\n/);
    expect(L[0]).toBe('date,unit,total,ok,warn,alert,invalid,error,ok_rate'); expect(L).toContain([date, 'U1', r.total, r.nOk, r.nWarn, r.nAlert, r.nInvalid, r.nError, r.okRate].join(',')); }),
  c('TC-G12-1', 'staff2 เปิดผลของ U1', 'ไม่เห็นรายการของ U1', 'BR-G12 FR-14', async p => { await login(p, 'staff1'); accepted(await submit(p, [f(D.ok)])); await settle(p, 1); await login(p, 'staff2'); accepted(await submit(p, [f(D.alert)])); const s = await settle(p, 1); expect(s.map(r => r.unit)).toEqual(['U2']); await login(p, 'reviewer1'); await p.goto('/results'); await expect.poll(async () => (await rows(p)).length).toBe(2); }),
  c('TC-G12-2', 'admin1 ส่งงานและแก้ผล', 'API ตอบ 401/403', 'BR-G12 FR-14', async p => { await login(p, 'admin1'); expect([401, 403]).toContain((await p.request.post('/api/submit', { multipart: { files: f(D.ok), urgent: 'false' } })).status()); expect([401, 403]).toContain((await p.request.post('/api/items/1/override', { data: { status: 'OK', reason: '1234567890' } })).status()); }),
  c('TC-G12-3', 'staff1 เปิด /telemetry และ /report', 'กลับ /login หรือ 403', 'BR-G12 FR-14', async p => { await login(p, 'staff1'); for (const x of ['/telemetry', '/report']) { const r = await p.goto(x); await p.waitForTimeout(500); expect(r.status() === 403 || new URL(p.url()).pathname === '/login').toBeTruthy(); } }),
  c('TC-G12-4', 'staff1 เห็นปุ่มแก้ผลหรือไม่', 'ไม่มีปุ่ม และ API ตอบ 401/403', 'BR-G12 BR-G8 FR-14', async p => { await login(p, 'staff1'); accepted(await submit(p, [f(D.alert)])); await settle(p, 1); await expect(p.getByTestId('override-open')).toHaveCount(0); expect([401, 403]).toContain((await p.request.post('/api/items/1/override', { data: { status: 'OK', reason: '1234567890' } })).status()); }),
  c('TC-UI-1', 'ลำดับในหน้า /results', 'รายการใหม่อยู่บน อยู่ในหน้าเดียว', 'FR-07', async p => { await login(p, 'staff1'); for (const t of ['x', 'y']) accepted(await submit(p, many(30, D.ok, t))); const s = await settle(p, 60); expect(s[0].item).toContain('_y'); expect(s[59].item).toContain('_x'); }),
  c('TC-LB-1', 'ส่ง 30 รายการผ่าน NGINX', 'upstream-row 2 แถว data-count > 0 ทั้งคู่ และทุก request_id อยู่ใน nginx_access.log', 'FR-13 FR-16', async p => { await login(p, 'staff1'); accepted(await submit(p, many(30))); await settle(p, 30); await login(p, 'admin1'); await p.goto('/telemetry'); await expect(p.getByTestId('upstream-row')).toHaveCount(2); const s = await p.getByTestId('upstream-row').evaluateAll(e => e.map(x => +x.dataset.count)); expect(s.every(n => n > 0)).toBeTruthy(); expect(s[0] + s[1]).toBe(30);
    const log = fs.readFileSync(new URL('../../app/logs/nginx_access.log', import.meta.url), 'utf8'); await login(p, 'staff1'); const rs = await settle(p, 30);
    expect(rs.every(r => log.includes(`${r.requestId}|`))).toBeTruthy(); expect(new Set(rs.map(r => r.upstream)).size).toBe(2); }),
  c('TC-LB-2', 'หยุด mock-ai-1 แล้วส่ง 20 รายการ', 'ไม่มี ERROR', 'FR-16', async p => { compose('stop', '-t', '1', 'mock-ai-1'); try { await p.waitForTimeout(10000); await login(p, 'staff1'); accepted(await submit(p, many(20))); expect((await settle(p, 20)).every(r => r.status === 'OK')).toBeTruthy(); } finally { compose('start', 'mock-ai-1'); await p.waitForTimeout(12000); } }),
];
