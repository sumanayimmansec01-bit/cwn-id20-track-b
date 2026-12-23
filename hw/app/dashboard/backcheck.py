"""อัดวิดีโอย้อนตรวจ: Billing -> Instances (≤ 60 วินาที · 1280x720 · นาฬิกา UTC และ nonce ที่มุมจอ)"""
import argparse, subprocess, sys, tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright
sys.path.insert(0, str(Path(__file__).parent))
from vastpage import context, BLUR
ap = argparse.ArgumentParser()
for f in ("--state", "--nonce", "--instance", "--out"): ap.add_argument(f, required=True)
a = ap.parse_args()
CLOCK = """addEventListener('DOMContentLoaded',()=>{const d=document.createElement('div');d.style='position:fixed;right:8px;bottom:8px;z-index:2147483647;background:#000;color:#fff;font:14px monospace;padding:6px 10px';
const t=()=>d.textContent='UTC '+new Date().toISOString().slice(0,19).replace('T',' ')+' · nonce %s · instance %s';t();setInterval(t,250);document.body.append(d)})""" % (a.nonce, a.instance)
tmp = tempfile.mkdtemp()
with sync_playwright() as p:
    b = p.chromium.launch(); c = context(b, a.state, record_video_dir=tmp, record_video_size={"width": 1280, "height": 720}); c.add_init_script(CLOCK)
    g = c.new_page(); g.goto("https://cloud.vast.ai/billing/", wait_until="domcontentloaded"); g.wait_for_timeout(7000); g.evaluate(BLUR)
    print("เห็น instance ใน Billing:", g.get_by_text(a.instance).count() > 0)
    row = g.get_by_text(a.instance).first; row.evaluate("e => e.scrollIntoView({block: 'center', behavior: 'smooth'})"); g.wait_for_timeout(4000)
    x = row.bounding_box(); g.mouse.click(1186, x["y"] + x["height"] / 2); g.wait_for_timeout(8000)   # ลูกศรท้ายแถว = รายละเอียดเวลาและยอด
    g.goto("https://cloud.vast.ai/instances/", wait_until="domcontentloaded"); g.wait_for_timeout(8000)
    v = g.video.path(); c.close(); b.close()
subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", v, "-t", "60", "-vf", "scale=1280:720", "-c:v", "libx264", "-crf", "28", "-pix_fmt", "yuv420p", a.out], check=True)
