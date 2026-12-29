#!/usr/bin/env node
/**
 * The VPN proof's files for one relay, its exit or its client (docs/plans/vpn/14 §14.3; README.md "VPN proof"), from
 * inventory.json and limits.mjs. Pure; nothing here is secret (the account's password is sent by
 * setup.sh from the operator's environment and never rendered).
 *
 *   node render-vpn-proof.mjs <server-id> <empty-directory> (--workspace-server <host:port> [--targets <a,b>] [--audience workspace] | --removal) [--inventory <path>]
 *
 * --workspace-server is the staging workspace the proof signs in to: the operator's, never committed.
 * --targets, the client's only, are the public test endpoints its tunnel carries (vpn-proof-targets.mjs).
 * --audience workspace, the exit's only, has it serve every member the workspace server says holds
 * Use VPN, instead of the inventory's named peers.
 * --removal renders only what removing the proof reads, so taking it out never waits on that value.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { VPN_PROOF } from "./limits.mjs";
import { readInventory } from "./render.mjs";
import { deregisterUnit, ETC, helperUnit, PASSWORD_CREDENTIAL, unit } from "./render-vpn-proof-units.mjs";
import { proofServers, readVpnProof, readWorkspaceServer } from "./vpn-proof-inventory.mjs";
import { sendThrough } from "./vpn-proof-targets.mjs";
import { AGENT_TABLE, proofTable, turnRules, V6_GUARD_TABLE, v6ForwardOnlyTunnel } from "./vpn-proof-nft.mjs";

const NFT = "/usr/sbin/nft";
export { PASSWORD_CREDENTIAL, stagingStun, stagingTenantSuffix } from "./render-vpn-proof-units.mjs";

const lines = (items) => `${items.join("\n")}\n`;
const list = (items) => `[${items.map((i) => JSON.stringify(i)).join(", ")}]`;

/**
 * The agent's unattended start-up file (`--vpn-startup`): the format lane vpn-sdk implements, TOML,
 * every field required, unknown keys refused. The one function that knows its field names.
 */
export function startupToml(entry, workspaceServer, routes, audience) {
  const { restateEverySecs } = VPN_PROOF.workspaceAudience;
  const peers = audience === "workspace"
    ? `[peers.workspace]
restate_every_secs = ${restateEverySecs}`
    : `[peers]
accept = ${list(entry.peers)}`;
  const head = `# Rendered by deploy/turn/render-vpn-proof.mjs for ${entry.id}. Do not edit: the next setup replaces it.
version = 1

[account]
server = ${JSON.stringify(workspaceServer)}
username = ${JSON.stringify(entry.username)}
password_file = ${JSON.stringify(PASSWORD_CREDENTIAL)}

${peers}
`;
  if (entry.role === "client") {
    return `${head}
[client]
exit = ${JSON.stringify(entry.exitUsername)}
send_through = ${list(routes)}
local_network = false
include_citadel = false
on_agent_gone = "hold"
profile = ${JSON.stringify(VPN_PROOF.profile)}
path = ${JSON.stringify(VPN_PROOF.clientPath)}
helper_socket = ${JSON.stringify(VPN_PROOF.helper.socket)}
`;
  }
  return `${head}
[exit]
label = ${JSON.stringify(`VPN proof exit (${entry.id})`)}
device = ${JSON.stringify(VPN_PROOF.device)}
uplink = ${JSON.stringify(entry.uplink)}
v4_pool = ${JSON.stringify(VPN_PROOF.v4Pool)}
v6_prefix = ${JSON.stringify(VPN_PROOF.v6Prefix)}
resolvers = ${list(VPN_PROOF.resolvers)}
block_private_destinations = true
block_outgoing_mail = ${VPN_PROOF.exitRules.blockOutgoingMail}
blocked_ports = [${VPN_PROOF.exitRules.blockedPorts.join(", ")}]
new_connections_per_second = ${VPN_PROOF.exitRules.newConnectionsPerSecond}
new_connections_per_second_total = ${VPN_PROOF.exitRules.newConnectionsPerSecondTotal}
tracked_connections = ${VPN_PROOF.exitRules.trackedConnections}
tracked_connections_total = ${VPN_PROOF.exitRules.trackedConnectionsTotal}
masquerade_ports = "${VPN_PROOF.natMin}-${VPN_PROOF.natMax}"
bandwidth_kbps_total = ${VPN_PROOF.exitKbps}
bandwidth_kbps_per_peer = "unlimited"
records = "counts"
profile = ${JSON.stringify(VPN_PROOF.profile)}
offload = ${JSON.stringify(VPN_PROOF.exitOffload)}
nft = ${JSON.stringify(NFT)}
`;
}

