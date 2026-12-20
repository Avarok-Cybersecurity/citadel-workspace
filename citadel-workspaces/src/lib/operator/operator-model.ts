/**
 * The operator dashboard's figures as the control plane sends them (deploy/tenant-worker/control/
 * operator-snapshot.mjs and operator-live.mjs), read field by field from the agent's answer body.
 * Pure: a body that is not that shape is refused with why, never shown half-read.
 */

export interface WorkspaceCount { readonly workspace: string; readonly tier: string; readonly accounts: number; readonly sampled_at_ms: number }
export interface WorkspaceActivity { readonly workspace: string; readonly active_seconds: number; readonly peak_connections: number }
export interface WorkspaceRelay {
  readonly workspace: string; readonly relay_bytes: number; readonly turn_bytes: number; readonly turn_refused_bytes: number;
  readonly relay_gb_included: number | null; readonly overage_gb: number; readonly overage_gb_reported: number;
}
export interface TurnServer { readonly server_id: string; readonly failures: number; readonly checked_at_ms: number }
export interface ServerBytes { readonly server_id: string; readonly bytes: number }
export interface DayGrowth { readonly day: string; readonly workspaces: number; readonly accounts: number }
export interface DayCount { readonly day: string; readonly count: number }
export interface SurfaceCount { readonly surface: string; readonly count: number }
export interface VersionCount { readonly version: string; readonly count: number }

export interface OperatorSnapshot {
  readonly generated_at_ms: number;
  readonly as_of_ms: number | null;
  readonly workspaces: { readonly active: number; readonly suspended: number; readonly pending: number; readonly by_tier: Readonly<Record<string, number>> };
  readonly accounts: { readonly total: number; readonly by_workspace: readonly WorkspaceCount[] };
  readonly activity: { readonly by_workspace: readonly WorkspaceActivity[] };
  readonly relay: { readonly by_workspace: readonly WorkspaceRelay[]; readonly turn_servers: readonly TurnServer[]; readonly turn_bytes_by_server_7d: readonly ServerBytes[] };
  readonly growth: { readonly daily: readonly DayGrowth[]; readonly new_workspaces_7d: number; readonly new_accounts_7d: number | null };
  readonly bug_reports: {
    readonly total: number; readonly by_day: readonly DayCount[]; readonly by_surface: readonly SurfaceCount[];
    readonly app_versions: readonly VersionCount[]; readonly agent_versions: readonly VersionCount[];
  };
}

export interface LiveWorkspace {
  readonly workspace: string; readonly reached: boolean; readonly running?: boolean; readonly connections_now?: number;
  readonly accounts?: number; readonly peak_connections?: number; readonly active_seconds?: number;
}
export interface OperatorLive { readonly fetched_at_ms: number; readonly workspaces: readonly LiveWorkspace[] }

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

class Shape extends Error {}
function obj(v: unknown, at: string): Obj { if (!isObj(v)) throw new Shape(`${at} is not an object`); return v; }
function num(v: unknown, at: string): number { if (typeof v !== 'number' || !Number.isFinite(v)) throw new Shape(`${at} is not a number`); return v; }
function numOrNull(v: unknown, at: string): number | null { return v === null ? null : num(v, at); }
function str(v: unknown, at: string): string { if (typeof v !== 'string') throw new Shape(`${at} is not text`); return v; }
function list<T>(v: unknown, at: string, item: (o: Obj, at: string) => T): T[] {
  if (!Array.isArray(v)) throw new Shape(`${at} is not a list`);
  return v.map((e: unknown, i: number): T => item(obj(e, `${at}[${i}]`), `${at}[${i}]`));
}
function counts(v: unknown, at: string): Record<string, number> {
  const o: Obj = obj(v, at);
  return Object.fromEntries(Object.entries(o).map(([k, n]: [string, unknown]): [string, number] => [k, num(n, `${at}.${k}`)]));
}
const versions = (v: unknown, at: string): VersionCount[] => list(v, at, (o: Obj, a: string): VersionCount => ({ version: str(o.version, `${a}.version`), count: num(o.count, `${a}.count`) }));

