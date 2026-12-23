# Design · InvoiceFlow

## 1. Architecture

```mermaid
flowchart LR
  U[เบราว์เซอร์] --> W[web Next.js :3430]
  W --> DB[(PostgreSQL + Outbox)]
  DP[Dispatcher ใน process ของ web] --> DB
  DP -->|HTTP + API key| N[NGINX least_conn :8080]
  N --> G0[กลุ่ม GPU 0 / mock-ai-0]
  N --> G1[กลุ่ม GPU 1 / mock-ai-1]
```

โหมด GPU: vLLM 1 replica ต่อ GPU · GPU 0: 8001 · GPU 1: 8002 · เครื่องที่เช่าเรียกกลับมาไม่ได้ Dispatcher จึงเป็นฝ่ายเรียกเสมอ

## 2. ER

```mermaid
erDiagram
  USERS ||--o{ BATCHES : submits
  BATCHES ||--|{ ITEMS : contains
  ITEMS ||--|| ITEM_FILES : stores
  ITEMS ||--o{ OVERRIDES : has
  USERS ||--o{ OVERRIDES : makes
  ITEMS {
    bigint id PK
    bigint batch_id FK
    text name
    text unit
    boolean urgent
    text status
    text original_status
    int seq
    int attempts
    text upstream
    text request_id
    jsonb raw
    jsonb answer
    text error
    timestamptz created_at
    timestamptz finished_at
    text invoice_no
    text invoice_date
    text seller
    text client
    int net_c
    int vat_c
    int gross_c
    int conf_pct
  }
  ITEM_FILES {
    bigint item_id PK
    text mime
    bytea data
  }
  OVERRIDES {
    bigint id PK
    bigint item_id FK
    text from_status
    text to_status
    text reason
    text by_user
    timestamptz at
  }
  DISPATCHER_STATE {
    int id PK
    boolean paused
    int next_seq
    int urgent_streak
  }
  UPSTREAM_STATS {
    text upstream PK
    int count
    boolean last_ok
    timestamptz last_seen
  }
```

ช่องของ `answer` แสดงใน ITEMS เพื่อให้เห็นชนิดข้อมูล ในฐานข้อมูลเก็บรวมใน `answer jsonb`

## 3. Sequence

```mermaid
sequenceDiagram
  participant U as ผู้ส่งงาน
  participant W as web
  participant Q as Outbox
  participant D as Dispatcher
  participant N as NGINX
  participant G as upstream
  U->>W: POST /api/submit
  W->>W: ตรวจ G1 G2 G3 G6
  W->>Q: INSERT ทั้งชุดใน transaction เดียว
  W-->>U: 201 หรือ 400 / 429 + Retry-After
  D->>Q: หยิบตาม G4 และตั้ง PROCESSING
  D->>N: คำขอ + API key
  N->>G: least_conn
  G-->>N: ผลของโมเดล
  N-->>D: ผล + X-Request-Id + X-Upstream
  D->>Q: บันทึกผลและสถานะ R1-R4 G7
  U->>W: GET /results
```

## 4. State

```mermaid
stateDiagram-v2
  [*] --> QUEUED
  QUEUED --> PROCESSING: Dispatcher หยิบ
  PROCESSING --> PROCESSING: ล้มเหลว ครั้งที่ 1-2
  PROCESSING --> OK
  PROCESSING --> WARN
  PROCESSING --> ALERT
  PROCESSING --> INVALID
  PROCESSING --> ERROR: ล้มเหลวครบ 3 ครั้ง
  ERROR --> QUEUED: ผู้ส่งงานส่งใหม่เป็นรายการใหม่
```

ผู้ตรวจทานเปลี่ยนสถานะสุดท้ายได้ โดย `original_status` คงเดิม

## 5. API contract: Dispatcher ↔ NGINX

**แทร็ก B · 1 คำขอต่อ 1 ใบ · รูปแบบ OpenAI Chat Completions ของ vLLM**

```http
POST /v1/chat/completions
Authorization: Bearer <AI_API_KEY>
Content-Type: application/json
X-Item-Name: <ชื่อไฟล์ URL-encoded>     # ใช้เฉพาะ mock
X-Attempt: 1|2|3                         # ใช้เฉพาะ mock (fail2)
```

```json
{"model":"invoiceflow","temperature":0,"max_tokens":256,"logprobs":true,"top_logprobs":1,
 "messages":[{"role":"system","content":"<prompt.md>"},
  {"role":"user","content":[{"type":"image_url","image_url":{"url":"data:image/jpeg;base64,..."}},{"type":"text","text":"<คำสั่งใน prompt.md>"}]}]}
```

