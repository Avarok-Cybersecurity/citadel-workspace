/**
 * The VPN proof's fields of inventory.json (docs/plans/vpn/14 §14.3; README.md "VPN proof"):
 *
 *   "vpn_proof_window": { "from": "HH:MM", "to": "HH:MM" }   UTC; the only hours the run may start
 *   servers[].vpn_proof: false | { "role": "exit", "uplink": "<device>" }
 *                              | { "role": "client", "uplink": "<device>" }
 *
 * A proof has exactly one exit and one client. It has no port of its own: the agent's P2P UDP is on
 * one the system chooses from the ephemeral range (server/sysctl.conf), which coturn's
 * established/related accept answers.
 *
 * The staging workspace the proof signs in to is not here (this repository is public): the
 * operator gives it at run time, as VPN_PROOF_SERVER (readWorkspaceServer): a workspace of the
 * temporary proof environment (deploy/vpn-proof-env), wss://vpnproof-<12 hex><suffix>/<org>, which
 * the agent dials as given, or a self-hosted server's <host>:<port>. Staging's own workspaces are
 * refused: the proof's accounts live on its own environment only.
 */
import { VPN_PROOF } from "./limits.mjs";
import { stagingTenantSuffix } from "./render-vpn-proof-units.mjs";

const DEVICE = /^[a-z0-9]{1,15}$/;
const LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const SERVER = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+:\d{1,5}$/;
const FIELDS = { exit: ["role", "uplink"], client: ["role", "uplink"] };

function checkEntry(s) {
  const p = s.vpn_proof;
  if (p === false) return;
  if (p === null || typeof p !== "object") throw new Error(`inventory: ${s.id}: vpn_proof is false or { role, uplink }`);
  if (!(p.role in FIELDS)) throw new Error(`inventory: ${s.id}: vpn_proof.role is exit or client`);
  if ("port" in p) throw new Error(`inventory: ${s.id}: vpn_proof.port is gone: the agent's P2P UDP port is chosen by the system`);
  for (const key of Object.keys(p)) if (!FIELDS[p.role].includes(key)) throw new Error(`inventory: ${s.id}: vpn_proof: unknown field ${key}`);
  if (!DEVICE.test(p.uplink ?? "")) throw new Error(`inventory: ${s.id}: vpn_proof.uplink is a device name`);
}

/** `inventory`, or an error naming the first proof field that is wrong. */
export function readVpnProof(inventory) {
  if ("vpn_proof_server" in inventory) throw new Error("inventory: vpn_proof_server is never committed: the operator sets VPN_PROOF_SERVER");
  for (const s of inventory.servers) {
    if (!("vpn_proof" in s)) throw new Error(`inventory: ${s.id}: vpn_proof is false or { role, uplink }`);
    checkEntry(s);
  }
  const roles = inventory.servers.filter((s) => s.vpn_proof).map((s) => s.vpn_proof.role).sort();
  if (roles.length > 0 && roles.join() !== "client,exit") throw new Error("inventory: a VPN proof has one exit and one client");
  readWindow(inventory);
  return inventory;
}

/** The operator's address of the proof's workspace, or an error saying it is missing. */
export function readWorkspaceServer(server) {
  const value = server ?? "";
  const hostPort = SERVER.test(value) && Number(value.split(":").pop()) <= 65535;
  const suffix = stagingTenantSuffix();
  const [, host, org] = /^wss:\/\/([^/]+)\/([^/]+)$/.exec(value) ?? [];
  const hosted = org !== undefined && host.endsWith(suffix) && /^vpnproof-[0-9a-f]{12}$/.test(host.slice(0, -suffix.length)) && LABEL.test(org);
  if (!(hostPort || hosted)) {
    throw new Error(`VPN_PROOF_SERVER is not set to the proof's workspace: wss://vpnproof-<12 hex>${suffix}/<org>, or <host>:<port> (README.md "VPN proof")`);
  }
  return value;
}

export const proofUsername = (id) => `vpnproof-${id}`;

/** The two proof servers with their accounts; each accepts only the other as a peer. */
export function proofServers(inventory) {
  const chosen = inventory.servers.filter((s) => s.vpn_proof);
  if (chosen.length === 0) throw new Error("inventory: no server has a vpn_proof role");
  const all = chosen.map((s) => proofUsername(s.id));
  const of = (role) => {
    const s = chosen.find((c) => c.vpn_proof.role === role);
    const username = proofUsername(s.id);
    return { ...s, ...s.vpn_proof, username, peers: all.filter((u) => u !== username) };
  };
  return { exit: of("exit"), client: of("client") };
}

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;
const minutes = (t) => {
  const m = TIME.exec(t ?? "");
  if (!m) throw new Error(`inventory: ${JSON.stringify(t)} is not HH:MM`);
  return Number(m[1]) * 60 + Number(m[2]);
};
const DAY = 24 * 60;

/**
 * The quiet window (UTC) as `{from, to}` in minutes of the day, refused when it is shorter than
 * VPN_PROOF.minWindowMinutes, or comes within VPN_PROOF.clearMinutes of a proof
 * server's upgrade or reboot hour: those restart or reboot what the proof is a guest beside. One
 * that crosses midnight ends the next day, and its `to` is then past DAY.
 */
export function readWindow(inventory) {
  const w = inventory.vpn_proof_window;
  if (w === null || typeof w !== "object" || Object.keys(w).sort().join() !== "from,to") {
    throw new Error('inventory: vpn_proof_window is { "from": "HH:MM", "to": "HH:MM" } (UTC)');
  }
  const [from, clock] = [minutes(w.from), minutes(w.to)];
  const to = clock < from ? clock + DAY : clock;
  if (to - from < VPN_PROOF.minWindowMinutes) throw new Error(`inventory: vpn_proof_window is at least ${VPN_PROOF.minWindowMinutes} minutes`);
  for (const s of inventory.servers.filter((x) => x.vpn_proof)) {
    for (const field of ["upgrade_at", "reboot_at"]) {
      const at = minutes(s[field]);
      // The same hour on the day before, the day itself and the day after.
      if ([at - DAY, at, at + DAY].some((t) => t > from - VPN_PROOF.clearMinutes && t < to + VPN_PROOF.clearMinutes)) {
        throw new Error(`inventory: vpn_proof_window comes within ${VPN_PROOF.clearMinutes} minutes of ${s.id}'s ${field} (${s[field]})`);
      }
    }
  }
  return { from, to };
}

/** Whether `now` (a Date) falls inside the window, by UTC clock. */
export function insideWindow(inventory, now) {
  const { from, to } = readWindow(inventory);
  const at = now.getUTCHours() * 60 + now.getUTCMinutes();
  return (at >= from && at < to) || at + DAY < to;
}
