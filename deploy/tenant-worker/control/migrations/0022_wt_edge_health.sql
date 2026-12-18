-- The WebTransport edges on our relays (control/wt).

-- Each edge's last heartbeat (control/wt/status.mjs), read when a member's agent asks which edge to
-- measure (control/wt/choose.mjs). One row per relay id; a newer report replaces an older one only.
CREATE TABLE wt_edge_health (
  server_id   TEXT    NOT NULL PRIMARY KEY,
  active      INTEGER NOT NULL CHECK (active >= 0),
  max         INTEGER NOT NULL CHECK (max >= 0),
  ready       INTEGER NOT NULL CHECK (ready IN (0, 1)),
  reported_at INTEGER NOT NULL
);
