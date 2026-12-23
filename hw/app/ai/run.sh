#!/usr/bin/env bash
# run.sh setup|train|eval|serve|load|failover|teardown|main · รันบนเครื่องที่เช่า · เขียน ~/hw/PHASE ก่อนเริ่มทุกช่วง
# main = train -> eval -> serve -> รอขั้น C1 จากเว็บ (ไฟล์ run/c1_done ไม่เกิน 20 นาที) -> load -> failover
set -Eeuo pipefail
HW=${HW:-/root/hw}; A=$HW/app/ai; R=$HW/results; H=$HW/hidden_eval; mkdir -p "$R"/{train,quality,serving} "$HW"/{run,secrets}
. "$HW/track.env"                      # TRACK NONCE STUDENT_TAG (ไม่ใช่ความลับ)
export NONCE STUDENT_TAG PYTHONUNBUFFERED=1
[[ -f $HW/secrets/api_key.env ]] && { set -a; . "$HW/secrets/api_key.env"; set +a; }
LIMIT=${LIMIT:-50m}; SECS=${SECS:-60}; RAW=${RAW:-$R/serving/loadgen_raw.jsonl}   # ซ้อมต้องตั้ง RAW เป็นไฟล์อื่น
phase() { echo "$1" > "$HW/PHASE"; echo "[$(date -u +%FT%TZ)] === $1"; }
video() { ( cd ~/evidence/evidence/live/timelapse 2>/dev/null && ls "frames/$1"_*.jpg >/dev/null 2>&1 && ffmpeg -y -loglevel error -framerate 1 -i "frames/$1_%04d.jpg" -vf scale=1280:-2 -c:v libx264 -crf 28 -preset slow -pix_fmt yuv420p "$1.mp4" ) || echo "ไม่มีภาพ $1"; }

setup() {
  phase setup
  umask 077
  if [[ ! -s $HW/secrets/api_key.env ]]; then
    K=$(python3 -c "import secrets;print(secrets.token_hex(24))"); echo "AI_API_KEY=$K" > "$HW/secrets/api_key.env"
    printf 'map $http_authorization $key_ok { default 0; "Bearer %s" 1; }\n' "$K" > "$HW/secrets/nginx_key.conf"
    set -a; . "$HW/secrets/api_key.env"; set +a
  fi
  umask 022; chmod 755 /root; chmod 711 "$HW"
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -qq && apt-get install -y -qq nginx ffmpeg libgl1 libglib2.0-0 curl procps gcc libc6-dev >/dev/null; (service nginx stop || true) >/dev/null 2>&1
  python3 - "$H" "$NONCE" "$HW/order.txt" "$HW/hidden_ids" <<'P'
import csv,hashlib,sys,pathlib
d,n,o,l=sys.argv[1:]; d=pathlib.Path(d); ids=[r['id'] for r in csv.DictReader(open(d/'manifest.csv'))]
for r in csv.DictReader(open(d/'manifest.csv')):
    f=[p for p in d.glob(r['id']+'*') if p.is_file()]; assert len(f)==1 and hashlib.sha256(f[0].read_bytes()).hexdigest()==r['sha256'],r['id']
open(o,'w').write('\n'.join(sorted(ids,key=lambda i:hashlib.sha256(f'{n}:{i}'.encode()).hexdigest()))+'\n'); print('hidden_eval',len(ids),'ไฟล์ sha256 ตรง')
P
  cp "$H/manifest.csv" "$R/quality/manifest.csv"
  grep -q '^precedence ::ffff' /etc/gai.conf 2>/dev/null || echo 'precedence ::ffff:0:0/96 100' >> /etc/gai.conf   # ใช้ IPv4 ก่อน บางเครื่อง IPv6 หลุด
  export PIP_DEFAULT_TIMEOUT=60 PIP_RETRIES=15 UV_HTTP_TIMEOUT=120 UV_SYSTEM_PYTHON=1 UV_BREAK_SYSTEM_PACKAGES=1
  pip install -q uv
  if [[ $TRACK == a ]]; then uv pip install -q "ultralytics==8.4.254" "fastapi" "uvicorn[standard]" pyyaml matplotlib
  else uv pip install -q "vllm==0.11.2" "peft>=0.17,<0.19" pyarrow matplotlib; fi
  python3 -c "import torch;print(torch.__version__,torch.cuda.is_available(),torch.cuda.device_count());assert torch.cuda.device_count()==2"
  (cd "$A/train" && python3 prepare.py)
  [[ $TRACK == b ]] && python3 -c "from huggingface_hub import snapshot_download as s;s('Qwen/Qwen3-VL-2B-Instruct')" >/dev/null
  touch "$HW/run/setup_done"; echo "setup เสร็จ"
}
train() {
  phase train
  (cd "$A/train" && timeout -k 60 "$LIMIT" python3 train.py ${TRAIN_ARGS:-}) 2>&1 | tee "$HW/run/train.log"
  ls -la "$R/train/weights"
}
one() { python3 "$A/eval/run_eval.py" --set "$1" --model "$2"; }
evaluate() {
  phase eval
  [[ $TRACK == a ]] && python3 "$A/eval/pick_threshold.py"
  for m in trained baseline; do bash "$A/serve/start.sh" c3 $m; one val $m; one hidden $m; done
  video train
}
serve() { phase serve; bash "$A/serve/start.sh" c3 trained; pgrep -f serve/telemetry.py >/dev/null || nohup python3 "$A/serve/telemetry.py" > "$HW/run/telemetry.log" 2>&1 < /dev/null & touch "$HW/run/serve_ready"; video eval; }
gen() { if [[ $TRACK == a ]]; then python3 "$A/loadgen/loadgen.py" --config "$1" --manifest "$H/manifest.csv" --images "$H" --order-file "$HW/order.txt" --raw "$RAW" --seconds "$SECS"
  else python3 "$A/loadgen/loadgen.py" load --config "$1" "${BA[@]}" --seconds "$SECS"; fi; }
