/**
 * The operator dashboard's body: the neutral "not available" state for everyone but the owner's
 * device, otherwise the snapshot ("as of 13:00 UTC") and Fetch new. Single column on a phone.
 */
import { BarChart3 } from 'lucide-react';
import { EmptyState } from '@/components/ui/empty-state';
import { utcTime } from '@/lib/operator/operator-state';
import type { OperatorAsk } from '@/lib/operator/operator-port';
import type { OperatorSnapshot } from '@/lib/operator/operator-model';
import { useOperatorDashboard, type OperatorDashboard as Dashboard } from './use-operator-dashboard';
import { GrowthSection, HeadlineTiles, RelaySection, ReportsSection, WorkspacesSection } from './SnapshotSections';
import { LiveSection } from './LiveSection';

export function OperatorDashboard({ ask, nowMs }: { ask: OperatorAsk; nowMs: () => number }): JSX.Element {
  const { view, fetch, fetchNew }: Dashboard = useOperatorDashboard(ask, nowMs);
  if (view.kind === 'checking') return <p className="text-sm text-muted-foreground" role="status">Checking…</p>;
  if (view.kind === 'unavailable') {
    return <EmptyState icon={BarChart3} title="Not available" description="There is nothing to show on this device." />;
  }
  if (view.kind === 'failed') return <EmptyState icon={BarChart3} title="Could not load" description={view.why} />;
  const s: OperatorSnapshot = view.snapshot;
  const now: number = nowMs();
  return (
    <div className="flex flex-col gap-4" data-testid="operator-dashboard">
      <p className="text-sm text-muted-foreground" data-testid="operator-as-of">
        {s.as_of_ms === null ? 'No sample taken yet.' : `As of ${utcTime(s.as_of_ms, now)}`}
      </p>
      <HeadlineTiles s={s} />
      <LiveSection fetch={fetch} fetchNew={fetchNew} nowMs={now} />
      <GrowthSection s={s} />
      <WorkspacesSection s={s} />
      <RelaySection s={s} />
      <ReportsSection s={s} />
    </div>
  );
}
