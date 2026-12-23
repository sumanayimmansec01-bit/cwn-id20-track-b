import { shortCommit } from './commit.js';
import UtcClock from './UtcClock.js';

// ทุกหน้า: STUDENT_TAG · AI_MODE · commit สั้น · เวลา UTC ของเซิร์ฟเวอร์ · instance id (โหมด GPU)
export default function BuildStamp() {
  const mode = process.env.AI_MODE || 'mock';
  const instance = process.env.VAST_INSTANCE_ID || process.env.INSTANCE_ID;
  const parts = [process.env.STUDENT_TAG || 'unknown', mode, shortCommit()];
  if (mode !== 'mock') parts.push(`instance ${instance || 'unknown'}`);
  return (
    <footer className="build-stamp" data-testid="build-stamp">
      {parts.join(' · ')} · <UtcClock serverMs={Date.now()} />
    </footer>
  );
}
