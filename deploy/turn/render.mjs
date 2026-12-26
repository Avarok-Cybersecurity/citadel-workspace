#!/usr/bin/env node
/**
 * A relay server's configuration files, from inventory.json and limits.mjs.
 *
 *   node render.mjs <server-id> <empty-directory>
 *
 * Nothing here is secret: the shared secret is made on the server and added there (server/install.sh).
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { DENIED_PEERS, MAX_BPS, PORTS, TOTAL_QUOTA, UNAUTHORIZED_PER_SECOND, USER_QUOTA } from "./limits.mjs";
import { ipBytes } from "./probe/stun.mjs";
import { readWtInventory, wtFiles } from "./render-wt.mjs";

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const HOST = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;

/** inventory.json, or an error naming what is wrong with it. */
export function readInventory(inventory) {
  if (!HOST.test(inventory.realm ?? "")) throw new Error("inventory: realm is a host name");
  if (!/^https:\/\/[^\s]+$/.test(inventory.usage_url ?? "")) throw new Error("inventory: usage_url is an https URL");
  for (const s of inventory.servers) {
    if (!/^[a-z0-9]+$/.test(s.id ?? "")) throw new Error(`inventory: ${JSON.stringify(s.id)} is not an id`);
    if (!HOST.test(s.host ?? "")) throw new Error(`inventory: ${s.id}: host`);
    if (ipBytes(s.ipv4).length !== 4 || ipBytes(s.ipv6).length !== 16) throw new Error(`inventory: ${s.id}: ipv4 or ipv6`);
    if (ipBytes(s.ipv6_gateway).length !== 16) throw new Error(`inventory: ${s.id}: ipv6_gateway`);
    if (!TIME.test(s.upgrade_at ?? "") || !TIME.test(s.reboot_at ?? "")) throw new Error(`inventory: ${s.id}: upgrade_at and reboot_at are HH:MM`);
  }
  readWtInventory(inventory);
  for (const field of ["id", "host", "ipv4", "ipv6", "upgrade_at", "reboot_at"]) {
    if (new Set(inventory.servers.map((s) => s[field])).size !== inventory.servers.length) throw new Error(`inventory: two servers share ${field}`);
  }
  return inventory;
}

/**
 * `cidr` as coturn's `first-last`. coturn logs and ignores a range it cannot read, so a CIDR left
 * as one would deny nothing. It also reads a range that starts at the unspecified address as having
 * no start, in either family: `::-1fff:...` denies every IPv4 peer there is. Such a range starts one
 * later; coturn never relays to the unspecified address itself.
 */
export function coturnRange(cidr) {
  const [ip, length] = cidr.split("/");
  const first = ipBytes(ip);
  const prefix = Number(length);
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > first.length * 8) throw new Error(`not a CIDR: ${cidr}`);
  const host = (i) => 255 >> Math.min(8, Math.max(0, prefix - 8 * i));
  if (first.some((b, i) => b & host(i))) throw new Error(`${cidr} has bits set past its prefix`);
  const text = (b) => (b.length === 4 ? b.join(".") : Array.from({ length: 8 }, (_, i) => ((b[2 * i] << 8) | b[2 * i + 1]).toString(16)).join(":"));
  const last = first.map((b, i) => b | host(i));
  if (first.every((b) => b === 0)) first[first.length - 1] = 1;
  return `${text(first)}-${text(last)}`;
}

/** Linux's own default hop limit. */
const HOPS = 64;

const isV4 = (cidr) => !cidr.includes(":");

/** /etc/turn/turnserver.conf, without the secret. */
export const coturnConf = (server, realm) => `# Rendered by deploy/turn/render.mjs for ${server.id}. Do not edit: the next setup replaces it.
listening-ip=${server.ipv4}
listening-ip=${server.ipv6}
relay-ip=${server.ipv4}
relay-ip=${server.ipv6}
listening-port=${PORTS.turn}
tls-listening-port=${PORTS.tls}
min-port=${PORTS.relayMin}
max-port=${PORTS.relayMax}
realm=${realm}
cert=/etc/turn/tls/fullchain.pem
pkey=/etc/turn/tls/privkey.pem
use-auth-secret
fingerprint
no-software-attribute
no-tcp-relay
no-multicast-peers
unauthorized-ratelimit
unauthorized-ratelimit-rps=${UNAUTHORIZED_PER_SECOND}
user-quota=${USER_QUOTA}
total-quota=${TOTAL_QUOTA}
max-bps=${MAX_BPS}
log-file=stdout
simple-log
# Session ends and the bytes each carried (server/turn-usage.py); the journal keeps a week.
verbose
log-min-level=info
${DENIED_PEERS.map((cidr) => `denied-peer-ip=${coturnRange(cidr)}`).join("\n")}
`;

/**
 * /etc/nftables.conf. `servers` is the whole pool: no relay may knock on another's services either.
 * `webtransport` opens UDP 443 to this server's WebTransport edge.
 */
