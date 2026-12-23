# TEST-RUN · B13 รวมระบบและทดสอบ

รันเมื่อ 2026-12-23 (UTC 10:55–11:05) บน container `hw-20b-xusxr9` · Node 22.23.4 · npm 12.2.2 · Python 3.12 · ไม่มี GPU
ผลทุกบรรทัดด้านล่างมาจากการรันจริงในรอบนี้ สคริปต์ทดสอบ E2E อยู่นอก repo (`/tmp/b13/*.mjs`) และไม่ได้ commit

## สรุป

| เกณฑ์ | ผล |
|---|---|
| `npm install` ใน `web/` | ผ่าน (next 16.5.3 · react 19.3.1 · pg 8.23.1 · sharp 0.34.5) |
| `npm run build` ใน `web/` | ผ่าน · 19 route · ไม่มี warning (หลังแก้ `ai.mjs`) |
| unit test `web/lib/rules.test.mjs` (`npm test`) | ผ่าน 24/24 |
| unit test `ai/loadgen/test_loadgen.py` (`python3 -m unittest`) | ผ่าน 7/7 |
| `run_eval.py --selftest` · `loadgen.py self-test` | ผ่านทั้งคู่ |
| `python3 -m py_compile` ทุกไฟล์ `.py` (7 ไฟล์) | ผ่านทั้ง 7 |
| `bash -n` ทุกไฟล์ `.sh` (`ai/serve/start.sh` `stop.sh`) | ผ่าน |
| `node --check` ทุกไฟล์ `.mjs` | ผ่าน ยกเว้น **`dashboard/server.mjs` FAIL** (ดูหัวข้อ "ปัญหาที่ยังค้าง") |
| `docker compose up` จริง (web db nginx mock-ai-0 mock-ai-1) | ขึ้นครบ · `/api/health` ตอบ `{"status":"ok"}` ภายในไม่กี่วินาที |
| E2E ระดับ API (V1–V12 V14 V15 + ค่าขอบ R1–R4) | ผ่าน 44/44 (รัน 3 รอบ) |
| V16 หยุด `mock-ai-1` แล้วส่ง 20 รายการ | OK 20/20 ไม่มี `ERROR` |
| V17 `BUG_MODE=1` | R1 · R2 · G3 ผิดตามที่ตั้งใจ (3 กติกา) |
| หน้าเว็บตามบทบาท (server-side gate) | ผ่าน 13/13 |
| UI ในเบราว์เซอร์ (Playwright MCP) | login → submit (upload 2 ไฟล์) → results · report · build-stamp ผ่าน |

## ไฟล์ที่บล็อกนี้เขียนหรือแก้

เขียนใหม่: `docker-compose.yml` (เขียนทับ) · `.env.example` · `.dockerignore` · `.gitignore` · `nginx/nginx.conf` · `mock-ai/Dockerfile` · `mock-ai/.dockerignore` · `web/package.json` · `web/package-lock.json` · `web/next.config.mjs` · `web/Dockerfile` · `web/.dockerignore` · `logs/.gitkeep`

แก้ในไฟล์ของบล็อกอื่น (แก้เท่าที่จำเป็น):

| ไฟล์ | ปัญหาที่พบตอนทดสอบ | แก้ |
|---|---|---|
| `web/lib/auth.mjs` (B05) | ถ้าไม่ตั้ง `SESSION_SECRET` แต่ละ bundle ของ Next สุ่ม secret ของตัวเอง cookie จาก `/api/login` จึงใช้กับหน้าเว็บไม่ได้ ทุกบทบาทเปิด `/results` `/report` ฯลฯ แล้วถูก redirect `/login` | เก็บ secret ที่สุ่มไว้บน `globalThis` ทั้ง process ใช้ค่าเดียวกัน |
| `web/app/api/test/reset/route.js` (B05) | เกิด deadlock กับ worker: reset ทำ TRUNCATE `items` ก่อนแล้วค่อยล็อก `dispatcher_state` แต่ `pickNext` ล็อกกลับลำดับกัน reset จึงตอบ 500 และไม่ได้ล้างอะไร (เจอตอนรัน BUG_MODE) | ล็อก `dispatcher_state FOR UPDATE` ก่อน TRUNCATE ให้ลำดับตรงกับ worker · stress reset 15 ครั้งขณะ worker ทำงาน: 200 ครบ 15 |
| `web/lib/ai.mjs` (B04) | (1) ถ้าตั้ง `IMAGE_SIZE` แล้วไฟล์ไม่ใช่ภาพจริง sharp จะ throw รายการจึงเป็น ERROR (2) build เตือนว่า `readFileSync(PROMPT_FILE)` ทำให้ trace ทั้ง project | (1) โหมดจำลองที่ย่อไม่ได้ส่งไบต์เดิม ส่วนโหมด GPU ยัง throw (2) ใส่ `/*turbopackIgnore: true*/` |
| `mock-ai/server.mjs` (B03) | regex ไม่ยึดต้นชื่อ `x_n10000_v700_g10702_m0.jpg` จึงตรงรูปแบบ (ได้ ALERT) แต่ตามโจทย์ชื่อแบบอื่นต้องได้ค่าตั้งต้น | ยึด `^` ต้นชื่อ · ข้อความต่อท้ายยังใช้ได้ |

