# REPORT · invoiceflow20

**run:** `invoiceflow20-20261223-173127` · `/workspace/.agent-team/invoiceflow20-20261223-173127` · โจทย์: สร้างระบบ InvoiceFlow ตามเอกสารใน /workspace/plans/invoiceflow20/docs/ (README.md = โจทย์กลาง · PROBLEM.md = โจทย์ข้อนี้ · DESIGN.md = โครงไฟล์และ interface ที่ทุกบล็อกต้องยึด · REQUIREMENTS.md · TEST-DATA.md) · อ่านเฉพาะส่วนที่บล็อกต้องใช้ · โค้ดอ้างอิงของวิชาอยู่ที่ /workspace/plans/invoiceflow20/ref/ · ป้ายเครื่อง hw-20b-xusxr9 · SEED 1762587277 · ห้ามเปิดอ่านโฟลเดอร์อื่นใน /workspace/plans หรือ /workspace/.agent-team ของงานอื่น (เป็นงานของผู้สอบคนอื่น) · ห้ามเปิด docs/BUGS-SECRET.md ยกเว้นบล็อก B02 · ห้ามใส่ key จริงในไฟล์ใด · เขียนโค้ดสั้น อ่านง่าย ไม่สร้างผลหรือล็อกปลอม · container นี้ไม่มี GPU และไม่มี docker ให้ทดสอบเท่าที่ทำได้แล้วบอกตรง ๆ ว่าอะไรยังไม่ได้ทดสอบ

## ตารางบล็อก (แผน vs จริง)

| บล็อก | สกิล | บัญชีแผน | บัญชีจริง | นาทีแผน | นาทีจริง | tokens (ไม่รวม cache read) | ครั้ง | สถานะ | ไฟล์ผล |
|---|---|---|---|---|---|---|---|---|---|
| **B01** | ⚙️ cyolo | cyolo1(ทำ) | cyolo1(ทำ) | 1.39 | 1.00 | 14,481 | 1 | ok | ✅ docker-compose.yml |
| B02 | 🔍 review | yolo1(ทำ), cyolo2(ตรวจ) | yolo2(ทำ), cyolo2(ตรวจ) | 2.79 | 2.45 | 64,169 | 2 | ok | ✅ web/lib/rules.mjs |
| B03 | ⚙️ cyolo | cyolo2(ทำ) | cyolo2(ทำ) | 0.56 | 1.37 | 12,558 | 1 | ok | ✅ mock-ai/server.mjs |
| B04 | 🧠 yolo | yolo1(ทำ) | yolo1(ทำ) | 3.86 | 5.32 | 115,773 | 1 | ok | ✅ web/lib/dispatcher.mjs |
| **B05** | 🧠 yolo | yolo1(ทำ) | yolo1(ทำ) | 7.71 | 5.32 | 122,929 | 1 | ok | ✅ web/lib/auth.mjs |
| B06 | 🧠 yolo | yolo2(ทำ) | yolo2(ทำ) | 7.71 | 9.05 | 145,016 | 1 | ok | ✅ web/app/layout.js |
| B07 | ⚖️ debate | yolo1(ตอบ), cyolo2(ตอบ), yolo2(ตัดสิน) | yolo1(ตอบ), cyolo1(ตอบ), yolo2(ตัดสิน) | 1.03 | 2.65 | 91,484 | 3 | ok | ✅ decision.md |
| B08 | 🧠 yolo | yolo1(ทำ) | yolo2(ทำ) | 3.86 | 9.75 | 159,274 | 1 | ok | ✅ ai/train/train.py |
| B09 | ⚙️ cyolo | cyolo2(ทำ) | cyolo2(ทำ), cyolo1(ทำ) | 1.39 | 3.27 | 43,480 | 2 | ok | ✅ ai/serve/start.sh |
| B10 | 🧠 yolo | yolo2(ทำ) | yolo1(ทำ) | 3.86 | 4.27 | 108,009 | 1 | ok | ✅ ai/eval/run_eval.py |
| B11 | 🔍 review | cyolo1(ทำ), yolo2(ตรวจ) | cyolo1(ทำ), yolo2(ตรวจ), cyolo2(ทำ), yolo1(ตรวจ) | 8.67 | 7.57 | 603,098 | 12 | bad_output — ไม่ได้ APPROVED ภายใน max_rounds=2 | ✅ ai/loadgen/loadgen.py |
| B12 | ⚙️ cyolo | cyolo2(ทำ) | cyolo1(ทำ) | 1.39 | 2.83 | 30,828 | 1 | ok | ✅ dashboard/server.mjs |
| **B13** | 🧠 yolo | yolo2(ทำ) | yolo2(ทำ) | 7.71 | 11.60 | 181,165 | 1 | ok | ✅ TEST-RUN.md |

