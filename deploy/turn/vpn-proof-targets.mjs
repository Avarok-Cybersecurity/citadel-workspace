/**
 * What the VPN proof's client sends through the tunnel (docs/plans/vpn/14; README.md "VPN proof"):
 * host routes to the granted resolvers and to the operator's public test endpoints
 * (VPN_PROOF_TARGETS, chosen on the day: a public iperf3 server and a STUN server), and nothing
 * else. Never a default route, so the client host's own traffic (coturn, the edge, SSH, its DNS)
 * stays on its physical interface by construction.
 *
 * Refused: anything that is not a single literal address; an address in a range the relays never
 * reach (DENIED_PEERS: private, documentation and every non-global range); any relay's own
 * address, the exit's included, since routing the carrier into its own tunnel loops it.
 */
import { isIP } from "node:net";
import { DENIED_PEERS, VPN_PROOF } from "./limits.mjs";

/** `ip` as [family, BigInt]. */
function bits(ip) {
  const family = isIP(ip);
  if (family === 4) return [4, ip.split(".").reduce((n, octet) => (n << 8n) | BigInt(octet), 0n)];
  if (family !== 6 || ip.includes(".")) throw new Error(`not an address: ${JSON.stringify(ip)}`);
  const [head, tail = ""] = ip.split("::");
  const groups = (s) => (s === "" ? [] : s.split(":"));
  const [h, t] = [groups(head), groups(tail)];
  const all = ip.includes("::") ? [...h, ...Array(8 - h.length - t.length).fill("0"), ...t] : h;
  return [6, all.reduce((n, g) => (n << 16n) | BigInt(parseInt(g, 16)), 0n)];
}

/** Is `ip` inside `cidr`? Different families never are. */
export function inside(ip, cidr) {
  const [net, len] = cidr.split("/");
  const [fa, a] = bits(ip);
  const [fb, b] = bits(net);
  if (fa !== fb) return false;
  const width = fa === 4 ? 32n : 128n;
  const shift = width - BigInt(len);
  return a >> shift === b >> shift;
}

/** The same address, whatever its spelling. */
const same = (x, y) => {
  const [fa, a] = bits(x);
  const [fb, b] = bits(y);
  return fa === fb && a === b;
};

/** The client's send_through networks: every resolver and target as a host route, checked. */
export function sendThrough(targetsText, servers) {
  if (typeof targetsText !== "string" || targetsText.trim() === "") {
    throw new Error("VPN_PROOF_TARGETS is not set to the public test endpoints' addresses, comma-separated (README.md \"VPN proof\")");
  }
  const targets = targetsText.split(",").map((t) => t.trim());
  const all = [...VPN_PROOF.resolvers, ...targets];
  if (targets.length > VPN_PROOF.maxTargets) throw new Error(`VPN_PROOF_TARGETS names at most ${VPN_PROOF.maxTargets} addresses`);
  const carriers = servers.flatMap((s) => [s.ipv4, s.ipv6]);
  const seen = [];
  return all.map((ip) => {
    if (!isIP(ip) || (ip.includes(":") && ip.includes("."))) throw new Error(`VPN_PROOF_TARGETS: ${JSON.stringify(ip)} is not one literal address`);
    const denied = DENIED_PEERS.find((c) => inside(ip, c));
    if (denied) throw new Error(`VPN_PROOF_TARGETS: ${ip} is not a public address (${denied})`);
    if (carriers.some((c) => same(ip, c))) throw new Error(`VPN_PROOF_TARGETS: ${ip} is a relay's own address: the tunnel would carry itself`);
    if (seen.some((s) => same(ip, s))) throw new Error(`VPN_PROOF_TARGETS: ${ip} is named twice`);
    seen.push(ip);
    return `${ip}/${isIP(ip) === 4 ? 32 : 128}`;
  });
}
