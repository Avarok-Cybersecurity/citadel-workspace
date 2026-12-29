-- Datagram pairs on the WebTransport edges (control/wt/pairs.mjs, deploy/wt-edge).

-- How full each edge's pair pool is, from its heartbeat (control/wt/status.mjs). NULL from a relay
-- that does not report it: unknown, and such an edge is never chosen to open a pair (choose.mjs).
ALTER TABLE wt_edge_health ADD COLUMN pair_active INTEGER CHECK (pair_active >= 0);
ALTER TABLE wt_edge_health ADD COLUMN pair_max INTEGER CHECK (pair_max >= 0);

-- Bytes each edge's pairs relayed, by report and workspace (control/wt/pair-usage.mjs). `tag` is
-- the opaque daily tag the pair's token carried (turn/pool.mjs `workspaceTag` under that edge's
-- secret), never a workspace's name or id. The key makes a report sent twice count once.
CREATE TABLE wt_pair_usage (
  server_id   TEXT    NOT NULL,
  reported_at INTEGER NOT NULL,
  tag         TEXT    NOT NULL,
  bytes       INTEGER NOT NULL CHECK (bytes >= 0),
  PRIMARY KEY (server_id, reported_at, tag)
);
CREATE INDEX wt_pair_usage_tag ON wt_pair_usage (tag, reported_at);

-- What a tenant's pairs relayed each period, counted against its relay allowance (billing/tiers.json
-- `metering.relay_quota_fields`). A period sampled before pairs were metered had none counted.
ALTER TABLE tenant_usage ADD COLUMN wt_pair_bytes INTEGER NOT NULL DEFAULT 0;