คำตอบ: `choices[0].message.content` เป็น JSON `{"invoice_no","invoice_date","seller","client","net","vat","gross"}` และ `choices[0].logprobs.content[]` = `{"token","logprob"}`

- เว็บย่อภาพเป็น `IMAGE_SIZE` (ด้านยาว) ก่อนส่ง ค่าเดียวกับตอนเทรนและตอนวัด
- `answer` = ข้อความตัดช่องว่างหัวท้าย (ว่าง → `null`) และยอดเงินเป็นเซนต์: ตัด `$` และช่องว่าง → `,` เป็นจุด → × 100 ปัดเป็นจำนวนเต็ม
- `conf_pct` = ⌊exp(ผลรวม logprob ของ token ในค่า `gross`) × 100⌋ คิดที่ผู้เรียก ไม่ให้โมเดลพิมพ์เอง
- JSON แปลงไม่ได้ = ครั้งนั้นไม่สำเร็จ นับตาม G5

ทุกคำตอบมี header `X-Request-Id` (32 ตัวฐาน 16) และ `X-Upstream` (หลายที่อยู่คั่นด้วยจุลภาคเมื่อ NGINX ลองซ้ำ ที่อยู่สุดท้ายคือผู้ตอบ) · key ผิด = 401 จาก NGINX · timeout ฝั่งผู้เรียก 60 วินาที

## 6. Outbox และ Dispatcher

| กติกา | วิธีทำ |
|---|---|
| G3 | ตรวจที่ API ก่อนเปิด transaction: ชุดด่วนเกิน 5 รายการตอบ 400 ไม่บันทึกอะไร |
| G4 | การหยิบทุกครั้งล็อกแถวเดียวของ `dispatcher_state` (`FOR UPDATE`) แล้วเลือก: มีด่วน และ (`urgent_streak` < 4 หรือไม่มีปกติรอ) → ด่วน มิฉะนั้น → ปกติ · เรียงตาม `id` ด้วย `FOR UPDATE SKIP LOCKED` · ให้ `seq` = `next_seq` + 1 ใน transaction เดียวกัน · หยิบปกติแล้วตั้ง streak = 0 |
| G5 | worker ถือรายการเดิมและลองซ้ำเองไม่เกิน 3 ครั้ง บันทึก `attempts` ก่อนส่งทุกครั้ง · `seq` ไม่เปลี่ยน · เปิดระบบใหม่แล้วคืน `PROCESSING` ที่ค้างเป็น `QUEUED` โดยไม่ล้าง `attempts` |
| G6 | transaction ของการส่งถือ advisory lock เดียวกันทุกคำขอ → นับ P → ตรวจ P + n ≤ 200 → INSERT · เกินตอบ 429 พร้อม `Retry-After` |

Dispatcher มี worker พร้อมกัน 8 ตัวใน process ของ web · การหยุด (`paused`) มีผลก่อนการหยิบครั้งถัดไป

## 7. ข้อกำหนดของเว็บเพื่อการตรวจ

### 7.1 การเปิดระบบ
`cd hw/app` → `cp .env.example .env` → `docker compose up -d --build` · `GET http://127.0.0.1:3430/api/health` ตอบ 200 `{"status":"ok"}` ใน 600 วินาที · service: `web` `db` `nginx` `mock-ai-0` `mock-ai-1` · `.env.example`: `AI_MODE=mock` `ENABLE_TEST_API=1` `TEST_KEY=hw-test-key` `BUG_MODE=0` `MOCK_DELAY_MS=200` `STUDENT_TAG=hw-20b-xusxr9` · ล็อก NGINX ที่ `hw/app/logs/nginx_access.log`

### 7.2 บัญชีทดสอบ
`staff1` (U1 แผนกจัดซื้อ) · `staff2` (U2 แผนกคลังสินค้า) · `reviewer1` · `admin1` · รหัสผ่านโหมดจำลอง `Hw-test-pass` · โหมด GPU อ่านจาก `SEED_PASSWORD`

### 7.3 ตัวประมวลผลจำลองและ API ทดสอบ
ชื่อไฟล์ `n<net_c>_v<vat_c>_g<gross_c>_m<M>` มีข้อความต่อท้ายได้ · `g0` = `null` · `conf_pct` = 90 · แบบอื่น = `n10000_v700_g10700_m0` · ชื่อมี `poison` → 500 ทุกครั้ง · `fail2` → 500 เมื่อ `X-Attempt` ≤ 2 (ใช้ header เพราะ mock 2 ตัวไม่แชร์ตัวนับกัน)

