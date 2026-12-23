// node --test web/lib/rules.test.mjs · ค่าขอบทุกจุดใน docs/TEST-DATA.md ทั้ง bug=false และ bug=true
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeStatus, validateBatch, retryAfter, okRate, isRed, validReason } from './rules.mjs';

// สร้าง answer จากชื่อไฟล์ตามรูปแบบจำลอง (PROBLEM.md หัวข้อ 4)
function mockAnswer(name) {
  const m = /^n(\d+)_v(\d+)_g(\d+)_m(\d)/.exec(name) ?? [null, '10000', '700', '10700', '0'];
  const nulls = Number(m[4]);
  const a = { net_c: Number(m[1]), vat_c: Number(m[2]), gross_c: m[3] === '0' ? null : Number(m[3]), conf_pct: 90 };
  ['invoice_no', 'invoice_date', 'seller', 'client'].forEach((f, i) => { a[f] = i < nulls ? null : 'MOCK'; });
  return a;
}
const st = (name, bug) => computeStatus(mockAnswer(name), { bug }).status;

// [ไฟล์, ผลถูก, ผลใน bug mode]
const STATUS_CASES = [
  ['n10000_v700_g10700_m0.jpg', 'OK', 'OK'],          // R1 D=0
  ['n10000_v700_g10701_m0.jpg', 'OK', 'ALERT'],       // R1 D=1 · บั๊ก 1
  ['n10000_v700_g10702_m0.jpg', 'ALERT', 'ALERT'],    // R1 D=2
  ['n934579_v65420_g999999_m0.jpg', 'OK', 'OK'],      // R2
  ['n934579_v65421_g1000000_m0.jpg', 'WARN', 'OK'],   // R2 เท่ากับ · บั๊ก 2
  ['n934579_v65422_g1000001_m0.jpg', 'WARN', 'WARN'], // R2
  ['n10000_v700_g10700_m1.jpg', 'WARN', 'WARN'],      // R3
  ['n10000_v700_g10700_m2.jpg', 'ALERT', 'ALERT'],    // R3
  ['n0_v0_g0_m0.jpg', 'INVALID', 'INVALID'],          // R4 null
  ['n1_v0_g1_m0.jpg', 'OK', 'OK'],                    // R4
  ['n2_v0_g2_m0.jpg', 'OK', 'OK'],                    // R4
  ['n10000_v700_g10698_m0.jpg', 'ALERT', 'ALERT'],    // R1 ด้านขาด
  ['n934579_v65421_g1000000_m2.jpg', 'ALERT', 'ALERT'], // G7
  ['n10000_v700_g0_m2.jpg', 'INVALID', 'INVALID'],    // G7
  ['scan.jpg', 'OK', 'OK'],                           // ค่าตั้งต้น
  ['n10000_v700_g10700_m0_fail2.jpg', 'OK', 'OK'],    // G5 ผลหลังสำเร็จครั้งที่ 3
];

for (const [name, want, wantBug] of STATUS_CASES) {
  test(`R/G7 ${name} → ${want} · bug → ${wantBug}`, () => {
    assert.equal(st(name, false), want);
    assert.equal(st(name, true), wantBug);
  });
}

test('R4 gross_c ≤ 0 และ answer null → INVALID · reasons ระบุกติกา', () => {
  assert.equal(computeStatus({ ...mockAnswer('scan.jpg'), gross_c: -5 }).status, 'INVALID');
  assert.equal(computeStatus(null).status, 'INVALID');
  const r = computeStatus(mockAnswer('n934579_v65421_g1000000_m2.jpg'));
  assert.deepEqual(r.reasons.map((s) => s.slice(0, 2)), ['R2', 'R3']);
  assert.deepEqual(computeStatus(mockAnswer('scan.jpg')).reasons, []);
});

const files = (n, size = 1000, ext = 'jpg') => Array.from({ length: n }, (_, i) => ({ name: `f${i}.${ext}`, size }));

test('G1 ขนาดชุด 0 · 1 · 29 · 30 · 31', () => {
  for (const bug of [false, true]) {
    assert.notEqual(validateBatch([], false, { bug }), null);
    assert.equal(validateBatch(files(1), false, { bug }), null);
    assert.equal(validateBatch(files(29), false, { bug }), null);
    assert.equal(validateBatch(files(30), false, { bug }), null);
    assert.notEqual(validateBatch(files(31), false, { bug }), null);
  }
});

