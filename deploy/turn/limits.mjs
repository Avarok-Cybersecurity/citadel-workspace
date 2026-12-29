/** The numbers a relay server runs with, each written once (README.md gives the reasoning). */
export const PORTS = { turn: 3478, tls: 443, ssh: 22, acme: 80, relayMin: 49152, relayMax: 65535 };

/** Allocations one member may hold on one server: a relayed peer takes one, a browser up to four. */
export const USER_QUOTA = 256;
/** Allocations one server holds: half its relay ports, so a port search stays short. */
export const TOTAL_QUOTA = 8192;
/** Bytes per second one allocation may carry each way: 50 Mbit/s, above tiers.json's hourly cap. */
export const MAX_BPS = 6_250_000;
/** 401 answers per second to one address over UDP: room for an office behind one address. */
export const UNAUTHORIZED_PER_SECOND = 50;

/**
 * Where nothing may be relayed to: every special-purpose block of the IANA registries. IPv6 is
 * stated the other way round -- only 2000::/3 is public -- with the blocks inside it that are not
 * or that carry an IPv4 address (Teredo, 6to4), which could name a private one.
 */
export const DENIED_PEERS = [
  "0.0.0.0/8", "10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8", "169.254.0.0/16", "172.16.0.0/12", "192.0.0.0/24",
  "192.0.2.0/24", "192.88.99.0/24", "192.168.0.0/16", "198.18.0.0/15", "198.51.100.0/24", "203.0.113.0/24", "224.0.0.0/3",
  "::/3", "4000::/2", "8000::/1", "2001::/23", "2001:db8::/32", "2002::/16", "3fff::/20",
];

/**
 * The WebTransport edge on a relay (deploy/wt-edge; README.md "WebTransport edge"). Sessions and
 * their rate are what #389 measured one small VPS to carry with room left for the TURN relay
 * beside it; the idle cap outlasts the 15-minute Citadel keep-alive.
 */
export const WT = {
  port: 443,
  statusPort: 9443,
  maxSessions: 1000,
  maxSessionsPerIp: 50,
  bytesPerSecond: 2_000_000,
  burstBytes: 1_048_576,
  idleSeconds: 1200,
  upstreamConnectSeconds: 10,
  upstreamPingSeconds: 30,
  probeMaxSeconds: 30,
  // Datagram pair sides (/p/): their own pool, below maxSessions so a pair never takes the last
  // workspace session; 400 sides are 200 pairs. A side waits 30 s alone, closes after 120 s with no
  // datagram (the peers keep alive well inside that), and lasts an hour at most: the Worker's
  // grant, renewed in place with a fresh token, as TURN credentials are.
  maxPairSessions: 400,
  pairWaitSeconds: 30,
  pairIdleSeconds: 120,
  pairMaxLifetimeSeconds: 3600,
  // What the tenant Worker writes into a pairing token. A token only admits the CONNECT (the hour
  // above is the session's cap), so it lasts ten minutes: a leaked or a removed member's token is
  // good for no longer. Members ask again from `renewBy` before it, a fifth of the life left. The
  // rate is per side and direction, ample for a 720p call (about 190,000); the edge enforces the
  // lower of it and EDGE_BYTES_PER_SECOND.
  pairTokenSeconds: 600,
  pairRenewBeforeSeconds: 120,
  pairBytesPerSecond: 1_000_000,
  // Datagrams a session may hold unsent before the oldest are dropped: one video keyframe's
  // fragments (about 30 of 1200 bytes) and no more, instead of QUIC's 1 MiB, which toward a slow
  // partner is seconds of stale media.
  datagramSendBufferBytes: 65_536,
};

/**
 * The pre-deploy VPN proof (docs/plans/vpn/14; README.md "VPN proof"), a guest on two relays for an
 * hour: an exit on one, a client on the other. Its UDP port is per server in inventory.json; vpn-proof-inventory.mjs keeps it clear of
 * everything above. `nat` is where the exit translates its clients' ports: clear of coturn's
 * listening ports and of its relay range, whose `notrack` rule would otherwise catch the replies.
 */
