/**
 * What an edge relay signs its posts with (deploy/turn server/wt-edge-ops.py): HMAC-SHA256 under the
 * secret that relay's edge shares with us (WT_EDGE_SECRET_<ID>), over a domain line and the body, so
 * a signature for one kind of post is never another's.
 */
export const EDGE_SIGNATURE_HEADER = "x-citadel-wt-edge-signature";
const utf8 = new TextEncoder();

const key = (secret, use) => crypto.subtle.importKey("raw", utf8.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [use]);

/** Whether `signature` (hex) is `secret`'s over `domain` and `body`. */
export async function signedByEdge(secret, domain, body, signature) {
  if (!/^[0-9a-f]{64}$/.test(signature ?? "")) return false;
  const bytes = Uint8Array.from(signature.match(/../g), (h) => Number.parseInt(h, 16));
  return crypto.subtle.verify("HMAC", await key(secret, "verify"), bytes, utf8.encode(`${domain}${body}`));
}

/** The signature a relay sends (its tests, and the relay's script, compute the same). */
export async function signAsEdge(secret, domain, body) {
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", await key(secret, "sign"), utf8.encode(`${domain}${body}`)));
  return Array.from(mac, (b) => b.toString(16).padStart(2, "0")).join("");
}
