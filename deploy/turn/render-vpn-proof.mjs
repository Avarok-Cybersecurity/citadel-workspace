#!/usr/bin/env node
/**
 * The VPN proof's files for one relay (docs/plans/vpn/14 §14.3; README.md "VPN proof"), from
 * inventory.json and limits.mjs. Pure; nothing here is secret (the account's password is sent by
 * setup.sh from the operator's environment and never rendered).
 *
 *   node render-vpn-proof.mjs <server-id> <empty-directory> (--workspace-server <host:port> | --removal) [--inventory <path>]
 *
 * --workspace-server is the staging workspace the proof signs in to: the operator's, never committed.
 * --removal renders only what removing the proof reads, so taking it out never waits on that value.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { VPN_PROOF } from "./limits.mjs";
import { readInventory } from "./render.mjs";
import { proofServers, readVpnProof, readWorkspaceServer } from "./vpn-proof-inventory.mjs";
import { AGENT_TABLE, proofTable, turnRules, V6_GUARD_TABLE, v6ForwardOnlyTunnel } from "./vpn-proof-nft.mjs";

const ETC = "/etc/citadel-vpn-proof";
const NFT = "/usr/sbin/nft";
export const PASSWORD_CREDENTIAL = `/run/credentials/${VPN_PROOF.unit}.service/password`;

const stagingProfile = () => readFileSync(new URL("../profiles/staging.toml", import.meta.url), "utf8");

/** Staging's apex as the agent's tenant host suffix (".<apex>"), from deploy/profiles/staging.toml. */
export function stagingTenantSuffix() {
  const apex = stagingProfile().match(/^apex = "([a-z0-9.-]+)"$/m)?.[1];
  if (!apex) throw new Error("deploy/profiles/staging.toml names no apex");
  return `.${apex}`;
}

/** Staging's three STUN servers, from deploy/profiles/staging.toml. */
export function stagingStun() {
  const profile = stagingProfile();
  const block = profile.slice(profile.indexOf("[ports.stun]"));
  const servers = block.match(/params = \{ servers = \[([^\]]*)\] \}/)?.[1].match(/"([^"]+)"/g)?.map((s) => s.slice(1, -1));
  if (servers?.length !== 3) throw new Error("deploy/profiles/staging.toml names no three STUN servers");
  return servers;
}

const list = (items) => `[${items.map((i) => JSON.stringify(i)).join(", ")}]`;

/**
 * The agent's unattended start-up file (`--vpn-startup`): the format lane vpn-sdk implements, TOML,
 * every field required, unknown keys refused. The one function that knows its field names.
 */
export function startupToml(entry, workspaceServer) {
  const head = `# Rendered by deploy/turn/render-vpn-proof.mjs for ${entry.id}. Do not edit: the next setup replaces it.
version = 1

[account]
server = ${JSON.stringify(workspaceServer)}
username = ${JSON.stringify(entry.username)}
password_file = ${JSON.stringify(PASSWORD_CREDENTIAL)}
udp_port = ${entry.port}

[peers]
accept = ${list(entry.peers)}
`;
  if (entry.role === "relay") return `${head}\n[relay]\nvpn_relay = true\n`;
  return `${head}
[exit]
label = ${JSON.stringify(`VPN proof exit (${entry.id})`)}
device = ${JSON.stringify(VPN_PROOF.device)}
uplink = ${JSON.stringify(entry.uplink)}
v4_pool = ${JSON.stringify(VPN_PROOF.v4Pool)}
v6_prefix = ${JSON.stringify(VPN_PROOF.v6Prefix)}
resolvers = ${list(VPN_PROOF.resolvers)}
block_private_destinations = true
bandwidth_kbps_total = ${VPN_PROOF.exitKbps}
bandwidth_kbps_per_peer = "unlimited"
nft = ${JSON.stringify(NFT)}
`;
}

/**
 * Its unit: its own user, CPU, memory and task ceilings, its own state directory. The exit alone
 * may administer the network (its device, its table, its per-device forwarding switches).
 */