export const VPN_PROOF = {
  user: "citadel-vpn-proof",
  unit: "citadel-vpn-proof",
  // Teardown's one run of the agent that deregisters its staging account, and how long it may take.
  deregisterUnit: "citadel-vpn-proof-deregister",
  deregisterSeconds: 120,
  binary: "/usr/local/bin/citadel-vpn-proof-agent",
  lib: "/usr/local/lib/citadel-vpn-proof",
  recordDir: "/var/lib/citadel-vpn-proof-setup",
  device: "cvpnproof0",
  table: "citadel_vpn_proof",
  comment: "citadel-vpn-proof",
  natMin: 10000,
  natMax: 48999,
  // An exit serving its whole workspace (`--audience workspace`): it names its peers to the
  // workspace server again every 5 minutes; a verdict stays good for two of them (07 §7.10).
  workspaceAudience: { restateEverySecs: 300 },
  v4Pool: "10.77.0.0/24",
  v6Prefix: "fd43:7661:7072::/64",
  resolvers: ["9.9.9.9", "2620:fe::fe"],
  exitKbps: 300_000,
  // The exit's egress rules (citadel_vpn ExitRules), each written to the start-up file: the agent
  // reads no default. Its NAT ports are natMin-natMax.
  exitRules: { blockOutgoingMail: true, blockedPorts: [], newConnectionsPerSecond: 50, newConnectionsPerSecondTotal: 500, trackedConnections: 2000, trackedConnectionsTotal: 8000 },
  // Both roles' device profile (citadel_tun Performance), and the client's path: direct when it
  // forms, else a relay (the run records which).
  profile: "balanced",
  clientPath: "automatic",
  // The exit's device offload (citadel_tun Offload). Off: what offload gains is one of phase 0's
  // measurements, taken against this baseline.
  exitOffload: "off",
  cpuQuota: "150%",
  memoryMax: "512M",
  tasksMax: 512,
  // Each host takes the proof's network off by itself this long after it last heard from the run:
  // from the install on, the watch renews it every round. Longer than gapSeconds and two rounds.
  dropMinutes: 10,
  // The client's public test endpoints (VPN_PROOF_TARGETS, vpn-proof-targets.mjs), at most this many.
  maxTargets: 8,
  // The client's privileged helper (citadel-vpn-helper, packaging/linux), the proof's own copy: its
  // own unit, socket, journal and callers file. It applies the client's plan; the exit applies its
  // own in-process and has none. `table` is the helper's (core/nft.rs CLIENT_TABLE), removed if left.
  helper: {
    unit: "citadel-vpn-proof-helper",
    binary: "/usr/local/bin/citadel-vpn-proof-helper",
    socket: "/run/citadel-vpn-proof-helper/helper.sock",
    journalDir: "/var/lib/citadel-vpn-proof-helper",
    callers: "/etc/citadel-vpn-proof/helper-callers",
    table: "citadel_vpn_client",
    recoveryRetrySeconds: 30,
  },
  // The run's clearance from each proof server's upgrade and reboot hours (inventory.json), the
  // shortest window it may be given, and how often the run probes the relays while it lasts.
  clearMinutes: 60,
  minWindowMinutes: 60,
  watchSeconds: 30,
  // `begin` needs this much of the window left; the watch ends the run and removes the proof when
  // only teardownMinutes are, so the hosts are as they were when the window closes.
  leftMinutes: 100,
  teardownMinutes: 15,
  // After the install, how long the run waits for the client's tunnel (both agents register, sign
  // in and connect first), and how often it looks.
  tunnelWaitSeconds: 300,
  tunnelPollSeconds: 15,
  // How long the client's tunnel may be away after a command of the run that stops or restarts an
  // agent. Nothing else opens this gap; past it, or without it, a missing route stops the run.
  gapSeconds: 240,
  // How long the drill leaves the hosts to take the proof off by themselves (vpn-proof-drill.sh):
  // systemd starts a timer up to a minute late, and kills a unit that will not stop after 90 s.
  drillSeconds: 180,
  // The drill's lease, instead of dropMinutes, once the watch has been silenced.
  drillLeaseSeconds: 30,
  // How long the exit's install waits for its device, which its agent opens once signed in: the
  // client's agent ends when the exit has no account yet, so the exit's is made first.
  exitUpSeconds: 90,
  // An ended agent is started again this much later, for as long as it is installed. Long enough
  // that a refused password asks the workspace four times a minute, no more.
  restartSeconds: 15,
  cpuStopPercent: 70,
  // The relays carry people's calls (vpn-proof-load.mjs). The baseline taken before anything is
  // installed is this long and this many probes; a later probe whose middle time is over the worst
  // of the baseline, AND over timesMedian its median, AND over its median plus plusMs, stops the
  // run. sampleSeconds apart, a relay port open at both readings is a call. The steps through the
  // tunnel go up in this order; rate "0" is uncapped, and is skipped while a call is on.
  load: {
    minSeconds: 600, minRounds: 10, timesMedian: 1.5, plusMs: 10, sampleSeconds: 10, stepSeconds: 30,
    steps: [
      { name: "10M", rate: "10M", streams: 1 },
      { name: "50M", rate: "50M", streams: 1 },
      { name: "100M", rate: "100M", streams: 1 },
      { name: "uncapped", rate: "0", streams: 1 },
      { name: "uncapped-8-streams", rate: "0", streams: 8 },
      { name: "uncapped-download", rate: "0", streams: 1, reverse: true },
    ],
  },
  // citadel_tun's tun_profile_bench (docs/plans/vpn/14 §14.5): its own device and subnet, and a
  // run of at most a minute.
  bench: { device: "citunb0", subnet: "10.97.0", maxSeconds: 60 },
  // The agent's required launch settings (citadel-workspace-internal-service --help), headless:
  // its control socket on loopback, plain ws, never offered to a browser. STUN and the tenant
  // host suffix are staging's (deploy/profiles/staging.toml), read by render-vpn-proof.mjs.
  agent: {
    bind: "127.0.0.1:9360",
    stateDir: "/var/lib/citadel-vpn-proof",
    allowedOrigins: "http://127.0.0.1:9360",
    directPath: "probe_interval_ms=2000,probe_timeout_ms=10000,ack_timeout_ms=10000",
    identityUnlockIdleSecs: 900,
    webtransport: "off",
  },
};
