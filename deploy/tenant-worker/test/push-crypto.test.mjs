/**
 * Web Push message encryption (control/push/ece.mjs) against RFC 8291 Appendix A, the VAPID header
 * (vapid.mjs) by verifying its signature with the public half it names, and the wake notice
 * (notice.mjs) against bytes the multipath crate produced.
 */
import { describe, expect, it } from "vitest";
import { encrypt, MAX_PLAINTEXT_BYTES, pointToJwk } from "../control/push/ece.mjs";
import { parseVapidKey, vapidAuthorization, vapidPublicKey, VAPID_TOKEN_SECONDS } from "../control/push/vapid.mjs";
import { fetchNotice } from "../control/push/notice.mjs";
import { fromBase64url, toBase64url, toHex } from "../control/sign-in-code.mjs";
import rfc from "./fixtures/rfc8291-appendix-a.json";

const subtle = crypto.subtle;
const b = (text) => fromBase64url(text.replace(/\s+/g, ""));

async function serverKeys(privateB64, publicB64) {
  const publicKey = b(publicB64);
  const privateKey = await subtle.importKey("jwk", { ...pointToJwk(publicKey), d: privateB64 }, { name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]);
  return { privateKey, publicKey };
}

describe("RFC 8291 aes128gcm encryption", () => {
  it("reproduces Appendix A's body byte for byte", async () => {
    const body = await encrypt({
      subtle, plaintext: b(rfc.plaintext), uaPublic: b(rfc.ua_public), authSecret: b(rfc.auth_secret),
      serverKeys: await serverKeys(rfc.as_private, rfc.as_public), salt: b(rfc.salt),
    });
    expect(toBase64url(body.slice(0, 86))).toBe(rfc.header.replace(/\s+/g, ""));
    expect(toBase64url(body.slice(86))).toBe(rfc.ciphertext.replace(/\s+/g, ""));
    expect(toBase64url(body)).toBe(rfc.body.replace(/\s+/g, ""));
  });

  it("is not the vector with another auth secret (the vector discriminates)", async () => {
    const other = b(rfc.auth_secret);
    other[0] ^= 1;
    const body = await encrypt({
      subtle, plaintext: b(rfc.plaintext), uaPublic: b(rfc.ua_public), authSecret: other,
      serverKeys: await serverKeys(rfc.as_private, rfc.as_public), salt: b(rfc.salt),
    });
    expect(toBase64url(body)).not.toBe(rfc.body.replace(/\s+/g, ""));
  });

  it("refuses wrong-sized inputs and a plaintext over one record", async () => {
    const keys = await serverKeys(rfc.as_private, rfc.as_public);
    const base = { subtle, plaintext: b(rfc.plaintext), uaPublic: b(rfc.ua_public), authSecret: b(rfc.auth_secret), serverKeys: keys, salt: b(rfc.salt) };
    await expect(encrypt({ ...base, salt: new Uint8Array(15) })).rejects.toThrow(/salt/);
    await expect(encrypt({ ...base, authSecret: new Uint8Array(17) })).rejects.toThrow(/auth secret/);
    await expect(encrypt({ ...base, uaPublic: new Uint8Array(65) })).rejects.toThrow(/uncompressed/);
    await expect(encrypt({ ...base, plaintext: new Uint8Array(MAX_PLAINTEXT_BYTES + 1) })).rejects.toThrow(/at most/);
  });

  it("takes the largest plaintext RFC 8291 allows, 3993 bytes, in a body push services accept: 4096 bytes", async () => {
    const keys = await serverKeys(rfc.as_private, rfc.as_public);
    const base = { subtle, plaintext: b(rfc.plaintext), uaPublic: b(rfc.ua_public), authSecret: b(rfc.auth_secret), serverKeys: keys, salt: b(rfc.salt) };
    expect(MAX_PLAINTEXT_BYTES).toBe(3993);
    const body = await encrypt({ ...base, plaintext: new Uint8Array(MAX_PLAINTEXT_BYTES) });
    expect(body.length).toBe(4096);
  });
});

describe("the VAPID header", () => {
  it("is an ES256 JWT for the endpoint's origin, verifiable with the key it names", async () => {
    const pair = await subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    const jwk = parseVapidKey(JSON.stringify(await subtle.exportKey("jwk", pair.privateKey)));
    const header = await vapidAuthorization({ subtle, jwk, endpoint: "https://fcm.googleapis.com/fcm/send/abc", subject: "https://work.avarok.net", nowSeconds: 1000 });
    const [, token, k] = header.match(/^vapid t=([^,]+), k=(.+)$/);
    expect(k).toBe(vapidPublicKey(jwk));
    const [h, c, s] = token.split(".");
    expect(JSON.parse(new TextDecoder().decode(fromBase64url(h)))).toEqual({ typ: "JWT", alg: "ES256" });
    expect(JSON.parse(new TextDecoder().decode(fromBase64url(c)))).toEqual({ aud: "https://fcm.googleapis.com", exp: 1000 + VAPID_TOKEN_SECONDS, sub: "https://work.avarok.net" });
    const verifyKey = await subtle.importKey("raw", fromBase64url(k), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    const signed = new TextEncoder().encode(`${h}.${c}`);
    expect(await subtle.verify({ name: "ECDSA", hash: "SHA-256" }, verifyKey, fromBase64url(s), signed)).toBe(true);
    // Negative control: the same signature over other claims does not verify.
    expect(await subtle.verify({ name: "ECDSA", hash: "SHA-256" }, verifyKey, fromBase64url(s), new TextEncoder().encode(`${h}.${c}x`))).toBe(false);
  });

  it("refuses a key that is not a P-256 private JWK, without echoing it", () => {
    expect(() => parseVapidKey("not json")).toThrow(/not JSON/);
    expect(() => parseVapidKey(JSON.stringify({ kty: "EC", crv: "P-256", x: "AA", y: "AA" }))).toThrow(/private JWK/);
    try {
      parseVapidKey(JSON.stringify({ kty: "RSA", d: "SECRETVALUE" }));
    } catch (e) {
      expect(e.message).not.toContain("SECRETVALUE");
    }
  });
});

describe("the wake notice", () => {
  // Produced by citadel-multipath's own `Notice { Fetch { up_to }, preview: None }.encode()`.
  const CRATE = { 0n: "018182008100", 7n: "018182008107", 24n: "01818200811818", 1000n: "01818200811903e8", 18446744073709551615n: "01818200811bffffffffffffffff" };
  it("is the crate's encoding of Fetch { up_to } with no preview", () => {
    for (const [upTo, hex] of Object.entries(CRATE)) expect(toHex(fetchNotice(BigInt(upTo)))).toBe(hex);
  });
  it("refuses a cursor that is not a u64", () => {
    expect(() => fetchNotice(-1n)).toThrow(/u64/);
    expect(() => fetchNotice(1n << 64n)).toThrow(/u64/);
    expect(() => fetchNotice(5)).toThrow(/u64/);
  });
});
