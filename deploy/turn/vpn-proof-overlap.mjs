#!/usr/bin/env node
/**
 * Is any address or network the VPN proof uses already on a proof host? (`vpn-proof-run.sh look`)
 * An unattended client whose own network overlaps the exit's grant waits for a person's "continue"
 * for ever (VpnState::AddressOverlap), so an overlap is refused before anything is installed.
 *
 *   node vpn-proof-overlap.mjs <id> <targets, comma-separated> < `networksCommand`'s output
 *
 * On an overlap, choose another v4Pool, v6Prefix or bench.subnet in limits.mjs, or another target.
 */
import { readFileSync } from "node:fs";
import { isIP } from "node:net";
import { fileURLToPath } from "node:url";
import { VPN_PROOF } from "./limits.mjs";
import { inside } from "./vpn-proof-targets.mjs";

/** What a host is asked: its addresses, then every route of every table, both families. */
export const networksCommand = "ip -o addr show; echo ===; ip -o -4 route show table all; ip -o -6 route show table all";

const NETWORK = /^[0-9a-fA-F:.]+(\/\d+)?$/;
const full = (n) => (n.includes("/") ? n : `${n}/${isIP(n) === 4 ? 32 : 128}`);

/** Every network a host has an address in or a route to, as CIDRs; a default route is none. */
export function networksOf(text) {
  const [addresses, routes, ...rest] = text.split(/^===$/m);
  if (routes === undefined || rest.length > 0) throw new Error("not a host's addresses and routes");
  const own = [...addresses.matchAll(/ inet6? ([0-9a-fA-F:.]+\/\d+)/g)].map((m) => m[1]);
  const to = routes
    .split("\n")
    .map((l) => l.trim().replace(/^(local|broadcast|anycast|multicast|unreachable|blackhole|prohibit|throw|unicast) /, "").split(" ")[0])
    .filter((n) => NETWORK.test(n));
  if (own.length === 0 || to.length === 0) throw new Error("the host named no address or no route: it was not read");
  return [...new Set([...own, ...to].map(full))].filter((n) => !n.endsWith("/0"));
}

const overlap = (a, b) => {
  const [x, y] = [a.split("/"), b.split("/")];
  return Number(x[1]) >= Number(y[1]) ? inside(x[0], b) : inside(y[0], a);
};

/** What the proof brings: the exit's pool and prefix, the bench's subnet, and the host routes. */
export const proofNetworks = (targets) => [
  VPN_PROOF.v4Pool,
  VPN_PROOF.v6Prefix,
  `${VPN_PROOF.bench.subnet}.0/24`,
  ...VPN_PROOF.resolvers.map(full),
  ...targets.split(",").map((t) => full(t.trim())),
];

/** `[the proof's, the host's]` for every overlap. */
export const overlaps = (proof, host) => proof.flatMap((p) => host.filter((h) => overlap(p, h)).map((h) => [p, h]));

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv[2] === "command") {
    console.log(networksCommand);
  } else {
    const [id, targets] = process.argv.slice(2);
    if (!id || !targets) throw new Error("usage: node vpn-proof-overlap.mjs command | <id> <targets>");
    const host = networksOf(readFileSync(0, "utf8"));
    const found = overlaps(proofNetworks(targets), host);
    for (const [p, h] of found) console.log(`${id}: the proof's ${p} overlaps the host's own ${h}`);
    if (found.length === 0) console.log(`${id}: none of the proof's networks is among the host's own ${host.length}, IPv4 and IPv6`);
    process.exit(found.length === 0 ? 0 : 1);
  }
}