- tokens รวมของบล็อก **1,692,264** = ผลรวมจาก ledger ของ run (28 การเรียก) **1,692,264** ✅ ตรงกัน
- การเรียกที่ไม่ใช่บล็อก (ตรวจความพร้อม ฯลฯ): 0 ครั้ง · 0 tokens (ไม่นับในตาราง)
- เวลารวม: แผน 18.2 นาที · จริง 34.1 นาที
- บล็อกเสร็จ 12/13

## ภาพ

![Gantt จริง](gantt-actual.png)

![แผน vs จริง](compare.png)

## ความต่างระหว่างแผนกับของจริง

- B02: แผน yolo1(ทำ), cyolo2(ตรวจ) → จริง yolo2(ทำ), cyolo2(ตรวจ)
- B07: แผน yolo1(ตอบ), cyolo2(ตอบ), yolo2(ตัดสิน) → จริง yolo1(ตอบ), cyolo1(ตอบ), yolo2(ตัดสิน)
- B08: แผน yolo1(ทำ) → จริง yolo2(ทำ)
- B09: แผน cyolo2(ทำ) → จริง cyolo2(ทำ), cyolo1(ทำ)
- B10: แผน yolo2(ทำ) → จริง yolo1(ทำ)
- B11: แผน cyolo1(ทำ), yolo2(ตรวจ) → จริง cyolo1(ทำ), yolo2(ตรวจ), cyolo2(ทำ), yolo1(ตรวจ)
- B12: แผน cyolo2(ทำ) → จริง cyolo1(ทำ)
- (export ส่งเป็นฝั่ง yolo/cyolo ไม่ผูกบัญชี เพื่อให้ failover ของ agent-team ทำงาน → agent-team เลือกบัญชีในฝั่งเองตามโหลด/โควตา ดู references/run.md)
- event worker_stop:  → โควตา 80% ≥ เกณฑ์ 80%

## ตัวปรับเวลา k (calib.json)

`/workspace/plans/calib.json`: {"cyolo": 0.1328, "review": 0.338, "yolo": 0.4027, "debate": 0.2944}

k = นาทีจริง ÷ นาทีแผน (ก่อนคูณ k) แยกตามสกิล · `plan` ครั้งถัดไปคูณเวลาแต่ละบล็อกด้วย k ของสกิลนั้น

## บันทึกของผู้คุมงาน

- **คลาดจากแผนมากที่สุด:** B08 (แผน 3.86 นาที จริง 9.75) บล็อกนี้ใช้ output 42,195 token ซึ่งสูงที่สุดในบล็อกที่รันครั้งเดียวรองจาก B13 · ไม่ได้วัดแยกว่าเวลาไปอยู่ขั้นใด
- **B11 จบที่ `bad_output`:** ตัวตรวจไม่อนุมัติใน 2 รอบ รอบสุดท้ายพบว่าเงื่อนไขหยุดยิงโหลดกลับด้าน (หยุดหลังผ่าน 2 ขั้น แทนที่จะเป็นหลังไม่ผ่าน 2 ขั้น) และ timeout ทับ `status` · ผู้คุมงาน (Claude Code ในเครื่อง) แก้ 2 จุดนี้เองและเพิ่ม unit test ของเงื่อนไขหยุด
- **B09 รอบแรกล้มจากหน่วยความจำ:** Docker มี 7.75 GB แต่รันหลายงานพร้อมกัน
- **ลำดับที่ต่างจากแผน:** B13 (รวมเว็บ) รันพร้อมการแก้ B11 รอบสุดท้าย ไม่ได้รอ B11 ตาม DAG เพราะ B13 ใช้เฉพาะเว็บ จึงไม่ขึ้นกับตัวยิงโหลด · เวลา resume ไม่รวมช่วงที่รอระหว่างรอบ
- **ไฟล์ที่ทีมเขียนไม่ครบและผู้คุมงาน (Claude Code) เขียนเติม:** ตัวเปิดโมเดลและ NGINX ใน `ai/serve/` · `ai/run.sh` · `ai/serve/telemetry.py` · `dashboard/` · แหล่งข้อมูล upstream โหมด GPU ใน `web/app/api/telemetry/route.js`
