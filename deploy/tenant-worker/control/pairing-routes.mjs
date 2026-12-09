/**
 * `/pair/v1/<digest_hex>/<slot>` on a tenant's host: the pairing drop box (control/pairing-dropbox.mjs).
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
 * checked here before the tenant's object is asked, and the object is asked only for a tenant a
 * request may reach (discovery.mjs reachable).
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

/** The answer to a request under PAIR_PREFIX on `slug`'s host. */
export async function servePairing(io, cfg, slug, request, path) {
  const origin = request.headers.get("origin");
  if (origin !== null && !cfg.allowedOrigins.includes(origin)) return refuse("cross-origin", "pairing answers the workspace's own site only", 403);
  const cors = origin === null ? {} : { "access-control-allow-origin": origin, vary: "Origin" };
  const response = await answer(io, slug, request, path);
  for (const [name, value] of Object.entries(cors)) response.headers.set(name, value);
  return response;
}

async function answer(io, slug, request, path) {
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
  const { refusal } = await reachable(io, slug);
  if (refusal) return refusal;
  const address = request.headers.get("cf-connecting-ip") ?? "unknown";
  const result = await io.tenant(slug).pairing({ method, digest, slot, body, address });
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