export function nftablesConf(servers, { webtransport }) {
  const set = (family, list) => `{ type ${family}; flags interval; auto-merge; elements = { ${list.join(", ")} } }`;
  const relay = `${PORTS.relayMin}-${PORTS.relayMax}`;
  return `#!/usr/sbin/nft -f
# Rendered by deploy/turn/render.mjs. Do not edit: the next setup replaces it.
flush ruleset
table inet turn {
  set denied4 ${set("ipv4_addr", DENIED_PEERS.filter(isV4))}
  set denied6 ${set("ipv6_addr", DENIED_PEERS.filter((c) => !isV4(c)))}
  set relays4 ${set("ipv4_addr", servers.map((s) => s.ipv4))}
  set relays6 ${set("ipv6_addr", servers.map((s) => s.ipv6))}
  # Port ${PORTS.acme}, only while a certificate is being issued; the timeout closes it whatever happens.
  set briefly { type inet_service; flags timeout; }

  # Relayed media is never connection-tracked: the table would fill long before the link does.
  chain untracked_in { type filter hook prerouting priority raw; udp dport { ${PORTS.turn}, ${relay} } notrack; }
  chain untracked_out { type filter hook output priority raw; udp sport { ${PORTS.turn}, ${relay} } notrack; }

  chain input {
    type filter hook input priority filter; policy drop;
    iif lo accept
    udp dport { ${PORTS.turn}, ${relay} } accept
${webtransport ? `    udp dport ${PORTS.tls} accept\n` : ""}    ct state established,related accept
    ct state invalid drop
    tcp dport { ${PORTS.ssh}, ${PORTS.turn}, ${PORTS.tls} } accept
    tcp dport @briefly accept
    icmp type { echo-request, destination-unreachable, time-exceeded, parameter-problem } limit rate 50/second accept
    icmpv6 type { echo-request, destination-unreachable, packet-too-big, time-exceeded, parameter-problem, nd-router-solicit, nd-router-advert, nd-neighbor-solicit, nd-neighbor-advert } accept
    udp sport 67 udp dport 68 accept
    ip6 saddr fe80::/10 udp dport 546 accept
  }
  chain forward { type filter hook forward priority filter; policy drop; }

  # What the relay may send, whatever coturn thinks. On a relay's own address (ours or another's)
  # only its relay ports: a call between two people who both need a relay crosses them, and every
  # other port there is a service no member may reach through us.
  # Matched as "is the relay", never "is not": a packet the kernel sends by itself (IPv6 neighbour
  # discovery, a TCP reset) has no user, matches neither, and must not fall into these rules.
  chain output {
    type filter hook output priority filter; policy accept;
    meta skuid "turnserver" jump relay
  }
  chain relay {
    ip daddr @denied4 counter drop
    ip6 daddr @denied6 counter drop
    udp sport ${relay} ip daddr @relays4 udp dport != ${relay} counter drop
    udp sport ${relay} ip6 daddr @relays6 udp dport != ${relay} counter drop
    tcp flags & (syn | ack) == syn counter drop
    # coturn gives what it sends the hops left on the packet it relays, and a TCP or TLS client's whole
    # connection keeps them: a caller further away than that heard nothing more, resends included.
    ip ttl set ${HOPS}
    ip6 hoplimit set ${HOPS}
  }
}
`;
}

/** Security updates, installed and (when one asks for it) rebooted for at this server's own hour. */
export const upgradeConf = (server) => `// Rendered by deploy/turn/render.mjs for ${server.id}.
Unattended-Upgrade::Automatic-Reboot "true";
Unattended-Upgrade::Automatic-Reboot-WithUsers "true";
Unattended-Upgrade::Automatic-Reboot-Time "${server.reboot_at}";
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
APT::Periodic::AutocleanInterval "7";
`;

export const upgradeTimer = (server) => `# Rendered by deploy/turn/render.mjs for ${server.id}: at this server's hour, not at random.
[Timer]
OnCalendar=
OnCalendar=*-*-* ${server.upgrade_at}:00 UTC
RandomizedDelaySec=0
`;

/**
 * A systemd-networkd drop-in. OVH says the whole /64 is on the wire beside this server, but other
 * servers in it answer no neighbour discovery: the other relay, and any caller hosted there, were
 * unreachable over IPv6. The two halves of the /64 are more specific than it, and go to the gateway.
 */
export function ipv6Routes({ ipv6, ipv6_gateway }) {
  const [prefix, gateway] = [ipBytes(ipv6).slice(0, 8), ipBytes(ipv6_gateway).slice(0, 8)];
  if (prefix.join() !== gateway.join()) throw new Error("inventory: ipv6_gateway is in another /64 than ipv6");
  const half = (first) => Array.from({ length: 8 }, (_, i) => (i < 4 ? ((prefix[2 * i] << 8) | prefix[2 * i + 1]).toString(16) : i === 4 ? first : "0")).join(":");
  const via = (destination) => `[Route]\nDestination=${destination}/65\nGateway=${ipv6_gateway}\nGatewayOnLink=yes\n`;
  return `# Rendered by deploy/turn/render.mjs.\n[Route]\nDestination=${ipv6_gateway}/128\nScope=link\n\n${via(half("0"))}\n${via(half("8000"))}`;
}

export function render(inventory, id) {
  const { servers, realm, usage_url } = readInventory(inventory);
  const server = servers.find((s) => s.id === id);
  if (!server) throw new Error(`no server ${id} in inventory.json`);
  return {
    "turnserver.conf": coturnConf(server, realm),
    "nftables.conf": nftablesConf(servers, server),
    "52citadel-upgrades": upgradeConf(server),
    "ipv6-routes.conf": ipv6Routes(server),
    "upgrade-timer.conf": upgradeTimer(server),
    "host": `${server.host}\n`,
    "usage.env": `TURN_SERVER_ID=${server.id}\nTURN_USAGE_URL=${usage_url}\n`,
    ...(server.webtransport ? wtFiles(server, inventory) : {}),
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [id, out] = process.argv.slice(2);
  if (!id || !out) throw new Error("usage: node render.mjs <server-id> <empty-directory>");
  const inventory = JSON.parse(readFileSync(new URL("./inventory.json", import.meta.url), "utf8"));
  mkdirSync(out, { recursive: true });
  for (const [name, text] of Object.entries(render(inventory, id))) writeFileSync(join(out, name), text, { flag: "wx" });
}
