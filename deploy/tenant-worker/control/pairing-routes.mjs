/**
 * `/pair/v1/<digest_hex>/<slot>`: the pairing drop box (control/pairing-dropbox.mjs), on the host
 * that serves the UI, where the page's own origin is (`sharedBox`: a new device has no account, so
 * it cannot name a workspace), and on a tenant's host (`tenantBox`, that tenant's own).
 *
 *   PUT  stores the body in the slot     201; 409 already written; 413 over PAIRING_MAX_BODY
 *   GET  returns the body and deletes it 200; 404 nothing waiting (never written, taken, expired)
 *   400  a digest that is not 64 lowercase hex characters, a slot that is not offer/hello/grant/done,
 *        or an empty body;  429  past the per-address or per-digest rate, or too many pairings
 *
 * No sign-in: the new device has none yet, and the blobs are public keys and a sealed grant. The
 * digest is SHA3-256 of an offer holding a 32-byte random nonce, so it cannot be guessed. A
 * browser may call it from the UI's own origins only (ALLOWED_ORIGINS, as for the socket:
 * http.mjs socketOriginRefused), with CORS; a native client names no Origin. Everything is
 * checked here before any object is asked, and a tenant's is asked only when a request may reach
 * that tenant (discovery.mjs reachable).
 *
 * The shared box is 256 objects, by the digest's first byte, so no one object serves
 * every workspace. A digest is a hash, so honest pairings spread evenly; somebody choosing digests
 * to fill one shard is held to SHARD_BOX.perAddress there per client network.
 */
import { json, readBytes, refuse } from "./http.mjs";
import { reachable } from "./discovery.mjs";
import { PAIRING_SLOTS } from "./pairing-dropbox.mjs";

export const PAIR_PREFIX = "/pair/";
/** An offer is about 3.5 kB and a sealed grant a few kB; 32 KiB leaves room and bounds storage. */
export const PAIRING_MAX_BODY = 32 * 1024;
const ROUTE = /^\/pair\/v1\/([^/]*)\/([^/]*)$/;
const DIGEST_SHAPE = /^[0-9a-f]{64}$/;
const CORS_MAX_AGE_S = 600;
const BODY_HEADERS = { "content-type": "application/octet-stream", "cache-control": "no-store", "x-content-type-options": "nosniff" };

/** The drop box of tenant `slug`: `{refusal}` when no request may reach it, else its answer. */
export const tenantBox = (io, slug) => async (asked, address) => {
  const { refusal } = await reachable(io, slug);
  return refusal ? { refusal } : io.tenant(slug).pairing({ ...asked, address });
};

/** The drop box every workspace shares, on the UI's host. */
export const sharedBox = (io) => (asked, address) =>
  io.pairingShard(asked.digest.slice(0, 2)).pairing({ ...asked, address: networkOf(address) });

/**
 * The part of a client address one subscriber holds: an IPv4 address, or an IPv6 /48, the largest
 * block a site is commonly given (inside it, changing address costs nothing).
 */
export function networkOf(address) {
  if (!address.includes(":")) return address;
  const groups = address.split("::")[0].split(":").slice(0, 3);
  return [0, 1, 2].map((i) => Number.parseInt(groups[i] || "0", 16).toString(16)).join(":");
}

/**
 * The answer to a request under PAIR_PREFIX, from `box`. `workspaceOrigin` admits one more kind of
 * page on the shared box: a workspace's own host (pq-oauth's consent pop-up pairs a fresh window
 * through the UI's box, so the approving app reads its own site's box).
 */
export async function servePairing(cfg, request, path, box, workspaceOrigin = async () => false) {
  const origin = request.headers.get("origin");
  if (origin !== null && !cfg.allowedOrigins.includes(origin) && !(await workspaceOrigin(origin))) {
    return refuse("cross-origin", "pairing answers the app's own site only", 403);
  }
  const cors = origin === null ? {} : { "access-control-allow-origin": origin, vary: "Origin" };
  const response = await answer(request, path, box);
  for (const [name, value] of Object.entries(cors)) response.headers.set(name, value);
  return response;
}

async function answer(request, path, box) {
  const method = request.method;
  if (method === "OPTIONS") return preflight();
  if (method !== "GET" && method !== "PUT") return refuse("method-not-allowed", "a pairing slot is read with GET and written with PUT", 405);
  const [, digest, slot] = ROUTE.exec(path) ?? [];
  if (digest === undefined) return refuse("not-found", "no such route", 404);
  if (!DIGEST_SHAPE.test(digest)) return refuse("malformed-request", "the digest is 64 lowercase hex characters", 400);
  if (!PAIRING_SLOTS.includes(slot)) return refuse("malformed-request", `the slot is one of ${PAIRING_SLOTS.join(", ")}`, 400);
  let body;
  if (method === "PUT") {
    const read = await readBytes(request, PAIRING_MAX_BODY);
    if (read.error) return read.error;
    if (read.bytes.byteLength === 0) return refuse("malformed-request", "the body is empty", 400);
    body = read.bytes;
  }
  const result = await box({ method, digest, slot, body }, request.headers.get("cf-connecting-ip") ?? "unknown");
  if (result.refusal) return result.refusal;
  if (result.status === 200) return new Response(result.body, { status: 200, headers: BODY_HEADERS });
  if (result.status === 201) return json({ stored: slot }, 201);
  return json({ error: result.error, detail: result.detail }, result.status, result.status === 429 ? { "retry-after": "60" } : {});
}

const preflight = () =>
  new Response(null, {
    status: 204,
    headers: {
      "access-control-allow-methods": "GET, PUT",
      "access-control-allow-headers": "content-type",
      "access-control-max-age": String(CORS_MAX_AGE_S),
      "cache-control": "no-store",
    },
  });
