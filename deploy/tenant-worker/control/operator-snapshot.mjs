/**
 * The operator dashboard's snapshot, shaped from operator-store.mjs's rows (pure: no clock, no
 * I/O). Every field is named here, so a column added to a table later reaches the answer only by
 * being added here: nothing is passed through whole.
 */
import { relayBytes } from "./meter.mjs";

const DAY_MS = 86_400_000;
/** What a problem report's `build` says (the UI's `seq ${__BUILD_SEQ__}`). */
const BUILD = /^seq \d{1,20}$/u;
/** What its `agent` starts with (the UI's agentText: `0.15.30 (macOS)` or `not connected`). */
const AGENT = /^(\d{1,4}\.\d{1,4}\.\d{1,4})(?: \([A-Za-z]{1,20}\))?$/u;

/** A reported version as it may be shown, or `other` for anything that is not version-shaped. */
export function versionOf(key, value) {
  if (typeof value !== "string") return "other";
  if (key === "build") return BUILD.test(value) ? value : "other";
  if (value === "not connected") return value;
  return AGENT.exec(value)?.[1] ?? "other";
}

function versionCounts(rows, key) {
  const counts = new Map();
  for (const row of rows.filter((r) => r.key === key)) {
    const version = versionOf(key, row.value);
    counts.set(version, (counts.get(version) ?? 0) + row.n);
  }
  return [...counts].map(([version, count]) => ({ version, count })).sort((a, b) => b.count - a.count || a.version.localeCompare(b.version));
}

function workspaces(rows) {
  const out = { active: 0, suspended: 0, pending: 0, by_tier: {} };
  for (const { status, tier, n } of rows) {
    out[status] += n;
    if (status === "active") out.by_tier[tier] = (out.by_tier[tier] ?? 0) + n;
  }
  return out;
}

/** The newest accounts total minus the one a week before it, or null without a week of history. */
function newAccounts(daily) {
  const last = daily.at(-1);
  if (last === undefined) return null;
  const weekBefore = new Date(Date.parse(`${last.day}T00:00:00Z`) - 7 * DAY_MS).toISOString().slice(0, 10);
  const then = daily.find((d) => d.day === weekBefore);
  return then === undefined ? null : last.accounts - then.accounts;
}

/** The snapshot answer for `rows` read at `nowMs`. `as_of_ms` is the newest monitor sample, or null. */
export function shapeSnapshot(rows, nowMs) {
  const sampled = [...rows.accounts.map((r) => r.sampled_at), ...rows.usage.map((r) => r.sampled_at)];
  const daily = rows.daily.map((d) => ({ day: d.day, workspaces: d.workspaces, accounts: d.accounts }));
  return {
    generated_at_ms: nowMs,
    as_of_ms: sampled.length === 0 ? null : Math.max(...sampled) * 1000,
    workspaces: workspaces(rows.tenants),
    accounts: {
      total: rows.accounts.reduce((n, r) => n + r.accounts, 0),
      by_workspace: rows.accounts.map((r) => ({ workspace: r.workspace, tier: r.tier, accounts: r.accounts, sampled_at_ms: r.sampled_at * 1000 })),
    },
    activity: {
      by_workspace: rows.usage.map((u) => ({
        workspace: u.workspace, period_start: u.period_start, period_end: u.period_end, active_seconds: u.active_seconds, peak_connections: u.peak_connections,
      })),
    },
    relay: {
      by_workspace: rows.usage.map((u) => ({
        workspace: u.workspace, relay_bytes: relayBytes(u), turn_bytes: u.turn_bytes, turn_refused_bytes: u.turn_refused_bytes,
        relay_gb_included: u.relay_gb_included, overage_gb: u.overage_gb, overage_gb_reported: u.overage_gb_reported,
      })),
      turn_servers: rows.turnHealth.map((t) => ({ server_id: t.server_id, failures: t.failures, checked_at_ms: t.checked_at * 1000 })),
      turn_bytes_by_server_7d: rows.turnBytes.map((t) => ({ server_id: t.server_id, bytes: t.bytes })),
    },
    growth: { daily, new_workspaces_7d: rows.newWorkspaces, new_accounts_7d: newAccounts(daily) },
    bug_reports: {
      total: rows.surfaces.reduce((n, s) => n + s.n, 0),
      by_day: rows.reportDays.map((d) => ({ day: new Date(d.day * DAY_MS).toISOString().slice(0, 10), count: d.n })),
      by_surface: rows.surfaces.map((s) => ({ surface: s.surface, count: s.n })),
      app_versions: versionCounts(rows.versions, "build"),
      agent_versions: versionCounts(rows.versions, "agent"),
    },
  };
}
