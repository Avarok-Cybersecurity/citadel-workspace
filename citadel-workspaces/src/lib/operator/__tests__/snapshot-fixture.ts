/** A snapshot as control/operator-snapshot.mjs shapes it, for the dashboard's tests. */
import type { OperatorSnapshot } from '../operator-model';

export const SNAPSHOT: OperatorSnapshot = {
  generated_at_ms: 1_800_000_060_000,
  as_of_ms: 1_799_996_400_000,
  workspaces: { active: 3, suspended: 1, pending: 0, by_tier: { free: 2, team: 1 } },
  accounts: {
    total: 17,
    by_workspace: [
      { workspace: 'acme', tier: 'team', accounts: 12, sampled_at_ms: 1_799_996_400_000 },
      { workspace: 'bench', tier: 'free', accounts: 5, sampled_at_ms: 1_799_996_400_000 },
    ],
  },
  activity: { by_workspace: [{ workspace: 'acme', active_seconds: 7200, peak_connections: 9 }] },
  relay: {
    by_workspace: [{ workspace: 'acme', relay_bytes: 3_221_225_472, turn_bytes: 1_073_741_824, turn_refused_bytes: 0, relay_gb_included: 2, overage_gb: 1, overage_gb_reported: 0 }],
    turn_servers: [{ server_id: 'us-east', failures: 0, checked_at_ms: 1_799_996_400_000 }],
    turn_bytes_by_server_7d: [{ server_id: 'us-east', bytes: 1_073_741_824 }],
  },
  growth: {
    daily: [{ day: '2026-12-16', workspaces: 3, accounts: 15 }, { day: '2026-12-17', workspaces: 4, accounts: 17 }],
    new_workspaces_7d: 1, new_accounts_7d: null,
  },
  bug_reports: {
    total: 4,
    by_day: [{ day: '2026-12-15', count: 1 }, { day: '2026-12-17', count: 3 }],
    by_surface: [{ surface: 'chat', count: 3 }, { surface: 'files', count: 1 }],
    app_versions: [{ version: 'seq 812', count: 4 }],
    agent_versions: [{ version: '0.15.30', count: 3 }, { version: 'not connected', count: 1 }],
  },
};
