# Test Report · InvoiceFlow

- **รันเมื่อ:** 2026-12-23 11:13:34 UTC · 162 วินาที · Playwright กับเว็บโหมดจำลอง (`AI_MODE=mock` · `BUG_MODE=0`)
- **ผ่าน:** 60 จาก 60 Test Case (100.0%)
- **Test Case ของ BR ผ่าน:** 50 จาก 50

| รหัส | ทดสอบ | ผลที่คาดหวัง | ผล | วินาที | ภาพ |
|---|---|---|---|---|---|
| TC-SYS-1 | เปิดระบบและตรวจ /api/health | 200 และ {"status":"ok"} | ผ่าน | 0.4 | [GIF](../evidence/gif/TC-SYS-1.gif) |
| TC-SYS-2 | API ทดสอบต้องมี key | ไม่มี key ถูกปฏิเสธ 401/403 | ผ่าน | 0.2 | [GIF](../evidence/gif/TC-SYS-2.gif) |
| TC-SYS-3 | build-stamp อยู่ทุกหน้า | มีป้ายเครื่อง โหมด commit แบบสั้น และเวลา UTC ปัจจุบัน | ผ่าน | 0.8 | [GIF](../evidence/gif/TC-SYS-3.gif) |
| TC-AUTH-1 | ล็อกอินครบ 4 บัญชี | เข้าได้ทุกบัญชี | ผ่าน | 0.7 | [GIF](../evidence/gif/TC-AUTH-1.gif) |
| TC-AUTH-2 | รหัสผ่านผิด | อยู่หน้าเดิมและแสดง login-error | ผ่าน | 0.4 | [GIF](../evidence/gif/TC-AUTH-2.gif) |
| TC-R1-1 | `n10000_v700_g10700_m0.jpg` (D 0) | OK | ผ่าน | 2.5 | [GIF](../evidence/gif/TC-R1-1.gif) |
| TC-R1-2 | `n10000_v700_g10701_m0.jpg` (D 1) | OK | ผ่าน | 2.5 | [GIF](../evidence/gif/TC-R1-2.gif) |
| TC-R1-3 | `n10000_v700_g10702_m0.jpg` (D 2) | ALERT | ผ่าน | 2.5 | [GIF](../evidence/gif/TC-R1-3.gif) |
| TC-R1-4 | `n10000_v700_g10698_m0.jpg` (D 2 ด้านขาด) | ALERT | ผ่าน | 2.5 | [GIF](../evidence/gif/TC-R1-4.gif) |
| TC-R2-1 | `n934579_v65420_g999999_m0.jpg` (999,999) | OK | ผ่าน | 2.6 | [GIF](../evidence/gif/TC-R2-1.gif) |
| TC-R2-2 | `n934579_v65421_g1000000_m0.jpg` (1,000,000) | WARN | ผ่าน | 2.5 | [GIF](../evidence/gif/TC-R2-2.gif) |
| TC-R2-3 | `n934579_v65422_g1000001_m0.jpg` (1,000,001) | WARN | ผ่าน | 2.5 | [GIF](../evidence/gif/TC-R2-3.gif) |
| TC-R3-1 | `n10000_v700_g10700_m0_h.jpg` (M 0) | OK | ผ่าน | 2.5 | [GIF](../evidence/gif/TC-R3-1.gif) |
| TC-R3-2 | `n10000_v700_g10700_m1.jpg` (M 1) | WARN | ผ่าน | 2.5 | [GIF](../evidence/gif/TC-R3-2.gif) |
| TC-R3-3 | `n10000_v700_g10700_m2.jpg` (M 2) | ALERT | ผ่าน | 2.5 | [GIF](../evidence/gif/TC-R3-3.gif) |
| TC-R4-1 | `n0_v0_g0_m0.jpg` (gross null) | INVALID | ผ่าน | 2.5 | [GIF](../evidence/gif/TC-R4-1.gif) |
| TC-R4-2 | `n1_v0_g1_m0.jpg` (gross 1) | OK | ผ่าน | 2.5 | [GIF](../evidence/gif/TC-R4-2.gif) |
| TC-R4-3 | `n2_v0_g2_m0.jpg` (gross 2) | OK | ผ่าน | 2.5 | [GIF](../evidence/gif/TC-R4-3.gif) |
| TC-PRI-1 | `n934579_v65421_g1000000_m2.jpg` (R2 ชน R3) | ALERT | ผ่าน | 2.5 | [GIF](../evidence/gif/TC-PRI-1.gif) |
| TC-PRI-2 | `n10000_v700_g0_m2.jpg` (R3 ชน R4) | INVALID | ผ่าน | 2.5 | [GIF](../evidence/gif/TC-PRI-2.gif) |
| TC-MOCK-1 | `scan.jpg` (ชื่อไม่ตรงรูปแบบ) | OK | ผ่าน | 2.4 | [GIF](../evidence/gif/TC-MOCK-1.gif) |
| TC-G1-1 | ชุด 30 รายการ | รับ และได้สถานะครบใน 60 วินาที | ผ่าน | 2.5 | [GIF](../evidence/gif/TC-G1-1.gif) |
| TC-G1-2 | ชุด 31 รายการ | ปฏิเสธทั้งชุด ไม่บันทึก | ผ่าน | 0.5 | [GIF](../evidence/gif/TC-G1-2.gif) |
| TC-G1-3 | ชุด 0 รายการ | ปฏิเสธ | ผ่าน | 0.4 | [GIF](../evidence/gif/TC-G1-3.gif) |
| TC-G1-4 | ชุด 29 รายการ | รับครบ | ผ่าน | 2.5 | [GIF](../evidence/gif/TC-G1-4.gif) |
| TC-G2-1 | ไฟล์ 5,242,880 ไบต์ | รับ | ผ่าน | 2.6 | [GIF](../evidence/gif/TC-G2-1.gif) |
| TC-G2-2 | ไฟล์ 5,242,881 ไบต์ปนกับไฟล์ปกติ | ปฏิเสธทั้งชุด | ผ่าน | 0.7 | [GIF](../evidence/gif/TC-G2-2.gif) |
| TC-G2-3 | ไฟล์ .gif ปนกับไฟล์ปกติ | ปฏิเสธทั้งชุด | ผ่าน | 0.5 | [GIF](../evidence/gif/TC-G2-3.gif) |
| TC-G2-4 | ไฟล์ 5,242,879 ไบต์ | รับ | ผ่าน | 2.6 | [GIF](../evidence/gif/TC-G2-4.gif) |
| TC-G2-5 | ไฟล์ .png | รับ และได้สถานะตามชื่อไฟล์ | ผ่าน | 2.5 | [GIF](../evidence/gif/TC-G2-5.gif) |
| TC-G3-1 | ชุดด่วน 5 รายการ | รับ และ data-urgent = true | ผ่าน | 2.5 | [GIF](../evidence/gif/TC-G3-1.gif) |
| TC-G3-2 | ชุดด่วน 6 รายการ | ปฏิเสธทั้งชุด | ผ่าน | 0.5 | [GIF](../evidence/gif/TC-G3-2.gif) |
| TC-G3-3 | ชุดด่วน 4 รายการ | รับ | ผ่าน | 2.5 | [GIF](../evidence/gif/TC-G3-3.gif) |
| TC-G4-1 | หยุด Dispatcher → ปกติ 10 + ด่วน 5 + 5 → เปิด | ด่วนติดกันไม่เกิน 4 และด่วนหมดก่อนปกติรายการที่ 3 | ผ่าน | 3.0 | [GIF](../evidence/gif/TC-G4-1.gif) |
| TC-G4-2 | มีแต่ด่วน 10 รายการ ไม่มีปกติรอ | หยิบด่วนติดกันได้ครบ 10 | ผ่าน | 2.7 | [GIF](../evidence/gif/TC-G4-2.gif) |
| TC-G5-1 | ล้มเหลว 2 ครั้งแล้วสำเร็จ (fail2) | ได้ OK และ data-attempts = 3 | ผ่าน | 2.5 | [GIF](../evidence/gif/TC-G5-1.gif) |
| TC-G5-2 | poison ปนกับรายการปกติ 3 รายการ | poison = ERROR attempts 3 · ที่เหลือ OK | ผ่าน | 2.6 | [GIF](../evidence/gif/TC-G5-2.gif) |
| TC-G5-3 | ส่งรายการ ERROR ใหม่ | เกิดรายการใหม่ในคิว | ผ่าน | 2.7 | [GIF](../evidence/gif/TC-G5-3.gif) |
| TC-G6-1 | คิวปกติค้าง 200 แล้วส่งเพิ่ม | 200 รับ · 201 ได้ 429 + Retry-After 60 · ด่วนยังรับ | ผ่าน | 1.9 | [GIF](../evidence/gif/TC-G6-1.gif) |
| TC-G6-2 | คิวปกติรวมเป็น 199 พอดี แล้วส่งอีก 1 และอีก 1 | 199 รับ · 200 รับ · 201 ได้ 429 | ผ่าน | 1.8 | [GIF](../evidence/gif/TC-G6-2.gif) |
| TC-G6-3 | คิวปกติ 190 แล้วส่ง 30 (เกินเพดาน 20) | 429 และ Retry-After = 180 | ผ่าน | 1.5 | [GIF](../evidence/gif/TC-G6-3.gif) |
| TC-G8-1 | เหตุผล 9 ตัวอักษร (มีช่องว่างหัวท้าย) | ปฏิเสธ สถานะเดิมอยู่ | ผ่าน | 2.8 | [GIF](../evidence/gif/TC-G8-1.gif) |
| TC-G8-2 | เหตุผลไทย 10 code point พอดี | รับ และเก็บสถานะเดิม ผู้แก้ และเหตุผล | ผ่าน | 2.7 | [GIF](../evidence/gif/TC-G8-2.gif) |
| TC-G8-3 | เหตุผล 11 ตัวอักษร | รับ | ผ่าน | 2.7 | [GIF](../evidence/gif/TC-G8-3.gif) |
| TC-G9-1 | OK 1 · ALERT 2 · INVALID 1 | อัตรา 33.3 ไม่นับ INVALID · total 4 | ผ่าน | 2.6 | [GIF](../evidence/gif/TC-G9-1.gif) |
| TC-G9-2 | ไม่มีรายการที่เป็นตัวหาร | NA และไม่แดง | ผ่าน | 2.7 | [GIF](../evidence/gif/TC-G9-2.gif) |
| TC-G9-3 | แก้ผล ALERT เป็น OK | อัตราเปลี่ยนจาก 0.0 เป็น 100.0 | ผ่าน | 2.9 | [GIF](../evidence/gif/TC-G9-3.gif) |
| TC-G9-4 | OK 1 · ALERT 1 · ERROR 1 | อัตรา 50.0 ไม่นับ ERROR · total 3 | ผ่าน | 2.7 | [GIF](../evidence/gif/TC-G9-4.gif) |
| TC-G9-5 | OK 1 จาก 16 รายการ (6.25%) | ปัดครึ่งขึ้นเป็น 6.3 | ผ่าน | 2.7 | [GIF](../evidence/gif/TC-G9-5.gif) |
| TC-G10-1 | อัตรา 79.9 | แดง | ผ่าน | 5.3 | [GIF](../evidence/gif/TC-G10-1.gif) |
| TC-G10-2 | อัตรา 80.0 | ไม่แดง | ผ่าน | 2.7 | [GIF](../evidence/gif/TC-G10-2.gif) |
| TC-G10-3 | อัตรา 80.1 | ไม่แดง | ผ่าน | 6.3 | [GIF](../evidence/gif/TC-G10-3.gif) |
| TC-G11-1 | ดาวน์โหลด CSV | หัวคอลัมน์ตรง และตัวเลขตรงกับ report-row | ผ่าน | 2.6 | [GIF](../evidence/gif/TC-G11-1.gif) |
| TC-G12-1 | staff2 เปิดผลของ U1 | ไม่เห็นรายการของ U1 | ผ่าน | 4.7 | [GIF](../evidence/gif/TC-G12-1.gif) |
| TC-G12-2 | admin1 ส่งงานและแก้ผล | API ตอบ 401/403 | ผ่าน | 0.3 | [GIF](../evidence/gif/TC-G12-2.gif) |
| TC-G12-3 | staff1 เปิด /telemetry และ /report | กลับ /login หรือ 403 | ผ่าน | 1.4 | [GIF](../evidence/gif/TC-G12-3.gif) |
| TC-G12-4 | staff1 เห็นปุ่มแก้ผลหรือไม่ | ไม่มีปุ่ม และ API ตอบ 401/403 | ผ่าน | 2.5 | [GIF](../evidence/gif/TC-G12-4.gif) |
| TC-UI-1 | ลำดับในหน้า /results | รายการใหม่อยู่บน อยู่ในหน้าเดียว | ผ่าน | 3.7 | [GIF](../evidence/gif/TC-UI-1.gif) |
| TC-LB-1 | ส่ง 30 รายการผ่าน NGINX | upstream-row 2 แถว data-count > 0 ทั้งคู่ และทุก request_id อยู่ใน nginx_access.log | ผ่าน | 2.8 | [GIF](../evidence/gif/TC-LB-1.gif) |
| TC-LB-2 | หยุด mock-ai-1 แล้วส่ง 20 รายการ | ไม่มี ERROR | ผ่าน | 26.0 | [GIF](../evidence/gif/TC-LB-2.gif) เร่ง 1.4 เท่า |

## ข้อที่เคยไม่ผ่านระหว่างรัน

| Test Case | อาการ | สาเหตุ | สิ่งที่ทำ |
|---|---|---|---|
| TC-SYS-3 | `build-stamp` แสดง commit เป็น `unknown` | สคริปต์ผิด: รันก่อนที่ repository จะมี commit แรก | commit แล้วรันใหม่ทั้งชุด ผ่าน |
