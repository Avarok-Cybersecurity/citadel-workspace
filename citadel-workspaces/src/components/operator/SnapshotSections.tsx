/** The snapshot's figures: headline tiles, growth, each workspace, relay and problem reports. */
import { formatBytes } from '@/lib/format-bytes';
import { duration } from '@/lib/operator/operator-state';
import type { OperatorSnapshot, ServerBytes, VersionCount, WorkspaceActivity, WorkspaceCount, WorkspaceRelay } from '@/lib/operator/operator-model';
import { BarChart } from './BarChart';
import { CountsTable, Section, StatTile } from './OperatorParts';

const n = (v: number): string => v.toLocaleString('en-US');
const versionRows = (list: readonly VersionCount[]): string[][] => list.map((v: VersionCount): string[] => [v.version, n(v.count)]);

export function HeadlineTiles({ s }: { s: OperatorSnapshot }): JSX.Element {
  const peak: number = Math.max(0, ...s.activity.by_workspace.map((a: WorkspaceActivity): number => a.peak_connections));
  const relay: number = s.relay.by_workspace.reduce((t: number, r: WorkspaceRelay): number => t + r.relay_bytes, 0);
  const weekAccounts: number | null = s.growth.new_accounts_7d;
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" data-testid="operator-tiles">
      <StatTile label="Workspaces" value={n(s.workspaces.active)} note={`${s.workspaces.suspended} suspended · ${s.workspaces.pending} pending`} />
      <StatTile label="Accounts" value={n(s.accounts.total)} note={weekAccounts === null ? 'less than a week of history' : `${weekAccounts >= 0 ? '+' : ''}${weekAccounts} in 7 days`} />
      <StatTile label="Peak connections" value={n(peak)} note="busiest workspace, this period" />
      <StatTile label="Relay this period" value={formatBytes(relay)} note={`${s.bug_reports.total} problem reports`} />
    </div>
  );
}

export function GrowthSection({ s }: { s: OperatorSnapshot }): JSX.Element {
  return (
    <Section title="Growth">
      <div className="grid gap-4 sm:grid-cols-2">
        <BarChart title="Accounts" unit="accounts" points={s.growth.daily.map((d) => ({ label: d.day, value: d.accounts }))} />
        <BarChart title="Workspaces" unit="workspaces" points={s.growth.daily.map((d) => ({ label: d.day, value: d.workspaces }))} />
      </div>
      <p className="mt-2 text-xs text-muted-foreground">{`${s.growth.new_workspaces_7d} new workspaces in the last 7 days.`}</p>
    </Section>
  );
}

export function WorkspacesSection({ s }: { s: OperatorSnapshot }): JSX.Element {
  const activity: Map<string, WorkspaceActivity> = new Map(s.activity.by_workspace.map((a: WorkspaceActivity) => [a.workspace, a] as const));
  const relay: Map<string, WorkspaceRelay> = new Map(s.relay.by_workspace.map((r: WorkspaceRelay) => [r.workspace, r] as const));
  const rows: string[][] = s.accounts.by_workspace.map((w: WorkspaceCount): string[] => {
    const a: WorkspaceActivity | undefined = activity.get(w.workspace);
    const r: WorkspaceRelay | undefined = relay.get(w.workspace);
    return [
      w.workspace, w.tier, n(w.accounts), a === undefined ? '-' : duration(a.active_seconds), a === undefined ? '-' : n(a.peak_connections),
      r === undefined ? '-' : formatBytes(r.relay_bytes), r === undefined ? '-' : `${r.overage_gb} GB`,
    ];
  });
  return (
    <Section title="Workspaces">
      <CountsTable empty="No workspace has been counted yet."
        columns={[{ label: 'Workspace' }, { label: 'Tier' }, { label: 'Accounts', numeric: true }, { label: 'Active', numeric: true }, { label: 'Peak', numeric: true }, { label: 'Relay', numeric: true }, { label: 'Overage', numeric: true }]}
        rows={rows} />
    </Section>
  );
}

export function RelaySection({ s }: { s: OperatorSnapshot }): JSX.Element {
  const week: Map<string, number> = new Map(s.relay.turn_bytes_by_server_7d.map((b: ServerBytes) => [b.server_id, b.bytes] as const));
  return (
    <Section title="Relay servers">
      <CountsTable empty="No relay server has been checked yet."
        columns={[{ label: 'Server' }, { label: 'Failed checks', numeric: true }, { label: '7 days', numeric: true }]}
        rows={s.relay.turn_servers.map((t): string[] => [t.server_id, n(t.failures), formatBytes(week.get(t.server_id) ?? 0)])} />
    </Section>
  );
}

export function ReportsSection({ s }: { s: OperatorSnapshot }): JSX.Element {
  return (
    <Section title="Problem reports">
      <BarChart title="Problem reports" unit="reports" points={s.bug_reports.by_day.map((d) => ({ label: d.day, value: d.count }))} />
      <div className="mt-4 grid gap-4 md:grid-cols-3">
        <CountsTable empty="No reports." columns={[{ label: 'Where' }, { label: 'Reports', numeric: true }]} rows={s.bug_reports.by_surface.map((v): string[] => [v.surface, n(v.count)])} />
        <CountsTable empty="No app versions reported." columns={[{ label: 'App' }, { label: 'Reports', numeric: true }]} rows={versionRows(s.bug_reports.app_versions)} />
        <CountsTable empty="No agent versions reported." columns={[{ label: 'Agent' }, { label: 'Reports', numeric: true }]} rows={versionRows(s.bug_reports.agent_versions)} />
      </div>
    </Section>
  );
}
