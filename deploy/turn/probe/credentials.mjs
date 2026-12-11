/**
 * The time-limited TURN credentials a server's shared secret makes ("TURN REST API"): the username
 * is `<expiry in Unix seconds>:<label>` and the password base64(HMAC-SHA1(secret, username)).
 * HMAC-SHA1 and, inside TURN, MD5 are fixed by the protocol and by coturn, not chosen here; see
 * deploy/turn/README.md for why that is acceptable for what these credentials protect.
 */
const utf8 = new TextEncoder();

export async function hmacSha1(keyBytes, message) {
  const key = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, message));
}

/** `{username, credential}` that a server holding `secret` accepts until `expiresAt` (Unix seconds). */
export async function turnCredential(secret, label, expiresAt) {
  if (!Number.isInteger(expiresAt) || expiresAt <= 0) throw new Error("a TURN credential expires at a whole Unix second");
  if (!/^[0-9a-zA-Z._-]+$/.test(label)) throw new Error("a TURN credential's label is letters, digits, dot, dash or underscore");
  const username = `${expiresAt}:${label}`;
  const mac = await hmacSha1(utf8.encode(secret), utf8.encode(username));
  return { username, credential: btoa(String.fromCharCode(...mac)) };
}
