"""สรุปสถานะ upstream จาก nginx_access.log ให้หน้า /telemetry ของเว็บ (โหมด GPU) · GET http://127.0.0.1:9101/

นับจาก log จริงทุกบรรทัด: ที่อยู่สุดท้ายใน $upstream_addr คือผู้ตอบ ที่อยู่ก่อนหน้าคือตัวที่ NGINX ลองแล้วล้มเหลว
"""
import json, os, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
LOG = os.path.expanduser(os.environ.get("NGINX_LOG", "~/hw/results/serving/nginx_access.log"))
S, L = {}, threading.Lock()

def feed(line):
    p = line.split("|")
    if len(p) < 9 or not p[2] or p[2] == "-": return
    t, ups = float(p[1]), [u.strip() for u in p[2].split(",")]
    for i, u in enumerate(ups):
        s = S.setdefault(u, {"upstream": u, "count": 0, "last_ok": True, "last_seen": 0.0})
        ok = i == len(ups) - 1 and p[5] == "200"
        s["last_ok"] = ok
        if ok: s["count"] += 1; s["last_seen"] = t

def tail():
    while not os.path.exists(LOG): time.sleep(1)
    with open(LOG) as f:
        buf = ""
        while True:
            chunk = f.read(1 << 20)
            if not chunk: time.sleep(0.3); continue
            buf += chunk; *lines, buf = buf.split("\n")
            with L:
                for l in lines: feed(l)

class Q(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_GET(self):
        with L: b = json.dumps(sorted(S.values(), key=lambda s: s["upstream"])).encode()
        self.send_response(200); self.send_header("Content-Type", "application/json"); self.send_header("Content-Length", str(len(b))); self.end_headers(); self.wfile.write(b)

if __name__ == "__main__":
    threading.Thread(target=tail, daemon=True).start()
    ThreadingHTTPServer(("127.0.0.1", 9101), Q).serve_forever()
