import { gate } from '../components/gate.js';
import TelemetryView from '../components/TelemetryView.js';

export const dynamic = 'force-dynamic';

export default async function TelemetryPage() {
  await gate('/telemetry');
  return (
    <section className="card">
      <h1>สถานะระบบ</h1>
      <TelemetryView />
    </section>
  );
}