/** What install-vpn-proof.sh is told: every name it uses, decided here. */
export const installEnv = (entry) => `# Rendered by deploy/turn/render-vpn-proof.mjs for ${entry.id}.
ROLE=${entry.role}
DEVICE=${VPN_PROOF.device}
UPLINK=${entry.uplink}
UNIT=${VPN_PROOF.unit}
DEREGISTER_UNIT=${VPN_PROOF.deregisterUnit}
ACCOUNT=${entry.username}
USER_NAME=${VPN_PROOF.user}
BINARY=${VPN_PROOF.binary}
ETC=${ETC}
STATE=${VPN_PROOF.agent.stateDir}
TABLE=${VPN_PROOF.table}
AGENT_TABLE=${AGENT_TABLE}
V6_GUARD_TABLE=${V6_GUARD_TABLE}
COMMENT=${VPN_PROOF.comment}
DROP_MINUTES=${VPN_PROOF.dropMinutes}
EXIT_UP_SECONDS=${VPN_PROOF.exitUpSeconds}
PROC_SYS=/proc/sys
RESOLV_CONF=/etc/resolv.conf
LIB=${VPN_PROOF.lib}
RECORD_DIR=${VPN_PROOF.recordDir}
BENCH_DEVICE=${VPN_PROOF.bench.device}
HELPER_UNIT=${VPN_PROOF.helper.unit}
HELPER_BINARY=${VPN_PROOF.helper.binary}
HELPER_JOURNAL=${VPN_PROOF.helper.journalDir}
HELPER_CALLERS=${VPN_PROOF.helper.callers}
HELPER_TABLE=${VPN_PROOF.helper.table}
`;

function entryOf(inventory, id) {
  const valid = readVpnProof(readInventory(inventory));
  const { exit, client } = proofServers(valid);
  const entry = [exit, { ...client, exitUsername: exit.username }].find((e) => e.id === id);
  if (!entry) throw new Error(`${id} has no vpn_proof role in inventory.json`);
  return { valid, entry };
}

/** Every file the proof gives `id`, by the name setup.sh stages it under. */
export function renderVpnProof(inventory, id, { workspaceServer, targets, audience }) {
  readWorkspaceServer(workspaceServer);
  const { valid, entry } = entryOf(inventory, id);
  const client = entry.role === "client";
  if (!client && targets !== undefined) throw new Error("--targets is the client's: the exit sends nothing through a tunnel");
  if (audience !== undefined && audience !== "workspace") throw new Error(`--audience is "workspace" or absent, not ${JSON.stringify(audience)}`);
  if (client && audience !== undefined) throw new Error("--audience is the exit's: a client serves nobody");
  const routes = client ? sendThrough(targets, valid.servers) : null;
  return {
    "vpn-proof.toml": startupToml(entry, workspaceServer, routes, audience),
    [`${VPN_PROOF.unit}.service`]: unit(entry),
    [`${VPN_PROOF.deregisterUnit}.service`]: deregisterUnit(entry),
    ...(client ? { [`${VPN_PROOF.helper.unit}.service`]: helperUnit(entry), "vpn-proof-targets.txt": lines(routes.map((r) => r.split("/")[0])), "vpn-proof-keep.txt": lines(valid.servers.flatMap((s) => [s.ipv4, s.ipv6])) } : {}),
    "vpn-proof.env": installEnv(entry),
    "vpn-proof.nft": proofTable(entry, valid.servers),
    "vpn-proof-turn.nft": turnRules(entry),
    ...(entry.role === "exit" ? { "vpn-proof-v6-guard.nft": `table inet ${V6_GUARD_TABLE}\ndelete table inet ${V6_GUARD_TABLE}\n${v6ForwardOnlyTunnel(VPN_PROOF.device)}` } : {}),
  };
}

/** What removing the proof from `id` reads: its env, nothing that names the workspace. */
export function removalFiles(inventory, id) {
  return { "vpn-proof.env": installEnv(entryOf(inventory, id).entry) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const options = { "workspace-server": { type: "string" }, targets: { type: "string" }, audience: { type: "string" }, removal: { type: "boolean" }, inventory: { type: "string" } };
  const { values, positionals } = parseArgs({ options, allowPositionals: true });
  const [id, out] = positionals;
  if (!id || !out || positionals.length !== 2 || (values.removal && (values["workspace-server"] ?? values.targets ?? values.audience) !== undefined)) {
    throw new Error("usage: node render-vpn-proof.mjs <server-id> <empty-directory> (--workspace-server <host:port> [--targets <a,b>] [--audience workspace] | --removal) [--inventory <path>]");
  }
  const inventory = JSON.parse(readFileSync(values.inventory ?? fileURLToPath(new URL("./inventory.json", import.meta.url)), "utf8"));
  const files = values.removal ? removalFiles(inventory, id) : renderVpnProof(inventory, id, { workspaceServer: values["workspace-server"], targets: values.targets, audience: values.audience });
  mkdirSync(out, { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(join(out, name), text, { flag: "wx" });
}
