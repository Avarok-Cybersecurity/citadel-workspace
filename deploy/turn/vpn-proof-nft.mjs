/**
 * The VPN proof's firewall (docs/plans/vpn/14 §14.2; README.md "VPN proof"). coturn's rendered
 * file is never edited, but its table `inet turn` drops by policy in `input` and `forward`, and a
 * drop in any base chain is final. So:
 *
 * - `proofTable`: a table of the proof's own, holding every restriction. Loaded FIRST.
 * - `turnRules`: accepts inserted into the live `inet turn`, each tagged with VPN_PROOF.comment and
 *   removed by handle. Loaded only after the table, removed before it. A reload of coturn's
 *   firewall (`flush ruleset`) wipes both together: never the accepts without the restrictions.
 * - `v6ForwardOnlyTunnel`: citadel_vpn's guard for a host-wide IPv6 switch, mirrored here and held
 *   to the Rust text by test/vpn-proof-nft.test.mjs.
 */
import { DENIED_PEERS, VPN_PROOF } from "./limits.mjs";

/** The tables of other owners the proof may leave behind: citadel_vpn::ruleset's, citadel_vpn::ruleset_v6's. */
export const AGENT_TABLE = "citadel_vpn";
export const V6_GUARD_TABLE = "citadel_vpn_v6";

/** citadel_vpn::ruleset::device: 1 to 15 of [a-z0-9], so no name can inject a rule. */
export function device(name) {
  if (typeof name !== "string" || !/^[a-z0-9]{1,15}$/.test(name)) throw new Error(`not a device name: ${JSON.stringify(name)}`);
  return name;
}

/** citadel_vpn::v6_forward_only_tunnel, byte for byte. */
export function v6ForwardOnlyTunnel(tun) {
  const t = device(tun);
  return `table inet ${V6_GUARD_TABLE} {
  chain forward {
    type filter hook forward priority -10; policy accept;
    meta nfproto ipv6 iifname != "${t}" oifname != "${t}" drop
  }
}
`;
}

/** A file that (re)creates `table` whole: declared, deleted, then defined, in one transaction. */
export const replacing = (table, body) => `#!/usr/sbin/nft -f\n# Rendered by deploy/turn/render-vpn-proof.mjs.\ntable inet ${table}\ndelete table inet ${table}\n${body}`;

const isV4 = (cidr) => !cidr.includes(":");
const set = (family, list) => `{ type ${family}; flags interval; auto-merge; elements = { ${list.join(", ")} } }`;
const nat = `${VPN_PROOF.natMin}-${VPN_PROOF.natMax}`;

/**
 * The proof's own table. Both roles (exit and client): the agent's own traffic never reaches an inside address
 * (loopback aside). The exit also: the tunnel forwards to the uplink and nowhere else, never to
 * an inside address or another relay's services, reaches nothing on the host itself, and is
 * translated into ports coturn's raw chain does not mark untracked.
 */
export function proofTable(entry, servers) {
  const dev = entry.role === "exit" ? device(VPN_PROOF.device) : null;
  const up = entry.role === "exit" ? device(entry.uplink) : null;
  const user = VPN_PROOF.user;
  const lines = [
    `table inet ${VPN_PROOF.table} {`,
    `  set denied4 ${set("ipv4_addr", DENIED_PEERS.filter(isV4))}`,
    `  set denied6 ${set("ipv6_addr", DENIED_PEERS.filter((c) => !isV4(c)))}`,
    `  set relays4 ${set("ipv4_addr", servers.map((s) => s.ipv4))}`,
    `  set relays6 ${set("ipv6_addr", servers.map((s) => s.ipv6))}`,
    "  chain output {",
    "    type filter hook output priority -5; policy accept;",
    `    meta skuid "${user}" oifname != "lo" ip daddr @denied4 counter drop`,
    `    meta skuid "${user}" oifname != "lo" ip6 daddr @denied6 counter drop`,
    "  }",
  ];
  if (dev) {
    lines.push(
      "  chain forward {",
      "    type filter hook forward priority -5; policy accept;",
      `    iifname "${dev}" oifname != "${up}" counter drop`,
      `    oifname "${dev}" iifname != "${up}" counter drop`,
      `    oifname "${dev}" ct state != { established, related } counter drop`,
      `    iifname "${dev}" ip daddr @denied4 counter drop`,
      `    iifname "${dev}" ip6 daddr @denied6 counter drop`,
      `    iifname "${dev}" ip daddr @relays4 counter drop`,
      `    iifname "${dev}" ip6 daddr @relays6 counter drop`,
      "  }",
      "  chain input {",
      "    type filter hook input priority -5; policy accept;",
      `    iifname "${dev}" counter drop`,
      "  }",
      "  chain postrouting {",
      "    type nat hook postrouting priority 99; policy accept;",
      `    ip saddr ${VPN_PROOF.v4Pool} oifname "${up}" meta l4proto { tcp, udp } masquerade to :${nat} fully-random`,
      `    ip saddr ${VPN_PROOF.v4Pool} oifname "${up}" masquerade`,
      `    ip6 saddr ${VPN_PROOF.v6Prefix} oifname "${up}" meta l4proto { tcp, udp } masquerade to :${nat} fully-random`,
      `    ip6 saddr ${VPN_PROOF.v6Prefix} oifname "${up}" masquerade`,
      "  }",
    );
  }
  lines.push("}", "");
  return replacing(VPN_PROOF.table, lines.join("\n"));
}

/**
 * The accepts in coturn's live table, each tagged. Neither role opens a port: the agent's P2P UDP
 * is on a port the system chooses, and hole punching sends from both ends first, so coturn's own
 * `ct state established,related accept` admits the replies. The exit also
 * forwards between its tunnel and the uplink (replies only, inward), and takes the tunnel's
 * packets out of `untracked_in`, whose notrack on UDP ports PORTS.turn and the relay range would
 * otherwise keep them from being translated.
 */
export function turnRules(entry) {
  const tag = `comment "${VPN_PROOF.comment}"`;
  // The bench's device delivers its own datagrams to a local socket (tun_profile_bench).
  const rules = [
    `insert rule inet turn input iifname "${device(VPN_PROOF.bench.device)}" ip saddr ${VPN_PROOF.bench.subnet}.0/24 accept ${tag}`,
  ];
  if (entry.role === "exit") {
    const [dev, up] = [device(VPN_PROOF.device), device(entry.uplink)];
    rules.push(
      `insert rule inet turn untracked_in iifname "${dev}" accept ${tag}`,
      `add rule inet turn forward iifname "${dev}" oifname "${up}" accept ${tag}`,
      `add rule inet turn forward iifname "${up}" oifname "${dev}" ct state established,related accept ${tag}`,
    );
  }
  return `#!/usr/sbin/nft -f\n# Rendered by deploy/turn/render-vpn-proof.mjs. Loaded after ${VPN_PROOF.table}; removed by handle before it.\n${rules.join("\n")}\n`;
}

/** The chains of `inet turn` that `turnRules` touches (install-vpn-proof.sh removes from these). */
export const TURN_CHAINS = ["input", "untracked_in", "forward"];
