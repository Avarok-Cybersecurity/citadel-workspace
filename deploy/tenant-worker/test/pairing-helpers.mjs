/**
 * Shared by the pairing drop-box tests (control/pairing-routes.mjs, control/pairing-dropbox.mjs):
 * requests through the Worker's own routing (`/<slug>/pair/v1/...`, path routing on), as a native
 * client by default (no Origin) from one address, and random digests and bodies.
 */
import { SELF } from "cloudflare:test";

export const ADDRESS = "203.0.113.7";

export const randomBytes = (n) => crypto.getRandomValues(new Uint8Array(n));
export const randomDigest = () => [...randomBytes(32)].map((b) => b.toString(16).padStart(2, "0")).join("");

export const pairUrl = (slug, digest, slot) => `http://127.0.0.1/${slug}/pair/v1/${digest}/${slot}`;

/** `PUT` of `body` into the slot; `headers` add to (or replace) the client address. */
export const putSlot = (slug, digest, slot, body, headers = {}) =>
  SELF.fetch(pairUrl(slug, digest, slot), { method: "PUT", body, headers: { "cf-connecting-ip": ADDRESS, "content-type": "application/octet-stream", ...headers } });

export const getSlot = (slug, digest, slot, headers = {}) =>
  SELF.fetch(pairUrl(slug, digest, slot), { headers: { "cf-connecting-ip": ADDRESS, ...headers } });

export const bytesOf = async (response) => new Uint8Array(await response.arrayBuffer());