- `POST /api/test/reset` ล้างรายการ ผล สถิติ และตั้ง `seq` เป็น 0 คงบัญชีผู้ใช้ และเปิด Dispatcher
- `POST /api/test/dispatcher` body `{"paused": true|false}`
- ทั้งคู่ต้องมี `ENABLE_TEST_API=1` และ header `X-Test-Key: hw-test-key`

### 7.4 หน้าเว็บและ data-testid

| หน้า | `data-testid` |
|---|---|
| `/login` | `login-username` `login-password` `login-submit` `login-error` |
| `/submit` | `submit-files` `submit-urgent` `submit-send` `submit-error` |
| `/results` | `result-row` · `override-open` (เฉพาะผู้ตรวจทาน) · กล่อง `override-status` `override-reason` `override-submit` `override-error` |
| `/report` | `report-date` `report-row` `report-export-csv` |
| `/telemetry` | `telemetry-pending` `upstream-row` |
| ทุกหน้า | `build-stamp`: `STUDENT_TAG` · `AI_MODE` · commit สั้น · เวลา UTC · instance id ในโหมด GPU |

- `result-row`: `data-item` `data-unit` `data-urgent` `data-status` `data-original-status` `data-seq` `data-attempts` `data-upstream` `data-request-id`
- `report-row`: `data-unit` `data-ok-rate` `data-alert` (`red`/`none`) `data-total` `data-n-ok` `data-n-warn` `data-n-alert` `data-n-invalid` `data-n-error` · มี 2 แถวเสมอ (U1 U2)
- `upstream-row`: `data-upstream` `data-state` (`up`/`down`) `data-count` · `down` เมื่อคำขอล่าสุดล้มเหลว หรือไม่มีคำตอบใน 30 วินาทีขณะที่ตัวอื่นมี

### 7.5 สิ่งที่ชุดทดสอบของผู้สอนตรวจ
V1 เปิดระบบและล็อกอิน · V2–V5 R1–R4 · V6 G7 · V7 G1 G2 · V8 G3 · V9 G4 · V10 G5 · V11 G6 · V12 G8 · V13 G9–G11 · V14 G12 · V15 สอง upstream · V16 หยุด `mock-ai-1` แล้วไม่มี `ERROR` · V17 `BUG_MODE=1` ทำให้กติกาผิดอย่างน้อย 3 ข้อ

## 8. โครงโค้ดและ interface (ทุกบล็อกยึดตามนี้)

```text
app/
  docker-compose.yml  .env.example  nginx/nginx.conf  mock-ai/server.mjs  logs/
  web/  Next.js App Router (JavaScript) + pg ไม่ใช้ ORM และไม่ใช้ middleware/proxy
    lib/rules.mjs      computeStatus(answer, {bug}) -> {status, reasons[]}
                       validateBatch(files[{name,size}], urgent, {bug}) -> null | ข้อความ
                       retryAfter(P, n) -> null | วินาที · okRate(ok,warn,alert) -> "90.0" | "NA"
                       isRed(okRateText) -> boolean · validReason(text) -> boolean
    lib/ai.mjs         callAI({name, mime, data, attempt}) -> {raw, answer, requestId, upstream}
                       ล้มเหลว throw Error ที่มี requestId และ upstream (ถ้ามี)
    lib/db.mjs         pool · migrate() · seedUsers()
    lib/auth.mjs       getUser() · requireRole(...roles) · cookie ลงนาม HMAC
    lib/dispatcher.mjs startDispatcher() เรียกจาก instrumentation.js
    app/api/  health login logout submit items items/[id]/override items/[id]/resubmit
              report report/csv telemetry test/reset test/dispatcher
    app/      login submit results report telemetry
  ai/  train/ serve/ eval/ loadgen/     รันบนเครื่องที่เช่า
  dashboard/                            Live Training Dashboard + ตัวจับภาพ
```

- Commit ใน `build-stamp`: compose mount `../../.git` แบบอ่านอย่างเดียว แล้วอ่าน HEAD (รองรับ detached HEAD และ `packed-refs`) อ่านไม่ได้แสดง `unknown`
- รายงานกรองวันด้วย `(created_at AT TIME ZONE 'Asia/Bangkok')::date`
