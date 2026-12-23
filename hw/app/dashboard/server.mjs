// Live Training Dashboard · ข้อมูลจริงจากเครื่องที่เช่าผ่าน SSH เท่านั้น ไม่มีข้อมูลให้แสดงว่าไม่มี
//   DASH_SSH="-i KEY -p PORT root@HOST" NONCE=... VAST_INSTANCES_IMAGE=/path/vast.jpg PORT=4173 node server.mjs
import http from 'node:http';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';

const { DASH_SSH = '', NONCE = '—', VAST_INSTANCES_IMAGE: IMG = '', PORT = 4173, DASH_TITLE = 'Live Training' } = process.env;
let last = null, at = 0;
const collector = String.raw`
import csv,json,os,subprocess,sys,time
H=os.path.expanduser('~'); R=H+'/hw/results/'
def rd(p):
    try: return open(p).read()
    except OSError: return None
def rows(p):
    try: return list(csv.DictReader(open(R+p,newline='')))
    except OSError: return []
def f(x):
    try: return float(x)
    except (TypeError,ValueError): return None
def pred(p):
    s=rd(R+p)
    if s is None: return None
    n=e=0; u={}
    for l in s.splitlines():
        try: d=json.loads(l)
        except ValueError: continue
        n+=1; e+=d.get('error') is not None; k=(d.get('x_upstream') or 'ไม่มี').split(', ')[-1]; u[k]=u.get(k,0)+1
    return {'n':n,'errors':e,'up':dict(sorted(u.items()))}
def sh(*a):
    try: return subprocess.run(a,capture_output=True,text=True,timeout=6).stdout.strip()
    except Exception: return ''
while True:
    tr=rows('train/train-log.csv'); k=max(1,len(tr)//300); m=rd(H+'/hw/hidden_eval/manifest.csv')
    g=[[c.strip() for c in l.split(',')] for l in sh('nvidia-smi','--query-gpu=index,name,utilization.gpu,memory.used,memory.total,power.draw,temperature.gpu','--format=csv,noheader,nounits').splitlines()]
    print(json.dumps({'phase':(rd(H+'/hw/PHASE') or '').strip(),'gpu':g,
      'train':[[int(r['step']),f(r['train_loss'])] for r in (tr[::k]+tr[-1:])] if tr else [],'epoch':tr[-1]['epoch'] if tr else None,
      'val':[[int(r['step']),f(r['val_loss']),f(r['val_metric'])] for r in rows('train/val-log.csv')],
      'total':len(m.splitlines())-1 if m else None,'valp':pred('train/val_predictions.jsonl'),
      'baseline':pred('quality/baseline_predictions.jsonl'),'trained':pred('quality/predictions.jsonl'),
      'commit':sh('git','-C',H+'/evidence','rev-parse','--short','HEAD')}),flush=True)
    time.sleep(3)
`;
function connect() {
  if (!DASH_SSH) return;
  const c = spawn('ssh', ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=8', '-o', 'ServerAliveInterval=5', '-o', 'ServerAliveCountMax=3',
    '-o', 'StrictHostKeyChecking=accept-new', ...DASH_SSH.split(/\s+/), 'python3 -u -c "$(cat)"'], { stdio: ['pipe', 'pipe', 'ignore'] });
  let buf = '';
  c.stdout.on('data', (d) => { buf += d; const p = buf.split('\n'); buf = p.pop(); for (const l of p) try { last = JSON.parse(l); at = Date.now(); } catch {} });
  c.on('close', () => setTimeout(connect, 2000)); c.on('error', () => {}); c.stdin.on('error', () => {}); c.stdin.end(collector);
}
connect();

