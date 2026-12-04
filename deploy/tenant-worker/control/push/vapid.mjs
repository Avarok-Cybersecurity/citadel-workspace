/**
 * Voluntary Application Server Identification (RFC 8292): the `Authorization: vapid t=..., k=...`
 * header a push service checks against the key the subscription was made with.
 *
 * The key is one P-256 private JWK (`WEB_PUSH_VAPID_KEY`, a secret). The public half the browser
 * subscribes with is derived from it (its x and y), never stored apart from it.
 */
import { fromBase64url, toBase64url } from "../sign-in-code.mjs";

const enc = new TextEncoder();
/** RFC 8292 §2: a token valid for more than 24 hours may be refused. Twelve leaves room for clock skew. */
export const VAPID_TOKEN_SECONDS = 12 * 60 * 60;

/** The VAPID key from the secret's JSON, or throws naming what is wrong (never echoing the key). */
export function parseVapidKey(json) {
  let jwk;
  try {
    jwk = JSON.parse(json);
  } catch {
    throw new Error("WEB_PUSH_VAPID_KEY is not JSON");
  }
  const ok = jwk && jwk.kty === "EC" && jwk.crv === "P-256" && ["d", "x", "y"].every((k) => fromBase64url(jwk[k])?.length === 32);
  if (!ok) throw new Error("WEB_PUSH_VAPID_KEY is a P-256 private JWK (kty EC, crv P-256, d, x, y)");
  return { kty: "EC", crv: "P-256", d: jwk.d, x: jwk.x, y: jwk.y };
}

/** The uncompressed public point (base64url) a browser passes as `applicationServerKey`. */
export function vapidPublicKey(jwk) {
  const point = new Uint8Array(65);
  point[0] = 0x04;
  point.set(fromBase64url(jwk.x), 1);
  point.set(fromBase64url(jwk.y), 33);
  return toBase64url(point);
}

/**
 * The header for a push to `endpoint`, signed by `jwk`, valid `VAPID_TOKEN_SECONDS` from
 * `nowSeconds`. `subject` is the operator contact (a mailto: or https: URL, RFC 8292 §2.1).
 */
export async function vapidAuthorization({ subtle, jwk, endpoint, subject, nowSeconds }) {
  const header = toBase64url(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = { aud: new URL(endpoint).origin, exp: nowSeconds + VAPID_TOKEN_SECONDS, sub: subject };
  const unsigned = `${header}.${toBase64url(enc.encode(JSON.stringify(claims)))}`;
  const key = await subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  // WebCrypto's ECDSA signature is r | s, 64 bytes: exactly JWS ES256's encoding.
  const signature = new Uint8Array(await subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(unsigned)));
  return `vapid t=${unsigned}.${toBase64url(signature)}, k=${vapidPublicKey(jwk)}`;
}
