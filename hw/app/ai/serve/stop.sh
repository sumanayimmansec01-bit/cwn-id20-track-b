#!/usr/bin/env bash
# stop.sh        ปิด NGINX และ vLLM ทั้งหมด แล้วรอจน GPU ว่าง (VLLM::EngineCore ค้างได้)
# stop.sh gpu1   ปิดเฉพาะพอร์ต 8002 สำหรับ Failover
set -u
HW=${HW:-/root/hw}
if [[ ${1:-} == gpu1 ]]; then G="$HW/run/8002.pid"; else
  [[ -s /run/nginx.pid ]] && kill -QUIT "$(cat /run/nginx.pid)" 2>/dev/null
  for i in $(seq 20); do [[ -s /run/nginx.pid ]] || break; sleep 0.5; done; G="$HW/run/8*.pid"; fi
for f in $G; do [[ -s $f ]] || continue; pid=$(cat "$f"); rm -f "$f"
  kill -9 -- "-$pid" 2>/dev/null || kill -9 "$pid" 2>/dev/null   # setsid: ทั้งกลุ่ม process รวม EngineCore
done
[[ ${1:-} == gpu1 ]] && exit 0
for i in $(seq 60); do u=$(nvidia-smi --query-gpu=memory.used --format=csv,noheader,nounits | sort -n | tail -1); (( u < 1500 )) && exit 0; sleep 1; done
echo "GPU ยังไม่ว่าง" >&2; exit 1