const page = `<!doctype html><html lang="th"><meta charset="utf-8"><title>${DASH_TITLE}</title><style>
*{box-sizing:border-box}body{margin:0;width:1280px;height:720px;padding:12px;background:#0d1420;color:#e6edf7;font:14px system-ui,sans-serif;display:grid;grid-template-rows:30px 1fr;gap:10px;overflow:hidden}
header{display:flex;justify-content:space-between;align-items:center;font-size:17px;font-weight:600}header span{font:14px ui-monospace,monospace;color:#c4d2e6}
main{display:grid;grid-template:1fr 1fr/1fr 1fr;gap:10px;min-height:0}section{background:#152033;border-radius:8px;padding:10px 12px;min-height:0;overflow:hidden;display:flex;flex-direction:column}
h2{margin:0 0 8px;font-size:13px;color:#9fb2cc;font-weight:600}.b{flex:1;min-height:0}.none{color:#8a9bb3;padding:20px 0}img{width:100%;height:100%;object-fit:contain;object-position:top}
.bar{height:12px;background:#26364f;border-radius:6px;overflow:hidden;margin:5px 0 3px}.bar i{display:block;height:100%;background:#4cc2a0}.g{margin-bottom:16px}.m{font:12.5px ui-monospace,monospace;color:#c4d2e6}
svg{width:100%;height:100%}text{font:11px ui-monospace,monospace;fill:#9fb2cc}</style>
<header>${DASH_TITLE}<span id="meta"></span></header><main>
<section><h2>1 · Vast.ai Instances</h2><div class="b" id="v"></div></section><section><h2>2 · nvidia-smi</h2><div class="b" id="g"></div></section>
<section><h2 id="lh">3 · Train loss · Val loss · ตัวชี้วัดบน validation</h2><div class="b" id="l"></div></section><section><h2>4 · Eval progress</h2><div class="b" id="e"></div></section></main><script>
const $=i=>document.getElementById(i),none='<div class="none">ไม่มีข้อมูล</div>';let d=null;
function clock(){$('meta').textContent='UTC '+new Date().toISOString().slice(0,19).replace('T',' ')+' · nonce ${NONCE} · commit '+(d?.commit||'—')+' · phase '+(d?.phase||'—')}
function chart(t,v){if(!t.length)return none;const W=600,H=235,L=46,R=44,T=22,B=20,x1=Math.max(t.at(-1)[0],2),X=s=>L+(s-1)/(x1-1)*(W-L-R);
const ys=[...t.map(p=>p[1]),...v.map(p=>p[1])].filter(Number.isFinite).sort((a,b)=>a-b),hi=ys[Math.floor(ys.length*.985)]*1.05||1,Y=y=>H-B-Math.min(y,hi)/hi*(H-T-B),mm=Math.max(...v.map(p=>p[2]),0)>1.01?100:1,Z=y=>H-B-y/mm*(H-T-B);
const pl=(a,c,w)=>'<polyline fill="none" stroke="'+c+'" stroke-width="'+w+'" points="'+a.map(p=>p.join(',')).join(' ')+'"/>',dot=(a,c)=>a.map(p=>'<circle r="3" fill="'+c+'" cx="'+p[0]+'" cy="'+p[1]+'"/>').join('');
const a=v.map(p=>[X(p[0]),Y(p[1])]),m=v.map(p=>[X(p[0]),Z(p[2])]);let s='';for(let i=0;i<=4;i++){const y=T+i*(H-T-B)/4;s+='<path stroke="#26364f" d="M'+L+' '+y+'H'+(W-R)+'"/><text x="2" y="'+(y+4)+'">'+(hi*(1-i/4)).toFixed(2)+'</text><text x="'+(W-R+5)+'" y="'+(y+4)+'">'+(mm*(1-i/4)).toFixed(2)+'</text>'}
return '<svg viewBox="0 0 '+W+' '+H+'">'+s+pl(t.map(p=>[X(p[0]),Y(p[1])]),'#5aa9ff',1.4)+pl(a,'#f2a65a',2)+dot(a,'#f2a65a')+pl(m,'#4cc2a0',2)+dot(m,'#4cc2a0')
+'<text x="'+L+'" y="12" style="fill:#5aa9ff">train '+t.at(-1)[1].toFixed(4)+' @ step '+t.at(-1)[0]+'</text>'+(v.length?'<text x="250" y="12" style="fill:#f2a65a">val '+v.at(-1)[1].toFixed(4)+'</text><text x="380" y="12" style="fill:#4cc2a0">metric '+v.at(-1)[2]+' (แกนขวา)</text>':'')+'<text x="'+(W/2-40)+'" y="'+(H-4)+'">optimizer step</text></svg>'}
function ev(k,x,n){if(!x)return '<div class="g m">'+k+': ยังไม่มีไฟล์ผล</div>';return '<div class="g"><b>'+k+'</b> <span class="m">'+x.n+(n?' / '+n:'')+' · errors '+x.errors+'</span>'+(n?'<div class="bar"><i style="width:'+Math.min(100,100*x.n/n)+'%"></i></div>':'')+'<div class="m">'+Object.entries(x.up).map(([u,c])=>u.replace('127.0.0.1','')+' = '+c).join(' · ')+'</div></div>'}
async function refresh(){try{const r=await(await fetch('/api/status',{cache:'no-store'})).json();d=r.age<20?r.data:null}catch{d=null}clock();
if(!d){for(const i of 'gle')$(i).innerHTML=none;return}
$('g').innerHTML=d.gpu.map(g=>'<div class="g"><b>GPU '+g[0]+'</b> <span class="m">'+g[1]+' · util '+g[2]+'%</span><div class="bar"><i style="width:'+g[2]+'%"></i></div><div class="m">memory '+g[3]+' / '+g[4]+' MiB · '+g[5]+' W · '+g[6]+' °C</div></div>').join('')||none;
$('l').innerHTML=chart(d.train,d.val);$('lh').textContent='3 · Train loss · Val loss · ตัวชี้วัดบน validation'+(d.epoch?' · epoch '+d.epoch:'');
$('e').innerHTML=ev('hidden · trained',d.trained,d.total)+ev('hidden · baseline',d.baseline,d.total)+ev('validation (2 โมเดล)',d.valp)}
async function setVast(){const i=new Image();i.src='/vast?'+Date.now();try{await i.decode();$('v').replaceChildren(i)}catch{$('v').innerHTML=none}}
setInterval(clock,1000);setInterval(refresh,3000);setInterval(setVast,20000);refresh();setVast();</script></html>`;

http.createServer(async (q, r) => {
  const send = (t, b, c = 200) => { r.writeHead(c, { 'content-type': t, 'cache-control': 'no-store' }); r.end(b); };
  if (q.url === '/') return send('text/html; charset=utf-8', page);
  if (q.url === '/api/status') return send('application/json', JSON.stringify({ age: (Date.now() - at) / 1000, data: last }));
  if (q.url.startsWith('/vast') && IMG) try { return send('image/jpeg', await readFile(IMG)); } catch {}
  send('text/plain', 'not found', 404);
}).listen(+PORT, '127.0.0.1', () => console.log('dashboard', PORT));
