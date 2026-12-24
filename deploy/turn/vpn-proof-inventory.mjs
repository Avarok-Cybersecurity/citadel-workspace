/**
 * The VPN proof's fields of inventory.json (docs/plans/vpn/14 §14.3; README.md "VPN proof"):
 *
 *   "vpn_proof_window": { "from": "HH:MM", "to": "HH:MM" }   UTC; the only hours the run may start
 *   servers[].vpn_proof: false | { "role": "exit", "port": <udp>, "uplink": "<device>" }
 *                              | { "role": "relay", "port": <udp> }
 *
 * A proof has exactly one exit and one relay. Its port is refused anywhere the live relay listens,
 * relays, translates or picks its own ephemeral ports (server/sysctl.conf), so a guest can never
 * take a port from coturn or the WebTransport edge.
 *
 * The staging workspace the proof signs in to is not here (this repository is public): the
 * operator gives it at run time, as VPN_PROOF_SERVER (readWorkspaceServer).
 */
import { readFileSync } from "node:fs";
import { PORTS, VPN_PROOF, WT } from "./limits.mjs";

const DEVICE = /^[a-z0-9]{1,15}$/;
const SERVER = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+:\d{1,5}$/;
const FIELDS = { exit: ["role", "port", "uplink"], relay: ["role", "port"] };

/** `[low, high]` of net.ipv4.ip_local_port_range as the relays are given it. */
export function ephemeralRange() {
  const conf = readFileSync(new URL("./server/sysctl.conf", import.meta.url), "utf8");
  const m = conf.match(/^net\.ipv4\.ip_local_port_range = (\d+) (\d+)$/m);
  if (!m) throw new Error("server/sysctl.conf sets no net.ipv4.ip_local_port_range");
  return [Number(m[1]), Number(m[2])];
}

/** Every `[low, high]` the proof's port may not fall in, each named. */
export function refusedPorts() {
  const one = (p) => [p, p];
  return [
    [0, 1023],
    one(PORTS.turn), one(PORTS.turn + 1), one(PORTS.tls), one(PORTS.tls + 1), [5349, 5350],
    [PORTS.relayMin, PORTS.relayMax],
    one(WT.port), one(WT.statusPort), one(PORTS.ssh), one(PORTS.acme),
    ephemeralRange(),
    [VPN_PROOF.natMin, VPN_PROOF.natMax],
  ];
}

function checkEntry(s) {
  const p = s.vpn_proof;
  if (p === false) return;
  if (p === null || typeof p !== "object") throw new Error(`inventory: ${s.id}: vpn_proof is false or { role, port[, uplink] }`);
  if (!(p.role in FIELDS)) throw new Error(`inventory: ${s.id}: vpn_proof.role is exit or relay`);
  for (const key of Object.keys(p)) if (!FIELDS[p.role].includes(key)) throw new Error(`inventory: ${s.id}: vpn_proof: unknown field ${key}`);
  const port = p.port;
  const clear = Number.isInteger(port) && port <= 65535 && !refusedPorts().some(([lo, hi]) => lo <= port && port <= hi);
  if (!clear) throw new Error(`inventory: ${s.id}: vpn_proof.port ${port} is not a free UDP port outside the relay's (vpn-proof-inventory.mjs)`);
  if (p.role === "exit" && !DEVICE.test(p.uplink ?? "")) throw new Error(`inventory: ${s.id}: vpn_proof.uplink is a device name`);
}

/** `inventory`, or an error naming the first proof field that is wrong. */
export function readVpnProof(inventory) {
  if ("vpn_proof_server" in inventory) throw new Error("inventory: vpn_proof_server is never committed: the operator sets VPN_PROOF_SERVER");
  for (const s of inventory.servers) {
    if (!("vpn_proof" in s)) throw new Error(`inventory: ${s.id}: vpn_proof is false or { role, port[, uplink] }`);
    checkEntry(s);
  }
  const roles = inventory.servers.filter((s) => s.vpn_proof).map((s) => s.vpn_proof.role).sort();
  if (roles.length > 0 && roles.join() !== "exit,relay") throw new Error("inventory: a VPN proof has one exit and one relay");
  readWindow(inventory);
  return inventory;
}

/** The operator's `<host>:<port>` of the staging workspace, or an error saying it is missing. */
export function readWorkspaceServer(server) {
  if (!(SERVER.test(server ?? "") && Number(server.split(":").pop()) <= 65535)) {
    throw new Error("VPN_PROOF_SERVER is not set to the staging workspace's <host>:<port> (README.md \"VPN proof\")");
  }
  return server;
}

export const proofUsername = (id) => `vpnproof-${id}`;

/** The two proof servers with their accounts and the accounts each accepts as peers. */
export function proofServers(inventory) {
  const chosen = inventory.servers.filter((s) => s.vpn_proof);
  if (chosen.length === 0) throw new Error("inventory: no server has a vpn_proof role");
  const all = chosen.map((s) => proofUsername(s.id));
  const of = (role) => {
    const s = chosen.find((c) => c.vpn_proof.role === role);
    const username = proofUsername(s.id);
    return { ...s, ...s.vpn_proof, username, peers: [...all.filter((u) => u !== username), VPN_PROOF.macAccount] };
  };
  return { exit: of("exit"), relay: of("relay") };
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
 * VPN_PROOF.minWindowMinutes, crosses midnight, or comes within VPN_PROOF.clearMinutes of a proof
 * server's upgrade or reboot hour: those restart or reboot what the proof is a guest beside.
 */
export function readWindow(inventory) {
  const w = inventory.vpn_proof_window;
  if (w === null || typeof w !== "object" || Object.keys(w).sort().join() !== "from,to") {
    throw new Error('inventory: vpn_proof_window is { "from": "HH:MM", "to": "HH:MM" } (UTC)');
  }
  const [from, to] = [minutes(w.from), minutes(w.to)];
  if (to - from < VPN_PROOF.minWindowMinutes) throw new Error(`inventory: vpn_proof_window is at least ${VPN_PROOF.minWindowMinutes} minutes, within one UTC day`);
  for (const s of inventory.servers.filter((x) => x.vpn_proof)) {
    for (const field of ["upgrade_at", "reboot_at"]) {
      const at = minutes(s[field]);
      const gap = Math.min(...[from, to].map((edge) => Math.min(Math.abs(at - edge), DAY - Math.abs(at - edge))));
      if ((at >= from && at <= to) || gap < VPN_PROOF.clearMinutes) {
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
  return at >= from && at < to;
}