export function unit(entry) {
  const a = VPN_PROOF.agent;
  const exit = entry.role === "exit";
  const args = [
    "--bind", a.bind, "--no-tls", "--backend", "filesystem", "--data-dir", a.stateDir,
    "--allowed-origins", a.allowedOrigins, "--stun-servers", stagingStun().join(","), "--direct-path", a.directPath,
    "--tenant-host-suffix", stagingTenantSuffix(), "--identity-unlock-idle-secs", String(a.identityUnlockIdleSecs),
    "--webtransport", a.webtransport, "--vpn-startup", `${ETC}/vpn-proof.toml`,
  ];
  return `# Rendered by deploy/turn/render-vpn-proof.mjs for ${entry.id}: the VPN proof's ${entry.role}, a guest beside the relay.
[Unit]
Description=Citadel VPN proof (${entry.role})
Wants=network-online.target
After=network-online.target nftables.service

[Service]
User=${VPN_PROOF.user}
Group=${VPN_PROOF.user}
ExecStart=${VPN_PROOF.binary} ${args.join(" ")}
LoadCredential=password:${ETC}/password
StateDirectory=${a.stateDir.replace("/var/lib/", "")}
StateDirectoryMode=0700
Environment=HOME=${a.stateDir}
Restart=on-failure
RestartSec=2
CPUQuota=${VPN_PROOF.cpuQuota}
MemoryMax=${VPN_PROOF.memoryMax}
MemorySwapMax=0
TasksMax=${VPN_PROOF.tasksMax}
LimitNOFILE=65536

AmbientCapabilities=${exit ? "CAP_NET_ADMIN" : ""}
CapabilityBoundingSet=${exit ? "CAP_NET_ADMIN" : ""}
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
${exit ? "DeviceAllow=/dev/net/tun rw\nProtectKernelTunables=no" : "PrivateDevices=yes\nProtectKernelTunables=yes"}
ProtectClock=yes
ProtectControlGroups=yes
ProtectHostname=yes
ProtectKernelLogs=yes
ProtectKernelModules=yes
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX AF_NETLINK
RestrictNamespaces=yes
RestrictRealtime=yes
RestrictSUIDSGID=yes
LockPersonality=yes
SystemCallArchitectures=native
`;
}

/** What install-vpn-proof.sh is told: every name it uses, decided here. */
export const installEnv = (entry) => `# Rendered by deploy/turn/render-vpn-proof.mjs for ${entry.id}.
ROLE=${entry.role}
PORT=${entry.port}
DEVICE=${VPN_PROOF.device}
UPLINK=${entry.role === "exit" ? entry.uplink : ""}
UNIT=${VPN_PROOF.unit}
USER_NAME=${VPN_PROOF.user}
BINARY=${VPN_PROOF.binary}
ETC=${ETC}
STATE=${VPN_PROOF.agent.stateDir}
TABLE=${VPN_PROOF.table}
AGENT_TABLE=${AGENT_TABLE}
V6_GUARD_TABLE=${V6_GUARD_TABLE}
COMMENT=${VPN_PROOF.comment}
DROP_MINUTES=${VPN_PROOF.dropMinutes}
PROC_SYS=/proc/sys
LIB=${VPN_PROOF.lib}
RECORD_DIR=${VPN_PROOF.recordDir}
BENCH_DEVICE=${VPN_PROOF.bench.device}
`;

/** Every file the proof gives `id`, by the name setup.sh stages it under. */
export function renderVpnProof(inventory, id, workspaceServer) {
  readWorkspaceServer(workspaceServer);
  const valid = readVpnProof(readInventory(inventory));
  const { exit, relay } = proofServers(valid);
  const entry = [exit, relay].find((e) => e.id === id);
  if (!entry) throw new Error(`${id} has no vpn_proof role in inventory.json`);
  return {
    "vpn-proof.toml": startupToml(entry, workspaceServer),
    [`${VPN_PROOF.unit}.service`]: unit(entry),
    "vpn-proof.env": installEnv(entry),
    "vpn-proof.nft": proofTable(entry, valid.servers),
    "vpn-proof-turn.nft": turnRules(entry),
    ...(entry.role === "exit" ? { "vpn-proof-v6-guard.nft": `table inet ${V6_GUARD_TABLE}\ndelete table inet ${V6_GUARD_TABLE}\n${v6ForwardOnlyTunnel(VPN_PROOF.device)}` } : {}),
  };
}

/** What removing the proof from `id` reads: its env, nothing that names the workspace. */
export function removalFiles(inventory, id) {
  const { exit, relay } = proofServers(readVpnProof(readInventory(inventory)));
  const entry = [exit, relay].find((e) => e.id === id);
  if (!entry) throw new Error(`${id} has no vpn_proof role in inventory.json`);
  return { "vpn-proof.env": installEnv(entry) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const options = { "workspace-server": { type: "string" }, removal: { type: "boolean" }, inventory: { type: "string" } };
  const { values, positionals } = parseArgs({ options, allowPositionals: true });
  const [id, out] = positionals;
  if (!id || !out || positionals.length !== 2 || (values.removal && values["workspace-server"] !== undefined)) {
    throw new Error("usage: node render-vpn-proof.mjs <server-id> <empty-directory> (--workspace-server <host:port> | --removal) [--inventory <path>]");
  }
  const inventory = JSON.parse(readFileSync(values.inventory ?? fileURLToPath(new URL("./inventory.json", import.meta.url)), "utf8"));
  const files = values.removal ? removalFiles(inventory, id) : renderVpnProof(inventory, id, values["workspace-server"]);
  mkdirSync(out, { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(join(out, name), text, { flag: "wx" });
}