## รายละเอียดการตั้งค่าที่ทดสอบแล้ว

- `.env.example` มีตัวแปรครบตาม DESIGN 7.1: `AI_MODE=mock` `ENABLE_TEST_API=1` `TEST_KEY=hw-test-key` `BUG_MODE=0` `MOCK_DELAY_MS=200` `STUDENT_TAG=hw-20b-xusxr9` และมี `AI_BASE_URL` `AI_API_KEY` (key จำลอง `mock-local-key` ไม่ใช่ key จริง) `IMAGE_SIZE=1280` `PROMPT_FILE` `DB_PASSWORD` `SEED_PASSWORD` `VAST_INSTANCE_ID` `SESSION_SECRET` (สามตัวหลังว่างไว้)
- NGINX: ไม่เปิดพอร์ตบน host (`docker compose config` ไม่มี `published` ใน service nginx) · `least_conn` · `proxy_next_upstream error timeout non_idempotent` · upstream ใช้ `resolve` จึงเปิดได้และตัด upstream ที่หยุดออกเอง · ตรวจ `Authorization: Bearer ${AI_API_KEY}` (entrypoint ของ image แทนค่าจาก env ไม่มี key ในไฟล์) · ทดสอบแล้ว key ผิดได้ 401 key ถูกได้ 200 พร้อม `X-Request-Id` 32 hex และ `X-Upstream`
- ล็อก `logs/nginx_access.log` ใช้รูปแบบ `hw` ลงท้ายด้วย `hw-20b-xusxr9` · รอบทดสอบเขียน 732 บรรทัด มี upstream 2 ที่อยู่ (55/54 คำขอในรอบแรก) · ไฟล์ล็อกที่ได้จากการทดสอบลบแล้ว
- Web image: `node:22-bookworm-slim` · `npm ci` → `next build` → `next start -p 3430` · ในโหมดจำลองเว็บรันด้วย `IMAGE_SIZE=1280`: ภาพ JPEG จริง 2481×3508 ถูกย่อเป็น 905×1280 ส่วนไฟล์ที่ไม่ใช่ภาพส่งไบต์เดิม (ทดสอบ `callAI` กับ server จำลองในเครื่อง) · `conf_pct` จาก token `"$ 107` (logprob ln 0.95) = 95 · mock = 90

## E2E ที่รันจริง (`/tmp/b13/e2e.mjs` ยิงที่ http://127.0.0.1:3430)

| กลุ่ม | ผลจริง |
|---|---|
| V1 | login ได้ครบ 4 บัญชี · รหัสผิดได้ 401 |
| V2–V5 ค่าขอบ | `n10000_v700_g10700/10701/10702_m0` → OK/OK/ALERT · `g10698` → ALERT · `n934579_v65420_g999999` / `v65421_g1000000` / `v65422_g1000001` → OK/WARN/WARN · `m0/m1/m2` → OK/WARN/ALERT · `n0_v0_g0` / `n1_v0_g1` / `n2_v0_g2_m0.png` → INVALID/OK/OK |
| V6 G7 | `n934579_v65421_g1000000_m2` → ALERT · `n10000_v700_g0_m2` → INVALID |
| ค่าตั้งต้นของ mock | `scan.jpg` → OK · `n10000_v700_g10700_m0_a.jpeg` → OK · `x_n10000_v700_g10702_m0.jpg` → OK |
| V10 G5 | `…_fail2.jpg` → OK attempts=3 · `…_poison.jpg` → ERROR attempts=3 |
| V7 G1 G2 | 30 → 201 · 31 → 400 · 0 → 400 · 5,242,880 B → 201 · 5,242,881 B → 400 · `.gif` → 400 · 0 B → 400 |
| 30 รายการ | ได้สถานะสุดท้ายครบใน 1.3 วินาที (MOCK_DELAY_MS=200) |
| V8 G3 | ด่วน 5 → 201 · ด่วน 6 → 400 |
| V9 G4 | ลำดับ seq ที่ได้: `UUUUnUUUUnUUnnnnnnnn` · seq เริ่มที่ 1 |
| V11 G6 | ค้าง 200 รับครบ · รายการที่ 201 → 429 `Retry-After: 60` · ชุดด่วนยังรับ |
| V12 G8 | เหตุผล 9 ตัว → 400 · 10 ตัว → 200 · staff → 403 · `original_status` ยังเป็น ALERT |
| V13 บางส่วน | `/api/report` มี 2 แถว · CSV มีแถว U1 ที่ ok_rate ตรงกัน · หน้า `/report` แสดง `report-row` 2 แถวพร้อม data-* ครบ |
| V14 G12 | staff2 ไม่เห็น U1 · admin1 submit → 403 · staff1 `/api/telemetry` → 403 · `/telemetry` → 307 `/login` |
| V15 | upstream 2 แถว count 15/15 ทั้งคู่ `up` |
| V16 | `docker compose stop mock-ai-1` รอ 10 วินาที ส่ง 20 → OK 20 · NGINX เขียน `mock-ai-1 could not be resolved` ลง error log |
| V17 | `BUG_MODE=1`: `g10701` → ALERT (R1 ผิด) · `g1000000_m0` → OK (R2 ผิด) · ด่วน 6 รายการ → 201 (G3 ผิด) |

