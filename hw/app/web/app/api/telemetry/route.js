import { guard } from '../../../lib/auth.mjs';
import { pool } from '../../../lib/db.mjs';

export const dynamic = 'force-dynamic';

const STALE_MS = 30_000;

// โหมด GPU: นับจาก nginx_access.log บนเครื่องที่เช่า (ai/serve/telemetry.py) จึงเห็นคำขอของ loadgen ด้วย
async function upstreamStats() {
  const url = process.env.AI_MODE === 'gpu' && process.env.UPSTREAM_STATS_URL;
  if (!url) return pool.query('SELECT upstream, count, last_ok, last_seen FROM upstream_stats ORDER BY upstream');
  const rows = await (await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(4000) })).json();
  return { rows: rows.map((r) => ({ ...r, last_seen: r.last_seen ? new Date(r.last_seen * 1000) : null })) };
}

// ผู้ดูแลระบบเท่านั้น · pending = ปกติที่ QUEUED + PROCESSING (P ของ G6)
// upstream down เมื่อคำขอล่าสุดล้มเหลว หรือเงียบเกิน 30 วินาทีขณะที่ตัวอื่นยังตอบ
export async function GET() {
  const { deny } = await guard('admin');
  if (deny) return deny;
  const [q, s, u] = await Promise.all([
    pool.query(`SELECT count(*) FILTER (WHERE NOT urgent AND status IN ('QUEUED','PROCESSING'))::int AS pending,
                       count(*) FILTER (WHERE urgent AND status IN ('QUEUED','PROCESSING'))::int AS pending_urgent,
                       count(*) FILTER (WHERE status = 'PROCESSING')::int AS processing
                FROM items`),
    pool.query('SELECT paused FROM dispatcher_state LIMIT 1'),
    upstreamStats(),
  ]);
  const now = Date.now();
  const fresh = (r) => r.last_seen && now - new Date(r.last_seen).getTime() <= STALE_MS;
  const upstreams = u.rows.map((r) => {
    const silent = !fresh(r) && u.rows.some((o) => o !== r && o.last_ok && fresh(o));
    return { ...r, state: r.last_ok && !silent ? 'up' : 'down' };
  });
  return Response.json({ ...q.rows[0], paused: Boolean(s.rows[0]?.paused), upstreams });
}
