/**
 * The relay servers one member is given from our own pool, with credentials made here. Pure apart
 * from the hashing: no clock, no storage, no network.
 */
import { turnCredential } from "../../../turn/probe/credentials.mjs";

/** How many servers one answer names: one to use and one to fail over to. */
const SERVERS_PER_ANSWER = 2;
const DAY_SECONDS = 86400;
const utf8 = new TextEncoder();
const hex = (bytes) => Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");

/**
 * The servers in the order this `key` should try them (rendezvous hashing): keys spread evenly,
 * and when a server leaves, only the keys it was first for move.
 */
export async function orderFor(servers, key) {
  const scored = await Promise.all(servers.map(async (s) => ({ s, score: hex(await crypto.subtle.digest("SHA-256", utf8.encode(`${s.id}\0${key}`))) })));
  return scored.sort((a, b) => (a.score < b.score ? -1 : 1)).map(({ s }) => s);
}

/**
 * THE URLS AND THEIR ORDER, decided here and nowhere else: UDP to the first server, then TCP and
 * TLS on 443 to the other, then TLS to the first. Always by name, never by address: a phone on an
 * IPv6-only network reaches an IPv4 server only through a name (NAT64).
 *
 * One UDP URL, not one per server, because of how installed agents read the list (SDK
 * turn_rendezvous.rs, agent 0.15): they sort UDP first, then TCP, then TLS, and try them one at a
 * time in a stage of 30 s. A UDP server that does not answer costs 15.5 s even when its port is
 * refused, a TCP one that does not open 10 s. So a network that passes nothing but 443 reaches TLS
 * after 25.5 s, and a second UDP or TCP URL would leave it no time at all. TCP and TLS go to the
 * other server first, so a dead first server costs one wait and not two. Once agents try servers
 * at the same time, every transport of both servers is better; change it here.
 */
function urlsFor([first, second = first]) {
  const udp = (s) => ({ server: s, url: `turn:${s.host}:3478?transport=udp` });
  const tcp = (s) => ({ server: s, url: `turn:${s.host}:3478?transport=tcp` });
  const tls = (s) => ({ server: s, url: `turns:${s.host}:443?transport=tcp` });
  return [udp(first), tcp(second), tls(second), ...(second === first ? [] : [tls(first)])];
}

/**
 * Opaque names for a workspace and for a member of it, for one server on one day. A credential's
 * username travels in the clear over UDP, so these change every day and say nothing to anyone
 * without the server's secret; we can make a workspace's again to add up its use (usage.mjs).
 */
async function tag(secret, ...parts) {
  const key = await crypto.subtle.importKey("raw", utf8.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, utf8.encode(JSON.stringify(["citadel-turn-label", ...parts])))).slice(0, 24);
}
export const workspaceTag = (secret, tenantId, day) => tag(secret, day, tenantId);

/** The label of a credential: whom its server counts the allocations and bytes against. */
export async function labelFor(secret, tenantId, memberId, expiresAt) {
  const day = Math.floor(expiresAt / DAY_SECONDS);
  return `${await workspaceTag(secret, tenantId, day)}.${await tag(secret, day, tenantId, memberId)}`;
}

/**
 * The pool's `IceServer` entries for a member, best first; `[]` only for an empty pool. Each names
 * its server as the app shows it (`label`, `region`, `country`; its URL carries the host), and ranks it
 * (`priority`, lower preferred) so a member's agent picks ours over Cloudflare's unless slower.
 */
export async function poolIceServers(servers, { tenantId, memberId, expiresAt }) {
  if (servers.length === 0) return [];
  // The day is in the key so one bad path between a member and a server is not for ever.
  const ordered = await orderFor(servers, JSON.stringify([tenantId, memberId, Math.floor(expiresAt / DAY_SECONDS)]));
  return Promise.all(
    urlsFor(ordered.slice(0, SERVERS_PER_ANSWER)).map(async ({ server, url }) => {
      const label = await labelFor(server.secret, tenantId, memberId, expiresAt);
      // `label` above is the credential's opaque name; the server's own is what the app shows.
      return { urls: [url], ...(await turnCredential(server.secret, label, expiresAt)), label: server.label, region: server.region, country: server.country, priority: server.priority };
    }),
  );
}
