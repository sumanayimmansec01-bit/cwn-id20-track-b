import fs from 'node:fs';
import path from 'node:path';

// compose mount .git ของ repository ที่ /repo/.git (อ่านอย่างเดียว) · รันนอก docker ลองหา .git จากโฟลเดอร์แม่
const CANDIDATES = [process.env.GIT_DIR, '/repo/.git', path.resolve(process.cwd(), '../../.git')].filter(Boolean);

const read = (file) => fs.readFileSync(file, 'utf8').trim();

function resolveRef(gitDir, ref) {
  try {
    return read(path.join(gitDir, ref));
  } catch {
    // ref ที่ถูก pack แล้วอยู่ใน packed-refs บรรทัดละ "<sha> <ref>"
    const line = read(path.join(gitDir, 'packed-refs'))
      .split('\n')
      .find((l) => l.endsWith(` ${ref}`));
    return line?.split(' ')[0];
  }
}

// คืนรหัส commit แบบสั้น 7 ตัว หรือ 'unknown' · รองรับ detached HEAD
export function shortCommit() {
  for (const gitDir of CANDIDATES) {
    try {
      const head = read(path.join(gitDir, 'HEAD'));
      const sha = head.startsWith('ref: ') ? resolveRef(gitDir, head.slice(5)) : head;
      if (/^[0-9a-f]{40,64}$/.test(sha ?? '')) return sha.slice(0, 7);
    } catch {}
  }
  return 'unknown';
}
