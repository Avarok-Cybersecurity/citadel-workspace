-- Our own TURN servers (TURN_POOL; control/turn).

-- What the every-minute check last found of each (control/turn/check.mjs), read when a member asks
-- for relay servers (health.mjs). One row per server id; `failures` counts checks failed in a row:
-- 0 is healthy.
CREATE TABLE turn_health (
  server_id  TEXT    NOT NULL PRIMARY KEY,
  failures   INTEGER NOT NULL CHECK (failures >= 0),
  detail     TEXT    NOT NULL CHECK (length(detail) <= 300),
  checked_at INTEGER NOT NULL
);

-- Bytes each server says it relayed, by report and workspace (control/turn/usage.mjs). `tag` is the
-- opaque daily tag of pool.mjs `workspaceTag`, never a workspace's name or id. The key makes a report
-- sent twice count once.
CREATE TABLE turn_usage (
  server_id   TEXT    NOT NULL,
  reported_at INTEGER NOT NULL,
  tag         TEXT    NOT NULL,
  bytes       INTEGER NOT NULL CHECK (bytes >= 0),
  PRIMARY KEY (server_id, reported_at, tag)
);
CREATE INDEX turn_usage_tag ON turn_usage (tag, reported_at);
