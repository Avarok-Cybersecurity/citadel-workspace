/**
 * Problem reports in D1 (migrations/0020_bug_reports.sql). Only Avarok reads them, through the
 * signed support API; nothing here is reachable from a tenant's object or a browser read.
 */
export const RETENTION_MS = 90 * 24 * 3600 * 1000;
/** The hour a rate-limit row counts. */
export const hourOf = (nowMs) => Math.floor(nowMs / 3_600_000);
/**
 * The most reports kept at once, at most 96 KiB each: under 200 MB of the database the tenant
 * registry also lives in, whoever is sending. Past it a report is refused, never swapped for an
 * older one, so a flood cannot push out a report nobody has read.
 */
export const MAX_STORED_REPORTS = 2000;
const LIST_LIMIT = 100;
/** Sorts after every report id (`br_...`): a cursor without an id starts after its whole millisecond. */
const AFTER_EVERY_ID = "~";

export class BugReportStore {
  constructor(db) {
    this.db = db;
  }

  /**
   * Counts one send by `ipHash` in `hour` and answers whether it is within both limits. A refused
   * send writes nothing, so one address cannot use up everyone's hour, and the rows an hour can
   * add are bounded by `everyone`.
   */
  async admit(ipHash, hour, { perAddress, everyone }) {
    const [, counted] = await this.db.batch([
      this.#dropPastHours(hour),
      this.db
        .prepare(
          "INSERT INTO bug_report_attempts (ip_hash, hour, count) SELECT ?1, ?2, 1 " +
            "WHERE (SELECT COALESCE(SUM(count), 0) FROM bug_report_attempts WHERE hour = ?2) < ?3 " +
            "ON CONFLICT (ip_hash, hour) DO UPDATE SET count = count + 1 WHERE count < ?4 RETURNING count",
        )
        .bind(ipHash, hour, everyone, perAddress),
    ]);
    return counted.results.length === 1;
  }

  #dropPastHours(hour) {
    return this.db.prepare("DELETE FROM bug_report_attempts WHERE hour < ?").bind(hour);
  }

  /**
   * Stores a report: false when `cap` are already kept. Its time is after every stored one's, even
   * when two arrive in one millisecond or out of order, so a reader's cursor never passes a report
   * that is stored later.
   */
  async insert({ id, tenant, surface, contact, body }, nowMs, cap) {
    const done = await this.db
      .prepare(
        "INSERT INTO bug_reports (id, tenant, surface, contact, body, received_at_ms, expires_at_ms) " +
          "SELECT ?1, ?2, ?3, ?4, ?5, at, at + ?7 FROM " +
          "(SELECT MAX(?6, COALESCE((SELECT MAX(received_at_ms) FROM bug_reports), 0) + 1) AS at) " +
          "WHERE (SELECT COUNT(*) FROM bug_reports) < ?8",
      )
      .bind(id, tenant, surface, contact, body, nowMs, RETENTION_MS, cap)
      .run();
    return done.meta.changes === 1;
  }

  /**
   * The oldest reports after the cursor `(sinceMs, afterId)`, without bodies. Oldest first, so a
   * reader that takes the last one as its next cursor reaches every report however many wait.
   */
  async list(sinceMs, afterId, nowMs) {
    const { results } = await this.db
      .prepare("SELECT id, tenant, surface, contact IS NOT NULL AS contactable, received_at_ms FROM bug_reports " +
        "WHERE (received_at_ms, id) > (?, ?) AND expires_at_ms > ? ORDER BY received_at_ms, id LIMIT ?")
      .bind(sinceMs, afterId ?? AFTER_EVERY_ID, nowMs, LIST_LIMIT)
      .all();
    return results.map((r) => ({ ...r, contactable: r.contactable === 1 }));
  }

  /** One report with its body, or null when there is none or it has expired. */
  async get(id, nowMs) {
    return (await this.db
      .prepare("SELECT id, tenant, surface, contact, body, received_at_ms FROM bug_reports WHERE id = ? AND expires_at_ms > ?")
      .bind(id, nowMs)
      .first()) ?? null;
  }

  /** Deletes the reports past their 90 days (how many went) and the address hashes of past hours. */
  async purge(nowMs) {
    const [done] = await this.db.batch([
      this.db.prepare("DELETE FROM bug_reports WHERE expires_at_ms <= ?").bind(nowMs),
      this.#dropPastHours(hourOf(nowMs)),
    ]);
    return done.meta.changes;
  }
}
