// PostgreSQL pool · schema (Outbox) · บัญชีทดสอบ · ไม่ใช้ ORM
import pg from 'pg';
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

const g = globalThis;
export const pool = g.__invoiceflowPool ??= new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  max: 20,
});

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id bigserial PRIMARY KEY,
  username text UNIQUE NOT NULL,
  password_hash text NOT NULL,
  role text NOT NULL CHECK (role IN ('submitter', 'reviewer', 'admin')),
  unit text CHECK (unit IN ('U1', 'U2'))
);
CREATE TABLE IF NOT EXISTS batches (
  id bigserial PRIMARY KEY,
  user_id bigint NOT NULL REFERENCES users(id),
  unit text NOT NULL,
  urgent boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS items (
  id bigserial PRIMARY KEY,
  batch_id bigint NOT NULL REFERENCES batches(id) ON DELETE CASCADE,
  name text NOT NULL,
  unit text NOT NULL,
  urgent boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'QUEUED',
  original_status text,
  seq int,
  attempts int NOT NULL DEFAULT 0,
  upstream text,
  request_id text,
  raw jsonb,
  answer jsonb,
  reasons jsonb,
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS items_seq_uniq ON items (seq) WHERE seq IS NOT NULL;
CREATE INDEX IF NOT EXISTS items_queued ON items (urgent, id) WHERE status = 'QUEUED';
CREATE INDEX IF NOT EXISTS items_unit_created ON items (unit, created_at);
CREATE TABLE IF NOT EXISTS item_files (
  item_id bigint PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE,
  mime text NOT NULL,
  data bytea NOT NULL
);
CREATE TABLE IF NOT EXISTS overrides (
  id bigserial PRIMARY KEY,
  item_id bigint NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  from_status text NOT NULL,
  to_status text NOT NULL,
  reason text NOT NULL,
  by_user text NOT NULL,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS dispatcher_state (
  id int PRIMARY KEY CHECK (id = 1),
  paused boolean NOT NULL DEFAULT false,
  next_seq int NOT NULL DEFAULT 0,
  urgent_streak int NOT NULL DEFAULT 0
);
INSERT INTO dispatcher_state (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
CREATE TABLE IF NOT EXISTS upstream_stats (
  upstream text PRIMARY KEY,
  count int NOT NULL DEFAULT 0,
  last_ok boolean NOT NULL,
  last_seen timestamptz NOT NULL DEFAULT now()
);
`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// สร้างตาราง · ลองซ้ำระหว่างรอ db พร้อม · advisory lock กันรันซ้อน
export async function migrate({ tries = 30 } = {}) {
  for (let i = 1; ; i++) {
    try {
      const c = await pool.connect();
      try {
        await c.query('SELECT pg_advisory_lock(42001)');
        await c.query(SCHEMA);
      } finally {
        await c.query('SELECT pg_advisory_unlock(42001)').catch(() => {});
        c.release();
      }
      return;
    } catch (e) {
      if (i >= tries) throw e;
      console.warn(`[db] migrate ครั้งที่ ${i} ไม่สำเร็จ: ${e.message} · ลองใหม่`);
      await sleep(2000);
    }
  }
}

// รูปแบบ scrypt$<salt hex>$<hash hex>
export function hashPassword(password) {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString('hex')}$${scryptSync(password, salt, 32).toString('hex')}`;
}

export function verifyPassword(password, stored) {
  const [kind, saltHex, hashHex] = String(stored).split('$');
  if (kind !== 'scrypt' || !saltHex || !hashHex) return false;
  const want = Buffer.from(hashHex, 'hex');
  const got = scryptSync(String(password), Buffer.from(saltHex, 'hex'), want.length);
  return timingSafeEqual(want, got);
}

export const SEED_USERS = [
  { username: 'staff1', role: 'submitter', unit: 'U1' },
  { username: 'staff2', role: 'submitter', unit: 'U2' },
  { username: 'reviewer1', role: 'reviewer', unit: null },
  { username: 'admin1', role: 'admin', unit: null },
];

// โหมดจำลองใช้รหัสผ่านทดสอบตาม DESIGN 7.2 · โหมด GPU อ่านจาก SEED_PASSWORD
export async function seedUsers() {
  const password = process.env.AI_MODE === 'gpu' ? process.env.SEED_PASSWORD : 'Hw-test-pass';
  if (!password) {
    console.error('[db] ไม่ได้ตั้ง SEED_PASSWORD ในโหมด GPU · ไม่สร้างบัญชี');
    return;
  }
  for (const u of SEED_USERS) {
    await pool.query(
      `INSERT INTO users (username, password_hash, role, unit) VALUES ($1, $2, $3, $4)
       ON CONFLICT (username) DO UPDATE SET password_hash = EXCLUDED.password_hash,
         role = EXCLUDED.role, unit = EXCLUDED.unit`,
      [u.username, hashPassword(password), u.role, u.unit],
    );
  }
}
