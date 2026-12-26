/** Claim-code re-issue in D1 (migrations/0024_claim_reissue.sql). Nothing is decided here. */

/**
 * What `claim_hash` holds while a re-issue is under way: no digest, so no code matches it and the
 * claim-code billing portal stays shut until the new code's hash is written.
 */
export const REISSUING = "reissuing";

export class ClaimReissueStore {
  constructor(db) {
    this.db = db;
  }

  /** Counts one request by `keyHash` in `hour`, dropping past hours: the count so far, this one included. */
  async countAttempt(keyHash, hour) {
    const [, counted] = await this.db.batch([
      this.db.prepare("DELETE FROM claim_reissue_attempts WHERE hour < ?").bind(hour),
      this.db
        .prepare(
          "INSERT INTO claim_reissue_attempts (key_hash, hour, count) VALUES (?, ?, 1) " +
            "ON CONFLICT (key_hash, hour) DO UPDATE SET count = count + 1 RETURNING count",
        )
        .bind(keyHash, hour),
    ]);
    return counted.results[0].count;
  }

  /**
   * Shuts the old code out of the registry and numbers this attempt: the number, or null when the
   * row is no longer this active tenant. A paid tenant's uncollected code goes with it, and a
   * re-issue that is the first time a code is handed over is what starts the window.
   */
  async begin(slug, tenantId, now) {
    const row = await this.db
      .prepare(
        "UPDATE tenants SET claim_hash = ?, claim_sealed = NULL, claim_issued_at = COALESCE(claim_issued_at, ?), " +
          "reissue_attempt = reissue_attempt + 1 WHERE slug = ? AND tenant_id = ? AND status = 'active' RETURNING reissue_attempt, claim_issued_at",
      )
      .bind(REISSUING, now, slug, tenantId)
      .first();
    return row === null ? null : { attempt: row.reissue_attempt, issuedAt: row.claim_issued_at };
  }

  /** Records the code's hash for attempt `attempt`; false when a later attempt has begun. */
  async finish(slug, tenantId, attempt, claimHash) {
    const done = await this.db
      .prepare("UPDATE tenants SET claim_hash = ? WHERE slug = ? AND tenant_id = ? AND reissue_attempt = ?")
      .bind(claimHash, slug, tenantId, attempt)
      .run();
    return done.meta.changes === 1;
  }

  /** The workspace is claimed: puts back the code's hash if an interrupted re-issue had shut it out. */
  async restore(slug, tenantId, claimHash) {
    await this.db
      .prepare("UPDATE tenants SET claim_hash = ? WHERE slug = ? AND tenant_id = ? AND claim_hash = ?")
      .bind(claimHash, slug, tenantId, REISSUING)
      .run();
  }
}
