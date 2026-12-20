/**
 * What the scheduled checks say about each relay server, and what that means for the servers a
 * member is given. Only a fresh, repeated failure takes a server out. Anything unknown -- never
 * checked, not checked lately, the table unreadable -- counts as usable: the agent tries the next
 * server when one does not answer, but it can do nothing with an empty list.
 */

/** Checks failed in a row before a server is left out: one can be the network between. */
export const FAILURES_TO_DROP = 2;
/** Seconds a check speaks for: five missed runs of the every-minute schedule. */
export const FRESH_SECONDS = 300;

/**
 * `{usable, confirmed, allFailing}`: the servers to offer, how many of them a fresh check found
 * working, and whether every one is known to fail. Then all are still offered: a check can be
 * wrong, an empty list always is.
 */
export function believed(servers, readings, now) {
  const fresh = freshReadings(readings, now);
  const up = servers.filter((s) => !knownFailing(fresh, s.id));
  return {
    usable: up.length > 0 ? up : servers,
    allFailing: up.length === 0,
    confirmed: servers.filter((s) => fresh.get(s.id)?.failures === 0).length,
  };
}

/** The readings recent enough to speak for their server, by server id. */
export const freshReadings = (readings, now) => new Map(readings.filter((r) => now - r.checked_at <= FRESH_SECONDS).map((r) => [r.server_id, r]));

/** Whether fresh checks have failed `id` often enough to leave it out. Unknown is not failing. */
export const knownFailing = (fresh, id) => (fresh.get(id)?.failures ?? 0) >= FAILURES_TO_DROP;

export class TurnHealthStore {
  constructor(db) {
    this.db = db;
  }

  /** Every server's last reading. An unreadable table is no reading, never a refusal to mint. */
  async readings() {
    try {
      return (await this.db.prepare("SELECT server_id, failures, checked_at FROM turn_health").all()).results;
    } catch (e) {
      console.error(`[turn] health could not be read, so no server is left out: ${e?.message ?? e}`);
      return [];
    }
  }

  /** Records one check and returns how many have now failed in a row, and how many had before. */
  async record(serverId, ok, detail, now) {
    const before = await this.db.prepare("SELECT failures FROM turn_health WHERE server_id = ?").bind(serverId).first();
    const row = await this.db
      .prepare(
        "INSERT INTO turn_health (server_id, failures, detail, checked_at) VALUES (?1, ?2, ?3, ?4) " +
          "ON CONFLICT (server_id) DO UPDATE SET failures = CASE ?2 WHEN 0 THEN 0 ELSE failures + 1 END, " +
          "detail = excluded.detail, checked_at = excluded.checked_at RETURNING failures",
      )
      .bind(serverId, ok ? 0 : 1, detail.slice(0, 300), now)
      .first();
    return { failures: row.failures, before: before?.failures ?? 0 };
  }
}