test('G2 ขนาด 5,242,879 · 5,242,880 · 5,242,881 · .gif ปฏิเสธทั้งชุด · PNG รับ', () => {
  for (const bug of [false, true]) {
    assert.equal(validateBatch(files(1, 5_242_879), false, { bug }), null);
    assert.equal(validateBatch(files(1, 5_242_880), false, { bug }), null);
    assert.notEqual(validateBatch(files(1, 5_242_881), false, { bug }), null);
    assert.notEqual(validateBatch([...files(3), { name: 'x.gif', size: 10 }], false, { bug }), null);
    assert.equal(validateBatch(files(2, 10, 'PNG'), false, { bug }), null);
  }
});

test('G3 ด่วน 4 · 5 · 6 (bug: 6 ถูกรับ · 7 ปฏิเสธ)', () => {
  assert.equal(validateBatch(files(4), true), null);
  assert.equal(validateBatch(files(5), true), null);
  assert.notEqual(validateBatch(files(6), true), null);
  assert.equal(validateBatch(files(6), false), null); // ชุดปกติ 6 รับ
  assert.equal(validateBatch(files(5), true, { bug: true }), null);
  assert.equal(validateBatch(files(6), true, { bug: true }), null); // บั๊ก 3
  assert.notEqual(validateBatch(files(7), true, { bug: true }), null);
});

test('G6 P+n = 199 · 200 · 201 และสูตร Retry-After', () => {
  assert.equal(retryAfter(0, 199), null);
  assert.equal(retryAfter(0, 200), null);
  assert.equal(retryAfter(200, 1), 60);
  assert.equal(retryAfter(200, 8), 60);
  assert.equal(retryAfter(200, 9), 120);
  assert.equal(retryAfter(195, 30), 240); // ⌈25÷8⌉ = 4
});

test('G8 เหตุผล 9 · 10 · 11 code point (ไทยมีสระ/วรรณยุกต์ · ตัดช่องว่าง)', () => {
  assert.equal(validReason('แก้ไขยอดร'), false);     // 9
  assert.equal(validReason('แก้ไขยอดรว'), true);     // 10
  assert.equal(validReason('แก้ไขยอดรวม'), true);    // 11
  assert.equal(validReason('   แก้ไขยอดร   '), false); // 9 หลังตัด
  assert.equal(validReason('abcdefgh😀'), false);    // 9 code point แต่ .length = 10
  assert.equal(validReason('abcdefghi😀'), true);
  assert.equal(validReason(null), false);
});

test('G9 อัตราปกติ ปัดครึ่งขึ้น · NA · ไม่นับ INVALID', () => {
  assert.equal(okRate(1, 2, 0), '33.3');
  assert.equal(okRate(2, 1, 0), '66.7');
  assert.equal(okRate(1, 15, 0), '6.3');   // 6.25
  assert.equal(okRate(0, 0, 0), 'NA');
  assert.equal(okRate(5, 0, 0), '100.0');
  assert.equal(okRate(0, 0, 3), '0.0');
  assert.equal(okRate(799, 0, 201), '79.9');
  assert.equal(okRate(4, 0, 1), '80.0');
  assert.equal(okRate(801, 0, 199), '80.1');
  // เพิ่ม n0_v0_g0_m0 (INVALID) แล้วอัตราไม่เปลี่ยน
  const names = ['n10000_v700_g10700_m0.jpg', 'n10000_v700_g10700_m0.jpg', 'n10000_v700_g10700_m0.jpg',
    'n10000_v700_g10700_m0.jpg', 'n10000_v700_g10702_m0.jpg'];
  const rate = (list) => {
    const c = { OK: 0, WARN: 0, ALERT: 0, INVALID: 0 };
    for (const n of list) c[st(n, false)]++;
    return okRate(c.OK, c.WARN, c.ALERT);
  };
  assert.equal(rate(names), '80.0');
  assert.equal(rate([...names, 'n0_v0_g0_m0.jpg']), '80.0');
});

test('G10 แดงเมื่อ < 80.0', () => {
  assert.equal(isRed('79.9'), true);
  assert.equal(isRed('80.0'), false);
  assert.equal(isRed('80.1'), false);
  assert.equal(isRed('100.0'), false);
  assert.equal(isRed('0.0'), true);
  assert.equal(isRed('NA'), false);
});
