/** "Fetch new": the button, what it is doing, and the live figures once they come. */
import { Trace } from '@/components/loading/Trace';
import { RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { duration, utcTime, type FetchView } from '@/lib/operator/operator-state';
import type { LiveWorkspace } from '@/lib/operator/operator-model';
import { CountsTable, Section } from './OperatorParts';

function status(fetch: FetchView, nowMs: number): string {
  switch (fetch.kind) {
    case 'idle': return 'Asks every workspace now. At most once a minute.';
    case 'fetching': return 'Asking every workspace…';
    case 'fetched': return `Fetched at ${utcTime(fetch.live.fetched_at_ms, nowMs)}.`;
    case 'rate-limited': return fetch.until_ms === null ? 'Fetched moments ago. Try again in a minute.' : `Fetched moments ago. Try again after ${utcTime(fetch.until_ms, nowMs)}.`;
    case 'failed': return fetch.why;
  }
}

const row = (w: LiveWorkspace): string[] => w.reached
  ? [w.workspace, w.running === true ? 'running' : 'asleep', String(w.connections_now ?? 0), String(w.accounts ?? 0), String(w.peak_connections ?? 0), duration(w.active_seconds ?? 0)]
  : [w.workspace, 'did not answer', '-', '-', '-', '-'];

export function LiveSection({ fetch, fetchNew, nowMs }: { fetch: FetchView; fetchNew: () => void; nowMs: number }): JSX.Element {
  return (
    <Section title="Online now">
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={fetchNew} disabled={fetch.kind === 'fetching'} className="h-[44px]" data-testid="operator-fetch-new">
          {fetch.kind === 'fetching' ? <Trace className="mr-2 h-4 w-4" label={null} /> : <RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" />}
          Fetch new
        </Button>
        <p className="text-sm text-muted-foreground" role="status" data-testid="operator-fetch-state">{status(fetch, nowMs)}</p>
      </div>
      {fetch.kind === 'fetched' && (
        <div className="mt-4">
          <CountsTable empty="No active workspace."
            columns={[{ label: 'Workspace' }, { label: 'State' }, { label: 'Connected', numeric: true }, { label: 'Accounts', numeric: true }, { label: 'Peak', numeric: true }, { label: 'Active', numeric: true }]}
            rows={fetch.live.workspaces.map(row)} />
        </div>
      )}
    </Section>
  );
}
