#!/usr/bin/env bash
# start.sh c1|c2|c3|gpu1 baseline|trained · เปิด vLLM แล้วรอพร้อม
set -Eeuo pipefail
[[ ${1:-} =~ ^(c[123]|gpu1)$ && ${2:-} =~ ^(baseline|trained)$ ]] || { echo "usage: $0 c1|c2|c3|gpu1 baseline|trained" >&2; exit 2; }
D=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd); HW=${HW:-/root/hw}; R=$HW/results; mkdir -p "$R/serving" "$HW/run"
MODEL=${MODEL:-Qwen/Qwen3-VL-2B-Instruct}; ADAPTER=${ADAPTER:-$HW/adapter}
. "$HW/secrets/api_key.env"; export VLLM_API_KEY=$AI_API_KEY
[[ $1 == gpu1 ]] || bash "$D/stop.sh"
Q=256
case $1 in
  c1) P="8001"; C=nginx_c1.conf; Q=1 ;;
  c2) P="8001"; C=nginx_c2.conf ;;
  c3) P="8001 8002"; C=nginx.conf ;;
  gpu1) P="8002"; C= ;;
esac
# trained: ชื่อ invoiceflow ต้องเป็นของ adapter เท่านั้น โมเดลฐานใช้ชื่อ base (ชื่อซ้ำ vLLM จะตอบด้วยโมเดลฐาน)
if [[ $2 == trained ]]; then
  [[ -r $ADAPTER/adapter_config.json ]] || { echo "ไม่พบ adapter" >&2; exit 1; }
  M=(--served-model-name base --enable-lora --max-lora-rank 16 --lora-modules "invoiceflow=$ADAPTER")
else M=(--served-model-name invoiceflow); fi
for p in $P; do
  CUDA_VISIBLE_DEVICES=$(( p - 8001 )) setsid nohup vllm serve "$MODEL" --host 127.0.0.1 --port "$p" --max-num-seqs $Q \
    --max-model-len 4096 --gpu-memory-utilization 0.90 --generation-config vllm --disable-log-requests "${M[@]}" >> "$HW/run/vllm_$p.log" 2>&1 < /dev/null &
  echo $! > "$HW/run/$p.pid"
done
for p in $P; do
  for i in $(seq 300); do curl -fsS -m 2 "http://127.0.0.1:$p/health" >/dev/null 2>&1 && break
    kill -0 "$(cat "$HW/run/$p.pid")" 2>/dev/null && (( i < 300 )) || { echo "พอร์ต $p ไม่พร้อม" >&2; tail -25 "$HW/run/vllm_$p.log" >&2; exit 1; }; sleep 2; done
done
[[ -n $C ]] || { echo "เปิด GPU 1 กลับแล้ว"; exit 0; }
cp "$D/$C" "$R/serving/$C"
nginx -t -q -c "$R/serving/$C"
nginx -c "$R/serving/$C"
curl -fsS --retry 10 --retry-connrefused --retry-delay 1 http://127.0.0.1:8080/lb/health >/dev/null
echo "พร้อม $1 $2 · $P"
