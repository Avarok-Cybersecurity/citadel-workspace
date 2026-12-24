/**
 * What a relay renders beside coturn when its inventory entry says `"webtransport": true`: the
 * WebTransport edge's settings, its unit, and what its two timers are told (server/wt-edge-ops.py).
 * A server without it renders none of this, and nothing else of it changes (test/render.test.mjs).
 */
import { WT } from "./limits.mjs";
import { wtHost } from "./wt-host.mjs";

/** Where the edge's files live on the server, decided here; install-wt.sh and the unit read them. */
export const WT_PATHS = {
  binary: "/usr/local/bin/citadel-wt-edge",
  secret: "/etc/wt-edge/secret",
  // Present only while the secret is being replaced (README.md "A new secret"); install-wt.sh
  // installs the drop-in below while it exists and removes it once it is gone.
  previousSecret: "/etc/wt-edge/secret.previous",
  tls: "/etc/wt-edge/tls",
};

/** The top-level inventory fields the edge needs, or an error naming the first that is wrong. */
export function readWtInventory(inventory) {
  wtHost(inventory, "x");
  const upstream = inventory.wt_upstream ?? "";
  if (!/^wss:\/\/[^\s/]*\{org\}[^\s/]*\/$/.test(upstream) || upstream.split("{org}").length !== 2) {
    throw new Error("inventory: wt_upstream is a wss:// URL naming {org} once in its host, ending in /");
  }
  for (const field of ["wt_status_url", "wt_pair_usage_url"]) {
    if (!/^https:\/\/[^\s]+$/.test(inventory[field] ?? "")) throw new Error(`inventory: ${field} is an https URL`);
  }
  for (const s of inventory.servers) {
    if (typeof s.webtransport !== "boolean") throw new Error(`inventory: ${s.id}: webtransport is true or false`);
  }
  return inventory;
}

/** /etc/wt-edge/edge.env: every setting the edge requires (deploy/wt-edge/src/settings.rs). */
export const edgeEnv = (server, inventory) => `# Rendered by deploy/turn/render.mjs for ${server.id}. Do not edit: the next setup replaces it.
EDGE_ID=${server.id}
EDGE_HOST=${wtHost(inventory, server.id)}
EDGE_LISTEN=[::]:${WT.port}
EDGE_STATUS_LISTEN=127.0.0.1:${WT.statusPort}
EDGE_UPSTREAM_TEMPLATE=${inventory.wt_upstream}
EDGE_TLS_CERT_FILE=${WT_PATHS.tls}/fullchain.pem
EDGE_TLS_KEY_FILE=${WT_PATHS.tls}/privkey.pem
EDGE_MAX_SESSIONS=${WT.maxSessions}
EDGE_MAX_SESSIONS_PER_IP=${WT.maxSessionsPerIp}
EDGE_BYTES_PER_SECOND=${WT.bytesPerSecond}
EDGE_BURST_BYTES=${WT.burstBytes}
EDGE_IDLE_TIMEOUT_SECS=${WT.idleSeconds}
EDGE_UPSTREAM_CONNECT_TIMEOUT_SECS=${WT.upstreamConnectSeconds}
EDGE_UPSTREAM_PING_SECS=${WT.upstreamPingSeconds}
EDGE_PROBE_MAX_SECS=${WT.probeMaxSeconds}
EDGE_MAX_PAIR_SESSIONS=${WT.maxPairSessions}
EDGE_PAIR_WAIT_SECS=${WT.pairWaitSeconds}
EDGE_PAIR_IDLE_SECS=${WT.pairIdleSeconds}
EDGE_PAIR_MAX_LIFETIME_SECS=${WT.pairMaxLifetimeSeconds}
EDGE_DATAGRAM_SEND_BUFFER_BYTES=${WT.datagramSendBufferBytes}
RUST_LOG=info
`;

/** /etc/wt-edge/ops.env: what wt-edge-ops.py's heartbeat, pair usage report and certificate fetch are told. */
export const opsEnv = (server, inventory) => `# Rendered by deploy/turn/render.mjs for ${server.id}.
WT_SERVER_ID=${server.id}
WT_HOST=${wtHost(inventory, server.id)}
WT_STATUS_URL=${inventory.wt_status_url}
WT_PAIR_USAGE_URL=${inventory.wt_pair_usage_url}
WT_STATUS_LOCAL=http://127.0.0.1:${WT.statusPort}
WT_TLS_DIR=${WT_PATHS.tls}
WT_CERT_URL=https://raw.githubusercontent.com/Avarok-Cybersecurity/citadel-workspace/master/deploy/turn/wt-certs/${server.id}.crt.pem
WT_CA_FILE=/etc/ssl/certs/ca-certificates.crt
`;

/** The edge's unit: its own user, 443 and nothing else, the secret as a credential. */
export const edgeUnit = () => `# Rendered by deploy/turn/render.mjs. The WebTransport edge (deploy/wt-edge) beside the relay.
[Unit]
Description=Citadel WebTransport edge
Wants=network-online.target
After=network-online.target nftables.service
Requires=nftables.service
StartLimitIntervalSec=0

[Service]
User=wt-edge
Group=wt-edge
EnvironmentFile=/etc/wt-edge/edge.env
LoadCredential=edge-secret:${WT_PATHS.secret}
Environment=EDGE_SECRET_FILE=%d/edge-secret
ExecStart=${WT_PATHS.binary}
# A renewed certificate is read again without dropping a session (wt-edge-ops.py cert).
ExecReload=/bin/kill -HUP $MAINPID
Restart=always
RestartSec=1
LimitNOFILE=65536
MemoryMax=40%

AmbientCapabilities=CAP_NET_BIND_SERVICE
CapabilityBoundingSet=CAP_NET_BIND_SERVICE
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
PrivateDevices=yes
ProtectClock=yes
ProtectControlGroups=yes
ProtectHostname=yes
ProtectKernelLogs=yes
ProtectKernelModules=yes
ProtectKernelTunables=yes
ProtectProc=invisible
ProcSubset=pid
RemoveIPC=yes
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX AF_NETLINK
RestrictNamespaces=yes
RestrictRealtime=yes
RestrictSUIDSGID=yes
LockPersonality=yes
MemoryDenyWriteExecute=yes
SystemCallArchitectures=native
SystemCallFilter=@system-service
SystemCallFilter=~@privileged

[Install]
WantedBy=multi-user.target
`;

/**
 * The unit's drop-in during a rotation: the previous secret as a second credential, so pairing
 * tokens the Worker minted under it stay good until they expire (deploy/wt-edge settings.rs).
 */
export const previousSecretDropIn = () => `# Rendered by deploy/turn/render.mjs. Installed only while ${WT_PATHS.previousSecret} exists.
[Service]
LoadCredential=edge-secret-previous:${WT_PATHS.previousSecret}
Environment=EDGE_PREVIOUS_SECRET_FILE=%d/edge-secret-previous
`;

/** The files a WebTransport relay adds, by the name render.mjs writes them under. */
export const wtFiles = (server, inventory) => ({
  "wt-edge.env": edgeEnv(server, inventory),
  "wt-ops.env": opsEnv(server, inventory),
  "wt-edge.service": edgeUnit(),
  "wt-edge-previous-secret.conf": previousSecretDropIn(),
});
