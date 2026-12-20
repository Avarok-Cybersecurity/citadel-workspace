/**
 * D1 reads and writes for the operator dashboard (control/operator.mjs, migration 0022). Counts
 * and aggregates only: a workspace is named by its slug, never by its display name, and nothing
 * here selects a contact, a report body, a claim, a Stripe id or a relay server's detail text.
 * Shaping the rows into the answer is operator-snapshot.mjs's (pure); this file only reads.
 */
import { AUTH_VERSION_KEYS } from "./auth-versions.mjs";

const DAY_MS = 86_400_000;
/** How far back the growth and problem-report series reach. */
export const SERIES_DAYS = 90;
/** One "Fetch new" per this long, across the deployment. */
export const FETCH_INTERVAL_MS = 60_000;

/** `YYYY-MM-DD` (UTC) of `ms`. */
export const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);

const ACCOUNTS = AUTH_VERSION_KEYS.map((k) => `a.${k}`).join(" + ");

export class OperatorStore {
  constructor(db) {
    this.db = db;
  }

  /** The monitor's daily row for a tenant: the first sample of the UTC day is kept, never changed. */
  async recordDaily(tenantId, tier, accounts, nowMs) {
    await this.db
      .prepare("INSERT INTO operator_daily (day, tenant_id, tier, accounts, sampled_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (day, tenant_id) DO NOTHING")
      .bind(dayOf(nowMs), tenantId, tier, accounts, Math.floor(nowMs / 1000))
      .run();
  }

  /**
   * Claims the Fetch-new gate at `nowMs`: `{ admitted: true }`, or `{ admitted: false,
   * retry_after_ms }` while the last fetch is under FETCH_INTERVAL_MS old. One statement, so two
   * fetches racing cannot both be admitted.
   */
  async claimFetch(nowMs) {
    const claimed = await this.db
      .prepare(
        "INSERT INTO operator_fetch_gate (id, at_ms) VALUES (1, ?1) ON CONFLICT (id) DO UPDATE SET at_ms = excluded.at_ms " +
          "WHERE operator_fetch_gate.at_ms <= ?2 RETURNING at_ms",
      )
      .bind(nowMs, nowMs - FETCH_INTERVAL_MS)
      .first();
    if (claimed !== null) return { admitted: true };
    const last = await this.db.prepare("SELECT at_ms FROM operator_fetch_gate WHERE id = 1").first();
    return { admitted: false, retry_after_ms: Math.max(1, last.at_ms + FETCH_INTERVAL_MS - nowMs) };
  }

  /** Everything the snapshot is made of, read in one batch (one consistent view of D1). */
  async snapshotRows(nowMs) {
    const now = Math.floor(nowMs / 1000);
    const since = now - SERIES_DAYS * 86_400;
    const q = (sql, ...args) => this.db.prepare(sql).bind(...args);
    const results = await this.db.batch([
      q("SELECT status, tier, COUNT(*) AS n FROM tenants WHERE status <> 'pending' OR expires_at IS NULL OR expires_at > ? GROUP BY status, tier", now),
      q(`SELECT t.slug AS workspace, t.tier AS tier, ${ACCOUNTS} AS accounts, a.sampled_at AS sampled_at FROM tenants t ` +
        "JOIN tenant_auth_versions a ON a.tenant_id = t.tenant_id WHERE t.status = 'active' ORDER BY t.slug"),
      q("SELECT t.slug AS workspace, u.* FROM tenants t JOIN tenant_usage u ON u.tenant_id = t.tenant_id WHERE t.status = 'active' " +
        "AND u.period_start = (SELECT MAX(period_start) FROM tenant_usage WHERE tenant_id = t.tenant_id) ORDER BY t.slug"),
      q("SELECT server_id, failures, checked_at FROM turn_health ORDER BY server_id"),
      q("SELECT server_id, SUM(bytes) AS bytes FROM turn_usage WHERE reported_at >= ? GROUP BY server_id ORDER BY server_id", now - 7 * 86_400),
      q("SELECT day, COUNT(*) AS workspaces, SUM(accounts) AS accounts FROM operator_daily WHERE day >= ? GROUP BY day ORDER BY day", dayOf(since * 1000)),
      q("SELECT COUNT(*) AS n FROM tenants WHERE status = 'active' AND created_at >= ?", now - 7 * 86_400),
      q("SELECT received_at_ms / ?1 AS day, COUNT(*) AS n FROM bug_reports WHERE expires_at_ms > ?2 AND received_at_ms >= ?3 GROUP BY day ORDER BY day",
        DAY_MS, nowMs, nowMs - SERIES_DAYS * DAY_MS),
      q("SELECT surface, COUNT(*) AS n FROM bug_reports WHERE expires_at_ms > ? GROUP BY surface ORDER BY n DESC, surface", nowMs),
      q("SELECT json_extract(c.value, '$.key') AS key, json_extract(c.value, '$.value') AS value, COUNT(*) AS n " +
        "FROM bug_reports b, json_each(b.body, '$.context') c WHERE b.expires_at_ms > ? AND json_extract(c.value, '$.key') IN ('build', 'agent') GROUP BY key, value", nowMs),
    ]);
    const [tenants, accounts, usage, turnHealth, turnBytes, daily, newWorkspaces, reportDays, surfaces, versions] = results.map((r) => r.results);
    return { tenants, accounts, usage, turnHealth, turnBytes, daily, newWorkspaces: newWorkspaces[0].n, reportDays, surfaces, versions };
  }
}