function snapshotOf(v: unknown): OperatorSnapshot {
  const s: Obj = obj(v, 'snapshot');
  const w: Obj = obj(s.workspaces, 'workspaces');
  const a: Obj = obj(s.accounts, 'accounts');
  const r: Obj = obj(s.relay, 'relay');
  const g: Obj = obj(s.growth, 'growth');
  const b: Obj = obj(s.bug_reports, 'bug_reports');
  return {
    generated_at_ms: num(s.generated_at_ms, 'generated_at_ms'),
    as_of_ms: numOrNull(s.as_of_ms, 'as_of_ms'),
    workspaces: { active: num(w.active, 'active'), suspended: num(w.suspended, 'suspended'), pending: num(w.pending, 'pending'), by_tier: counts(w.by_tier, 'by_tier') },
    accounts: {
      total: num(a.total, 'accounts.total'),
      by_workspace: list(a.by_workspace, 'accounts', (o: Obj, at: string): WorkspaceCount => ({
        workspace: str(o.workspace, at), tier: str(o.tier, at), accounts: num(o.accounts, at), sampled_at_ms: num(o.sampled_at_ms, at),
      })),
    },
    activity: {
      by_workspace: list(obj(s.activity, 'activity').by_workspace, 'activity', (o: Obj, at: string): WorkspaceActivity => ({
        workspace: str(o.workspace, at), active_seconds: num(o.active_seconds, at), peak_connections: num(o.peak_connections, at),
      })),
    },
    relay: {
      by_workspace: list(r.by_workspace, 'relay', (o: Obj, at: string): WorkspaceRelay => ({
        workspace: str(o.workspace, at), relay_bytes: num(o.relay_bytes, at), turn_bytes: num(o.turn_bytes, at), turn_refused_bytes: num(o.turn_refused_bytes, at),
        relay_gb_included: numOrNull(o.relay_gb_included, at), overage_gb: num(o.overage_gb, at), overage_gb_reported: num(o.overage_gb_reported, at),
      })),
      turn_servers: list(r.turn_servers, 'turn_servers', (o: Obj, at: string): TurnServer => ({ server_id: str(o.server_id, at), failures: num(o.failures, at), checked_at_ms: num(o.checked_at_ms, at) })),
      turn_bytes_by_server_7d: list(r.turn_bytes_by_server_7d, 'turn_bytes', (o: Obj, at: string): ServerBytes => ({ server_id: str(o.server_id, at), bytes: num(o.bytes, at) })),
    },
    growth: {
      daily: list(g.daily, 'daily', (o: Obj, at: string): DayGrowth => ({ day: str(o.day, at), workspaces: num(o.workspaces, at), accounts: num(o.accounts, at) })),
      new_workspaces_7d: num(g.new_workspaces_7d, 'new_workspaces_7d'),
      new_accounts_7d: numOrNull(g.new_accounts_7d, 'new_accounts_7d'),
    },
    bug_reports: {
      total: num(b.total, 'bug_reports.total'),
      by_day: list(b.by_day, 'by_day', (o: Obj, at: string): DayCount => ({ day: str(o.day, at), count: num(o.count, at) })),
      by_surface: list(b.by_surface, 'by_surface', (o: Obj, at: string): SurfaceCount => ({ surface: str(o.surface, at), count: num(o.count, at) })),
      app_versions: versions(b.app_versions, 'app_versions'),
      agent_versions: versions(b.agent_versions, 'agent_versions'),
    },
  };
}

function liveOf(v: unknown): OperatorLive {
  const l: Obj = obj(obj(v, 'answer').live, 'live');
  return {
    fetched_at_ms: num(l.fetched_at_ms, 'fetched_at_ms'),
    workspaces: list(l.workspaces, 'workspaces', (o: Obj, at: string): LiveWorkspace => o.reached === true
      ? {
        workspace: str(o.workspace, at), reached: true, running: o.running === true, connections_now: num(o.connections_now, at),
        accounts: num(o.accounts, at), peak_connections: num(o.peak_connections, at), active_seconds: num(o.active_seconds, at),
      }
      : { workspace: str(o.workspace, at), reached: false }),
  };
}

export type Read<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly why: string };

function read<T>(body: string, shape: (v: unknown) => T): Read<T> {
  try {
    return { ok: true, value: shape(JSON.parse(body) as unknown) };
  } catch (e: unknown) {
    return { ok: false, why: e instanceof Shape ? e.message : 'the answer is not JSON' };
  }
}

export const readSnapshot = (body: string): Read<OperatorSnapshot> => read(body, snapshotOf);
export const readLive = (body: string): Read<OperatorLive> => read(body, liveOf);

/** How long to wait before Fetch new may be asked again, from a 429 body; null when it says nothing usable. */
export function retryAfterMs(body: string): number | null {
  try {
    const v: unknown = (JSON.parse(body) as Obj).retry_after_ms;
    return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null;
  } catch {
    return null;
  }
}
