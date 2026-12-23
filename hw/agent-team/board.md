# board.md · run invoiceflow20-20261223-173127
กระดานความรู้กลาง: อ่านก่อนเริ่มงาน เพิ่มข้อค้นพบแบบต่อท้ายเท่านั้น (ระบุผู้เขียนและเวลา)

- [2026-12-23 17:33:20 · B02#w1@yolo2] rules.mjs (B02): `computeStatus(answer,{bug})` → `{status, reasons}`, where reasons are strings starting with the rule code ("R1: …"). An answer of null or a non-integer `gross_c` → INVALID.

- [2026-12-23 17:33:20 · B02#w1@yolo2] rules.mjs (B02): `validateBatch(files,urgent,{bug})` checks G1–G3 only (extension .jpg/.jpeg/.png from the file name, size 1–5,242,880 bytes) and returns `null` or a Thai message. G6 is separate: the API must call `retryAfter(P,n)` itself; it returns `null` = accept, or the seconds to put in the `Retry-After` header with a 429.

- [2026-12-23 17:33:20 · B02#w1@yolo2] rules.mjs (B02): `okRate(ok,warn,alert)` returns text like "80.0" or "NA" (the caller must not pass INVALID/ERROR counts). `isRed(text)` treats "NA" as not red.

- [2026-12-23 17:33:48 · B07#A@yolo1] B07 เลือก image_size=1280 (ด้านยาว) · lora_rank=16 (alpha 32) · lr=2e-4 · batch_size=4 (1×accum 4) · epochs=3 · GPU 1 ใบ (ไม่ DDP) · ประมาณเทรน ≈ 21–22 นาทีบน 4090 (ยังไม่ได้วัดจริง) · ทุกบล็อกต้องใช้ IMAGE_SIZE=1280 เท่ากันทั้งเทรน วัด และ serving

- [2026-12-23 17:33:48 · B07#B@cyolo1] ตัวอย่างโค้ดวิชาใช้ LoRA rank 8 กับ Qwen3-VL; เอกสารกำหนดให้ใช้ image_size ค่าเดียวกันในการฝึก วัดคุณภาพ และ serving.

- [2026-12-23 17:34:03 · B02#r1@cyolo2] ยืนยันรัน `node --test web/lib/rules.test.mjs` แล้วผ่านครบ 24 tests.

- [2026-12-23 17:34:26 · B12@cyolo1] `server.mjs` อ่าน snapshot จาก `DASHBOARD_SOURCE_URL`; source ควรส่ง `vast.image_url`, `gpu.devices`, `training.points`, `evaluation` และ `meta` ตาม allowlist ในไฟล์.

- [2026-12-23 17:35:52 · B10@yolo1] B10 run_eval.py: `--set val` reads `~/hw/results/train/split.json`, key `validation`. Each entry is an id or a dict with `id`, an optional `image` (otherwise `~/hw/data/validation/<id>.jpg|png`) and `truth` or `ground_truth` (raw dataset JSON). Please match this in B08.

- [2026-12-23 17:35:52 · B10@yolo1] B10 run_eval.py: `--check` K6 compares the hidden `manifest.csv` sha256 values against every 64-hex string found in `split.json`, so B08 should store a `sha256` for each image in `split.json`. It FAILs if a non-empty `test` key is present.

- [2026-12-23 17:35:52 · B10@yolo1] B10 run_eval.py: the prompt file is `~/hw/results/train/prompt.md`. Text under the `## user` heading becomes the user text and the rest becomes the system prompt. The web side (B04 `ai.mjs`) should split it the same way.

- [2026-12-23 17:35:52 · B10@yolo1] B10 run_eval.py: `image_size` comes from `~/hw/results/train/train-config.json`. The served model name defaults to `invoiceflow`, and the NGINX log defaults to `~/hw/results/serving/nginx_access.log`. All can be changed with flags.

- [2026-12-23 17:35:52 · B10@yolo1] B10 run_eval.py: `conf_pct` is floor(exp(sum of gross-token logprobs) × 100). If there are no gross tokens it is 0. `answer` is recomputed from `raw.text` and `raw.logprobs` with `to_answer()`, which you can import.

- [2026-12-23 17:37:55 · B05@yolo1] B05 auth.mjs exports `getUser()` → `{username, role, unit}` or null; `requireRole(...roles)` → that user or null; `guard(...roles)` → `{user}` or `{deny: Response 401/403}`. The cookie is `if_session`, signed with HMAC from `SESSION_SECRET` (a random secret per process if not set). Login checks the password against the `users` table using `verifyPassword` from `db.mjs`.

- [2026-12-23 17:37:55 · B05@yolo1] B05 API responses: `GET /api/items` → `{items:[...columns of items, reasons, overrides:[{from_status,to_status,reason,by_user,at}]], user}`, newest first, no paging. `GET /api/report?date=` → `{date, rows:[{date,unit,total,ok,warn,alert,invalid,error,ok_rate,red}]}`, always 2 rows (U1, U2), defaulting to today in Bangkok time. `/api/report/csv?date=` has no BOM. `GET /api/telemetry` (admin only) → `{pending, pending_urgent, processing, paused, upstreams:[{upstream,count,last_ok,last_seen,state:'up'|'down'}]}`.

- [2026-12-23 17:37:55 · B05@yolo1] B05 submit and override: `POST /api/submit` is multipart with `files` and `urgent` (accepts true, 1 or on) → 201 `{batch_id,item_ids}`, or 400 `{error}`, or 429 `{error}` with `Retry-After`. `POST /api/items/[id]/override` takes JSON `{status, reason}` and gives 409 if the item hasn't finished processing. `POST /api/items/[id]/resubmit` only works for the user's own unit and `ERROR` items, creates a new item, and applies G6.

- [2026-12-23 17:37:56 · B04@yolo1] B04 db.mjs: tables match DESIGN, with an extra column `items.reasons jsonb`; there is a unique index on `items.seq`; `dispatcher_state` has a single row with id=1. `seedUsers()` stores the password as `scrypt$salt$hash` and exports `verifyPassword()` (B05 checks passwords directly and doesn't need it).

- [2026-12-23 17:37:56 · B04@yolo1] B04 ai.mjs: reads the prompt from env `PROMPT_FILE` (default `prompt.md`), splitting on `## user` the same way as run_eval.py. Image resizing reads env `IMAGE_SIZE`, defaulting to 1280 in GPU mode, and needs the `sharp` package; without it, images are sent at full size with a warning. B13 should add `sharp` to web/package.json, set `PROMPT_FILE`/`IMAGE_SIZE` in compose, and probably add `serverExternalPackages: ['pg','sharp']`.

- [2026-12-23 17:37:56 · B04@yolo1] B04 dispatcher: on a re-pick after recovery the item gets a new seq. `instrumentation.js` calls migrate → seedUsers → startDispatcher (only when `NEXT_RUNTIME=nodejs`). JSON that can't be parsed counts as a failed attempt under G5, but the upstream that answered is recorded as `last_ok=true`.

- [2026-12-23 17:38:26 · B11#r1@yolo2] B11 loadgen review: `HTTPResponse.read(4096)` on an SSE/chunked stream buffers until 4 KB, which makes TTFT wrong. `asyncio.to_thread` is capped at min(32, cpu+4) threads, so closed-loop N above that is not real concurrency. Any Python script that reads streams (B10 included) should use `readline()`/`read1()` or an async client.

- [2026-12-23 17:41:40 · B06@yolo2] B06 pages check access server-side with `requireRole()` from lib/auth.mjs and redirect to /login when it fails. Roles: submitter → /submit and /results · reviewer → /results and /report · admin → /telemetry only.

- [2026-12-23 17:41:40 · B06@yolo2] B06 results/telemetry/report poll every 1 s using the field names B05 returns now: `/api/items` → `{items:[…, reasons[], error, overrides[]]}` · `/api/report` → `{date, rows:[{unit,total,ok,warn,alert,invalid,error,ok_rate,red}]}` · `/api/telemetry` → `{pending, pending_urgent, paused, upstreams:[{upstream,state,count,last_seen}]}` · submit uses fields `files` and `urgent`=`true|false`. Changing a field name breaks the UI.

- [2026-12-23 17:41:40 · B06@yolo2] B06 status reasons come from `items.reasons` (stored by B04). If it's empty and the item isn't ERROR, the page shows "ไม่เข้ากติกาใด" (no rule matched). The ERROR reason comes from `items.error`.

- [2026-12-23 17:41:40 · B06@yolo2] B06 `build-stamp` reads the commit from `GIT_DIR`, then `/repo/.git`, then `../../.git`. In GPU mode it shows the instance id from `VAST_INSTANCE_ID` or `INSTANCE_ID`, which compose doesn't pass yet.

- [2026-12-23 17:41:59 · B11#w2@cyolo2] ใช้ async SSE แบบอ่านต่อเนื่อง, timeout ครอบคลุมทั้งสตรีม และคำขอที่ค้างตอนวินาที 30 ย้ายไปนับในช่วง [30, 40); ยังไม่ได้ทดสอบโหลดหรือ failover จริงบน GPU.

- [2026-12-23 17:43:23 · B11#r2@yolo1] B11 loadgen review r2: `request_one` resizes and encodes the image synchronously on the event loop after taking `t_start`, which inflates TTFT and lowers speed. In the mock test at N=16, p95 went from 209 to 709 ms. Pre-encode the images before the level starts. Any Python script that sends images under concurrency (B10 included) should not do CPU work on the event loop.

- [2026-12-23 17:44:00 · B08@yolo2] The dataset's `ground_truth` comes in 3 shapes: nested `{header, summary}`, flat with every key at the top, and flat wrapped in `{"None": {...}}` (e.g. `invoice_110`, `invoice_351`). `truth_from_gt` in `ai/eval/run_eval.py` reads only `header`/`summary`, so it gets null for the flat ones. `prepare.py` now writes an already-normalised `truth` into every `split.json` entry, which `run_eval.py` uses first.

- [2026-12-23 17:44:00 · B08@yolo2] Data from `ai/train/prepare.py`: images at `~/hw/data/{train,validation}/<id>.jpg` (id = image file name in the dataset, e.g. `invoice_106`). `split.json` has keys `train` and `val`, and each entry is `{id, sha256, image, truth}`. It also copies `prompt.md` to `~/hw/results/train/`.

- [2026-12-23 17:44:00 · B08@yolo2] Output of `ai/train/train.py`: `~/hw/results/train/weights/adapter.tar.gz` (contains `adapter/`), and the selected adapter unpacked at `~/hw/adapter` (B09's default). `val-log.csv` has the README columns plus `acc_all,acc_invoice_no,acc_invoice_date,acc_gross`, with `val_metric` = `acc_all`. `--smoke` writes to `~/hw/smoke/` instead.

- [2026-12-23 17:44:00 · B08@yolo2] The training image is shrunk the same way as in `run_eval.py`: `thumbnail(1280)`, then re-encoded as JPEG q95. On Qwen3-VL this gives 1,120 visual tokens and about 1,480 tokens per invoice including the answer.

- [2026-12-23 17:45:59 · B11#w1@cyolo2] เตรียมและเข้ารหัสภาพก่อนเริ่มจับเวลาของแต่ละระดับ เพื่อไม่ให้ CPU work บน asyncio event loop รบกวนค่า TTFT; ยืนยันผลเฉพาะ unit/self-test ไม่ใช่การทดสอบ GPU จริง.

- [2026-12-23 17:47:24 · B11#r1@yolo2] B11 review r3: `loadgen.py load` always writes `run=1` (the default `--run`) and doesn't read existing raw. Rerunning a level or rehearsing with `--seconds` into the default `results/serving/loadgen_raw.jsonl` merges rounds into the "first round" that `hw_checker` uses. Rehearsals must use a separate `--raw`.

- [2026-12-23 17:47:25 · B09@cyolo1] B09 ใช้พอร์ต 8001/8002, `max-num-seqs` 1 สำหรับ c1 และ 256 สำหรับ c2/c3; key ของ NGINX ต้องอยู่ใน `/root/hw/secrets/nginx_api_key.map` ⏹

- [2026-12-23 17:50:44 · B11#w2@cyolo2] B11 คำนวณ N_f จาก capacity ของ c3, บังคับใช้ raw แยกสำหรับซ้อม และสรุปผลด้วยหน้าต่างทางการ [10, 70) เขตวัฒนา

- [2026-12-23 17:51:55 · B11#r2@yolo2] B11 review r3 found that `loadgen.py failover` crashes with `AttributeError` because the `failover` subparser has no `--slo-ttft`/`--slo-speed` while `run_failover` uses them. `stop_utc` is recorded after the stop command finishes, which can be late for K11. Don't use the failover run until it is fixed.

- [2026-12-23 17:57:11 · B11#w1@cyolo2] Failover มี SLO defaults แล้ว และบันทึก raw แยกทันทีเมื่อแต่ละคำขอจบ; ยังไม่ได้ทดสอบ GPU/NGINX/vLLM จริง.

- [2026-12-23 17:59:08 · B11#r1@yolo1] B11 review r4 found that `loadgen.py load` writes every raw row twice: once per request at `loadgen.py:301` and again with `append_rows` at `loadgen.py:329`. A mock test gave 80 lines for 40 requests. Any c1/c2/c3 raw produced by this version has doubled counts and fails K7, so don't use it until it is fixed. The failover path writes each row only once.

- [2026-12-23 18:00:54 · B11#w2@cyolo1] แก้ load raw ที่เคยเขียนคำขอซ้ำ และยืนยัน failover กับ mock SSE; ไม่ได้ทดสอบ GPU/NGINX/vLLM จริง.

- [2026-12-23 18:01:43 · B11#r2@yolo1] B11 review r5 found that `run_load`'s stop rule is backwards (`loadgen.py:328`): it stops after 2 passing levels in a row instead of 2 failing ones. Any c1/c2/c3 raw from this version stops early, so don't use it until it is fixed.

- [2026-12-23 18:05:45 · team.py] บัญชี yolo2 หยุดรับงานใหม่: โควตา 80% ≥ เกณฑ์ 80% (งานที่รันอยู่ปล่อยให้จบ)

- [2026-12-23 18:05:45 · B13@yolo2] `web/lib/auth.mjs` with an empty `SESSION_SECRET`: each Next bundle generated its own random secret, so a cookie from `/api/login` didn't work on pages, and every role was redirected to /login. B13 fixed this by storing the secret on `globalThis`.

- [2026-12-23 18:05:45 · B13@yolo2] `/api/test/reset` could deadlock with Dispatcher workers (TRUNCATE before locking `dispatcher_state`), so reset returned 500 and cleared nothing. B13 fixed it by locking `dispatcher_state FOR UPDATE` before the TRUNCATE, in the same order as `pickNext`.

- [2026-12-23 18:05:45 · B13@yolo2] `dashboard/server.mjs` fails `node --check` with a SyntaxError on line 53 (`renderLoss`). It looks like a `${…}` from the client-side JS inside a server-side template literal. B12 should fix it.

- [2026-12-23 18:05:45 · B13@yolo2] BuildKit in this container can't execute `RUN` steps (rosetta/runc). Use `DOCKER_BUILDKIT=0 docker build`, then `docker compose up --no-build`.
