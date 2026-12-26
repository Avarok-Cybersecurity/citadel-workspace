-- A new claim code for whoever created the workspace (control/claim-reissue.mjs).
--
-- Additive: every column is nullable or has a default, and a control plane from before this
-- migration names its columns in every statement, so it reads and writes the table as it did.
-- A tenant it creates has no `reissue_hash` and so cannot be given a new code.
--
-- `reissue_hash` is SHA-256 of the secret only the creating browser was given. `claim_issued_at`
-- (seconds) is when a claim code was first handed over, NULL until then: a paid tenant's is its
-- creator's first collection after paying. `reissue_attempt` numbers the re-issues; the tenant's
-- object refuses an attempt it has seen a later one of.
ALTER TABLE tenants ADD COLUMN reissue_hash TEXT;
ALTER TABLE tenants ADD COLUMN claim_issued_at INTEGER;
ALTER TABLE tenants ADD COLUMN reissue_attempt INTEGER NOT NULL DEFAULT 0;

-- Re-issue requests per hashed key (a client address, or one workspace) per hour. Rows for past
-- hours are deleted by the batch that counts the current one, as coupon_attempts' are.
CREATE TABLE claim_reissue_attempts (
  key_hash TEXT NOT NULL,
  hour     INTEGER NOT NULL,
  count    INTEGER NOT NULL CHECK (count >= 1),
  PRIMARY KEY (key_hash, hour)
);