## สิ่งที่ยังไม่ได้ทดสอบหรือทดสอบไม่ครบ

1. **ยังไม่ได้รัน `docker compose up -d --build` แบบเต็มคำสั่ง** เพราะ BuildKit ใน container นี้ทำขั้น `RUN` ไม่ได้ (`runc ... rosetta error: failed to open elf`) ซึ่งเป็นปัญหาของสภาพแวดล้อมนี้ ไม่ใช่ของ Dockerfile จึง build image ด้วย legacy builder (`DOCKER_BUILDKIT=0 docker build`) จาก Dockerfile เดียวกันแล้วรัน `docker compose up -d --no-build` แทน · ต้องลองคำสั่งตามโจทย์อีกครั้งบนเครื่องที่ Docker ปกติ
2. ไม่ได้ mount `../../.git` ตอนทดสอบ (ใช้ override ใน `/tmp`) เพราะเครื่องนี้ไม่มี `.git` เหนือ `app/` และถ้า mount docker จะสร้างโฟลเดอร์ว่างนอก `app/` · `build-stamp` จึงแสดง commit เป็น `unknown` · ใน repo จริงต้องมี `hw/../.git` อยู่จริง ถ้าไม่มี docker จะสร้างโฟลเดอร์ว่างให้และแสดง `unknown`
3. ไม่ได้รันชุดทดสอบ Playwright ของผู้สอน (ไม่เปิดเผย) · ทดสอบ UI ผ่าน Playwright MCP เฉพาะ login, submit, results, report และ build-stamp · ยังไม่ได้ทดสอบ override dialog, ปุ่ม export CSV, หน้า telemetry (`upstream-row`) และการเปลี่ยนวันที่ใน report ในเบราว์เซอร์ (ทดสอบเฉพาะระดับ API)
4. V13 ค่าขอบของอัตราปกติ/สีแดงที่ 3 จุด และการเปลี่ยนตามการแก้ผล ทดสอบเฉพาะใน unit test ของ `rules.mjs` ไม่ได้ทดสอบผ่านเว็บ
5. V16 ทดสอบตอนที่ mock-ai-1 หยุดก่อนส่งงาน (ตามโจทย์) ไม่ได้ทดสอบการหยุดระหว่างที่มีคำขอค้างอยู่
6. ส่วน `ai/` (train · serve · eval · loadgen) และ `dashboard/` ตรวจได้เพียง syntax และ self-test เพราะไม่มี GPU, vLLM หรือ dataset · โหมด GPU ของเว็บ (`AI_MODE=gpu`, `SEED_PASSWORD`, `VAST_INSTANCE_ID`, prompt จริงต่อ vLLM) ยังไม่ได้ทดสอบ
7. ไม่ได้ทดสอบความจุสูงสุดของ submit (30 ไฟล์ × 5 MB ในคำขอเดียว)

## ปัญหาที่ยังค้าง (ไม่ได้แก้เพราะอยู่นอกขอบเขตของบล็อกนี้)

- **`dashboard/server.mjs` มี SyntaxError** (`node --check`: `Unexpected identifier '$'` บรรทัด 53 ในฟังก์ชัน `renderLoss`) ดูเหมือนเป็น `${…}` ใน JS ฝั่ง client ที่ฝังอยู่ใน template literal ฝั่ง server · B13 ได้รับคำสั่งไม่ให้แก้ `dashboard/` จึงส่งต่อให้เจ้าของบล็อก B12
