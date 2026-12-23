import fs from 'node:fs'; import { cases, D } from './cases.mjs';
const req = fs.readFileSync('../../docs/REQUIREMENTS.md', 'utf8').split('## User Story')[0];
const ids = [...new Set(req.match(/\b(FR-\d\d|BR-[GR]\d+)\b/g))];
const map = ids.map(i => [i, cases.filter(c => c.covers.split(' ').includes(i)).map(c => c.id)]);
const miss = map.filter(m => !m[1].length).map(m => m[0]); if (miss.length) { console.error('ไม่มี Test Case:', miss); process.exit(1); }
const crit = cases.filter(c => /BR-[GR]/.test(c.covers)).length;
fs.writeFileSync('../TEST-PLAN.md', `# Test Plan · ${D.name}

- **ขอบเขต:** เว็บโหมดจำลอง (\`AI_MODE=mock\`) ผ่านเบราว์เซอร์จริงด้วย Playwright
- **ก่อนทุกข้อ:** เรียก \`POST /api/test/reset\` แต่ละข้อไม่พึ่งผลของข้ออื่น
- **ข้อมูล:** ไฟล์ JPG ที่สร้างเอง ผลมาจากชื่อไฟล์ ตาม [TEST-DATA.md](../docs/TEST-DATA.md)
- **โค้ด:** [e2e/cases.mjs](e2e/cases.mjs) เป็นต้นทางเดียวของตารางนี้และของการรัน
- **ผู้เขียน:** Claude Code

## Exit Criteria

1. ผ่าน **${cases.length} จาก ${cases.length}** Test Case (100%)
2. Test Case ของ BR ผ่าน **${crit} จาก ${crit}** และข้อผิดพลาดรุนแรงสูงค้าง **0** ข้อ
3. รันกับ \`BUG_MODE=1\` แล้วจับกติกาที่ผิดได้ **3 จาก 3**
4. \`/api/health\` ตอบ 200 ภายใน **600 วินาที**

## Test Case (${cases.length} ข้อ)

| รหัส | ทดสอบ | ผลที่คาดหวัง | ครอบคลุม |
|---|---|---|---|
${cases.map(c => `| ${c.id} | ${c.title} | ${c.expected} | ${c.covers.split(' ').join(' · ')} |`).join('\n')}

## Traceability

| Requirement | Test Case |
|---|---|
${map.map(m => `| ${m[0]} | ${m[1].length > 8 ? m[1].slice(0, 8).join(' · ') + ` และอีก ${m[1].length - 8} ข้อ` : m[1].join(' · ')} |`).join('\n')}
`); console.log(D.name, cases.length, 'cases,', ids.length, 'requirements covered');
