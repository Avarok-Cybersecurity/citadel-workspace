/**
 * The address a socket's client connects from (plan R6, D2), behind the WebTransport edges on our
 * relays. Cloudflare sees the edge, so the edge names the client in a header, with its own id and
 * the secret that relay shares with us (WT_EDGE_SECRET_<ID>, made on the relay; deploy/turn
 * share-secret.sh --edge). A claim is believed only from a relay that runs the edge
 * (inventory.json `webtransport`) and only with that relay's own secret: one relay's secret never
 * vouches for another's id.
 *
 * Where no relay's secret is configured, no claim is believed and none is refused: the address is
 * Cloudflare's. Once any is, a claim that does not prove itself is refused, so a client cannot
 * choose its own address by sending the headers itself.
 */
import { inventory, webTransportServers } from "./inventory.mjs";
import { refuse } from "../http.mjs";

/** Set by the edge (deploy/wt-edge/src/upstream.rs, the other end of these names). */
export const EDGE_CLIENT_ADDRESS_HEADER = "x-citadel-edge-client-ip";
export const EDGE_SECRET_HEADER = "x-citadel-edge-secret";
export const EDGE_ID_HEADER = "x-citadel-edge-id";
const IP_SHAPE = /^[0-9a-fA-F:.]{2,45}$/;
const SECRET = /^[0-9a-f]{64}$/;

export const edgeSecretName = (id) => `WT_EDGE_SECRET_${id.toUpperCase()}`;

/**
 * `Map<id, secret>` of the edge relays whose secret this Worker holds. An edge relay without one is
 * left out (WebTransport is an upgrade, never a reason to refuse a deploy); a malformed one is a
 * misconfiguration and throws.
 */
export function edgeSecrets(env, servers = inventory.servers) {
  const secrets = new Map();
  for (const { id } of webTransportServers(servers)) {
    const value = env[edgeSecretName(id)];
    if (value === undefined || value === "") continue;
    if (!SECRET.test(value)) throw new Error(`${edgeSecretName(id)} is 64 lowercase hex digits`);
    secrets.set(id, value);
  }
  return secrets;
}

/** `{ ip }` or `{ refusal }` for a socket `request`, given `edgeSecrets` (above). */
export function clientAddress(request, secrets) {
  const direct = { ip: request.headers.get("cf-connecting-ip") };
  const [claimed, presented, id] = [EDGE_CLIENT_ADDRESS_HEADER, EDGE_SECRET_HEADER, EDGE_ID_HEADER].map((h) => request.headers.get(h));
  if ((claimed === null && presented === null && id === null) || secrets.size === 0) return direct;
  const expected = id === null ? undefined : secrets.get(id);
  if (expected === undefined || claimed === null || presented === null || !IP_SHAPE.test(claimed) || !sameSecret(presented, expected)) {
    return { refusal: refuse("edge-unauthenticated", "a forwarded client address needs its edge's id and secret", 403) };
  }
  return { ip: claimed };
}

/** Constant time in the secret's length, which is public (64). */
export function sameSecret(presented, expected) {
  const [a, b] = [new TextEncoder().encode(presented), new TextEncoder().encode(expected)];
  return a.byteLength === b.byteLength && crypto.subtle.timingSafeEqual(a, b);
}
