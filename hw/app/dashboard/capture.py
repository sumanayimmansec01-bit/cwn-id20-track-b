"""จับภาพ Live Training Dashboard ทุก 20 วินาทีในช่วง train และ eval แล้วส่งขึ้นเครื่องเช่าทันที

  python capture.py --ssh root@HOST --port PORT --key ~/.ssh/KEY --state /นอก-repo/vast_state.json --label hw-20a-b03s6e
ต้องเปิด dashboard/server.mjs ไว้ก่อน (VAST_INSTANCES_IMAGE ชี้ไปที่ --vast-image)
"""
import argparse, subprocess, time, io, sys
from datetime import datetime, timezone
from pathlib import Path
from PIL import Image
from playwright.sync_api import sync_playwright
sys.path.insert(0, str(Path(__file__).parent))
from vastpage import context, BLUR

ap = argparse.ArgumentParser()
for f in ("--ssh", "--port", "--key", "--state", "--label", "--vast-image", "--known"): ap.add_argument(f, required=True)
ap.add_argument("--dash", default="http://127.0.0.1:4173"); ap.add_argument("--keep", required=True)
ap.add_argument("--every", type=float, default=20)
a = ap.parse_args()
SSH = ["ssh", "-i", a.key, "-p", a.port, "-o", "BatchMode=yes", "-o", "ConnectTimeout=8", "-o", "StrictHostKeyChecking=accept-new", "-o", f"UserKnownHostsFile={a.known}",
       "-o", "ControlMaster=auto", "-o", f"ControlPath=/tmp/hw20-{a.port}", "-o", "ControlPersist=600", a.ssh]
FR = "~/evidence/evidence/live/timelapse/frames"
keep = Path(a.keep); keep.mkdir(parents=True, exist_ok=True)
log = lambda *m: print(datetime.now(timezone.utc).strftime("%H:%M:%S"), *m, flush=True)

def jpeg(png, limit=150_000):
    im = Image.open(io.BytesIO(png)).convert("RGB")
    if im.width != 1280: im = im.resize((1280, round(im.height * 1280 / im.width)))
    b = io.BytesIO(); im.save(b, "JPEG", quality=70); return b.getvalue()

with sync_playwright() as p:
    b = p.chromium.launch()
    vast = context(b, a.state).new_page(); dash = b.new_page(viewport={"width": 1280, "height": 720})
    def snap_vast():
        try:
            if "instances" not in vast.url: vast.goto("https://cloud.vast.ai/instances/", wait_until="domcontentloaded")
            vast.get_by_text(a.label).first.wait_for(timeout=15000); vast.evaluate(BLUR); vast.wait_for_timeout(300)
            Path(a.vast_image).write_bytes(jpeg(vast.screenshot()))
        except Exception as e: log("vast:", type(e).__name__); vast.goto("https://cloud.vast.ai/instances/", wait_until="domcontentloaded")
    snap_vast(); dash.goto(a.dash)
    subprocess.run(SSH + [f"mkdir -p {FR}"], check=True)
    n, nxt, last_v = {}, time.time(), 0
    for ph in ("train", "eval"):
        n[ph] = len(list(keep.glob(f"{ph}_*.jpg")))
    while True:
        time.sleep(max(0, nxt - time.time()))
        t0 = time.time(); nxt = max(nxt + a.every, t0 + 1)
        try: phase = subprocess.run(SSH + ["cat ~/hw/PHASE"], capture_output=True, text=True, timeout=12).stdout.strip()
        except Exception: phase = ""
        if phase in ("failover", "teardown"): log("จบ", phase); break
        if phase in n:
            try:
                dash.evaluate("Promise.race([refresh(),new Promise(r=>setTimeout(r,6000))])"); dash.evaluate("setVast()"); dash.wait_for_timeout(250)
                img = jpeg(dash.screenshot()); n[phase] += 1; name = f"{phase}_{n[phase]:04d}.jpg"
                (keep / name).write_bytes(img)
                r = subprocess.run(SSH + [f"cat > {FR}/.{name}.tmp && mv {FR}/.{name}.tmp {FR}/{name}"], input=img, timeout=30)
                log(name, len(img) // 1000, "KB", "ok" if r.returncode == 0 else "ส่งไม่สำเร็จ")
            except Exception as e: log("จับภาพล้ม", type(e).__name__)
        if time.time() - last_v > 60 and nxt - time.time() > 6: last_v = time.time(); snap_vast()
    b.close()