BA=(--manifest "$H/manifest.csv" --items-dir "$H" --nonce "$NONCE" --prompt-file "$R/train/prompt.md" --raw "$RAW")
summ() { if [[ $TRACK == a ]]; then python3 "$A/loadgen/summarize.py" --timeline "$R/serving/failover_timeline.json" --raw "$RAW" --output "$R/serving/summary.json"
  else python3 "$A/loadgen/loadgen.py" summarize --raw "$RAW" --output "$R/serving/summary.json"; fi; }
load() { phase load; for c in ${CONFIGS:-c1 c2 c3}; do bash "$A/serve/start.sh" $c trained; echo $c > "$HW/run/load_config"; gen $c; done; summ; }
failover() {
  phase failover
  N=$(python3 -c "import json;print(max(1,int(json.load(open('$R/serving/summary.json'))['c3']['capacity'])//2))"); date -u +%s > "$HW/run/failover_t0"
  if [[ $TRACK == a ]]; then python3 "$A/loadgen/failover.py" --manifest "$H/manifest.csv" --images "$H" --order-file "$HW/order.txt" --raw "$RAW" --timeline "$R/serving/failover_timeline.json" --n-users "$N" \
      --stopped-upstream=127.0.0.1:820{1,2,3,4} --stop-command bash "$A/serve/stop.sh" gpu1 --restart-command bash "$A/serve/start.sh" gpu1 trained
  else python3 "$A/loadgen/loadgen.py" failover "${BA[@]}" --timeline "$R/serving/failover_timeline.json" --n-users "$N" --stop-command "bash $A/serve/stop.sh gpu1"
    # เปิดกลับหลังยิงครบ 90 วินาที แล้วบันทึกเวลาจริง
    python3 - "$R/serving/failover_timeline.json" <<'P'
import datetime as d,json,sys
p=sys.argv[1]; t=json.load(open(p)); t["restart_utc"]=d.datetime.now(d.timezone.utc).isoformat(timespec="milliseconds").replace("+00:00","Z"); json.dump(t,open(p,"w"),indent=2)
P
    bash "$A/serve/start.sh" gpu1 trained
  fi
  summ; touch "$HW/run/failover_done"
}
main() { train; rest; }
rest() {   # ทำต่อหลังเทรนเสร็จ
  evaluate; serve
  for i in $(seq 240); do [[ -f $HW/run/c1_done ]] && break; sleep 5; done
  [[ -f $HW/run/c1_done ]] || { echo "ไม่ได้รับสัญญาณ C1 หยุดรอ"; exit 1; }
  load; failover; echo "MAIN เสร็จ"
}
case ${1:-} in setup|train|serve|load|failover|main|rest) "$1" ;; eval) evaluate ;; teardown) phase teardown ;; *) sed -n 2,3p "$0"; exit 2 ;; esac
