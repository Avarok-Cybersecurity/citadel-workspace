-- The operator dashboard (control/operator.mjs; docs/plans/operator-dashboard/PLAN.md).

-- Growth needs history the census overwrites (tenant_auth_versions keeps only the latest sample),
-- so the monitor appends one row per active tenant per UTC day: the first sample of the day is
-- kept and never changed (INSERT ... ON CONFLICT DO NOTHING). Counts only: no slug, no name.
CREATE TABLE operator_daily (
  day        TEXT    NOT NULL CHECK (length(day) = 10),
  tenant_id  TEXT    NOT NULL,
  tier       TEXT    NOT NULL,
  accounts   INTEGER NOT NULL CHECK (accounts >= 0),
  sampled_at INTEGER NOT NULL,
  PRIMARY KEY (day, tenant_id)
);

-- "Fetch new" wakes every tenant's object, so it is served at most once a minute across the
-- deployment: one row, moved forward only by a fetch that finds it old enough (an atomic claim).
CREATE TABLE operator_fetch_gate (
  id    INTEGER NOT NULL PRIMARY KEY CHECK (id = 1),
  at_ms INTEGER NOT NULL
);
