import { gate } from '../components/gate.js';
import ResultsView from '../components/ResultsView.js';

export const dynamic = 'force-dynamic';

export default async function ResultsPage() {
  const user = await gate('/results');
  return (
    <section>
      <h1>ผลการอ่านใบแจ้งหนี้{user.unit ? ` · แผนก ${user.unit}` : ' · ทุกแผนก'}</h1>
      <ResultsView role={user.role} />
    </section>
  );
}
