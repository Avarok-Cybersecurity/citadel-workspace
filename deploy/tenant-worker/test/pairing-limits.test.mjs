/**
 * The pairing drop box's bounds: the request's shape (digest, slot, size), the rates per client
 * address and per digest, and the ten minutes everything for a digest lives from its first write.
 */
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { PAIRING_MAX_BODY } from "../control/pairing-routes.mjs";
import {
  PairingDropBox, PAIRING_PER_ADDRESS_PER_MINUTE, PAIRING_PER_DIGEST_PER_MINUTE, PAIRING_TTL_MS, TENANT_BOX,
} from "../control/pairing-dropbox.mjs";
import { freeTenant, objectStats } from "./helpers.mjs";
import { bytesOf, getSlot, putSlot, randomBytes, randomDigest } from "./pairing-helpers.mjs";

describe("a request's shape", () => {
  it("is refused with 400 for a digest that is not 64 lowercase hex characters", async () => {
    const { slug } = await freeTenant("pairl");
    const good = randomDigest();
    for (const digest of [good.toUpperCase(), good.slice(1), `${good}0`, `${good.slice(1)}g`, "", `${good.slice(2)}%2f`]) {
      expect((await putSlot(slug, digest, "offer", randomBytes(8))).status, digest).toBe(400);
      expect((await getSlot(slug, digest, "offer")).status, digest).toBe(400);
    }
    expect((await putSlot(slug, good, "offer", randomBytes(8))).status).toBe(201);
  });

  it("is refused with 400 for a slot that is not offer, hello or grant", async () => {
    const { slug } = await freeTenant("pairl");
    for (const slot of ["Offer", "keys", "", "offer%00"]) {
      expect((await putSlot(slug, randomDigest(), slot, randomBytes(8))).status, slot).toBe(400);
    }
  });

  it("is refused with 413 past 32 KiB, and accepted at exactly 32 KiB", async () => {
    const { slug } = await freeTenant("pairl");
    const digest = randomDigest();
    const over = await putSlot(slug, digest, "grant", randomBytes(PAIRING_MAX_BODY + 1));
    expect(over.status).toBe(413);
    expect((await over.json()).error).toBe("too-large");
    expect((await getSlot(slug, digest, "grant")).status).toBe(404);
    const full = randomBytes(PAIRING_MAX_BODY);
    expect((await putSlot(slug, digest, "grant", full)).status).toBe(201);
    expect(await bytesOf(await getSlot(slug, digest, "grant"))).toEqual(full);
  });
});

describe("the rate limit", () => {
  it("refuses one client address past its allowance a minute, and not another", async () => {
    const { slug } = await freeTenant("pairl");
    for (let i = 0; i < PAIRING_PER_ADDRESS_PER_MINUTE; i += 1) {
      expect((await getSlot(slug, randomDigest(), "offer")).status, `request ${i}`).toBe(404);
    }
    const refused = await putSlot(slug, randomDigest(), "offer", randomBytes(8));
    expect(refused.status).toBe(429);
    expect(refused.headers.get("retry-after")).toBe("60");
    expect((await refused.json()).error).toBe("rate-limited");
    expect((await putSlot(slug, randomDigest(), "offer", randomBytes(8), { "cf-connecting-ip": "198.51.100.9" })).status).toBe(201);
  });

  it("refuses one digest past its allowance a minute, from any address, and not another digest", async () => {
    const { slug } = await freeTenant("pairl");
    const digest = randomDigest();
    for (let i = 0; i < PAIRING_PER_DIGEST_PER_MINUTE; i += 1) {
      expect((await getSlot(slug, digest, "hello", { "cf-connecting-ip": `10.0.${i >> 8}.${i & 255}` })).status, `request ${i}`).toBe(404);
    }
    expect((await putSlot(slug, digest, "hello", randomBytes(8), { "cf-connecting-ip": "192.0.2.200" })).status).toBe(429);
    expect((await putSlot(slug, randomDigest(), "hello", randomBytes(8), { "cf-connecting-ip": "192.0.2.200" })).status).toBe(201);
  });

  it("allows a minute's allowance again once that minute has passed", async () => {
    const { object } = await freeTenant("pairl");
    await runInDurableObject(object, async (_instance, state) => {
      const box = new PairingDropBox(state.storage, TENANT_BOX);
      const t = 1_000_000;
      const ask = (now) => box.serve({ method: "GET", digest: randomDigest(), slot: "offer", address: "a" }, now);
      for (let i = 0; i < PAIRING_PER_ADDRESS_PER_MINUTE; i += 1) expect((await ask(t)).status).toBe(404);
      expect((await ask(t + 59_999)).status).toBe(429);
      expect((await ask(t + 60_000)).status).toBe(404);
    });
  });
});

describe("expiry", () => {
  it("is ten minutes after the digest's first write: a later write does not extend it", async () => {
    const { object } = await freeTenant("pairl");
    await runInDurableObject(object, async (_instance, state) => {
      const box = new PairingDropBox(state.storage, TENANT_BOX);
      const digest = randomDigest();
      const t = 5_000_000;
      const op = (method, slot, address, body) => ({ method, digest, slot, body, address });
      expect((await box.serve(op("PUT", "offer", "new", randomBytes(8)), t)).status).toBe(201);
      expect((await box.serve(op("PUT", "hello", "old", randomBytes(8)), t + 9 * 60_000)).status).toBe(201);
      expect((await box.serve(op("PUT", "grant", "old", randomBytes(8)), t + 9 * 60_000)).status).toBe(201);
      expect((await box.serve(op("GET", "offer", "old"), t + PAIRING_TTL_MS - 1)).status).toBe(200);
      expect((await box.serve(op("GET", "hello", "new"), t + PAIRING_TTL_MS)).status).toBe(404);
      expect((await box.serve(op("GET", "grant", "new"), t + PAIRING_TTL_MS)).status).toBe(404);
      expect(await state.storage.get(`pair:${digest}:grant`)).toBeUndefined();
      // Expired, the digest is free again: a write starts a new pairing.
      expect((await box.serve(op("PUT", "offer", "new", randomBytes(8)), t + PAIRING_TTL_MS)).status).toBe(201);
    });
  });

  it("is the object's alarm, which removes everything the pairing held", async () => {
    const { slug, object } = await freeTenant("pairl");
    const digest = randomDigest();
    const before = Date.now();
    expect((await putSlot(slug, digest, "offer", randomBytes(64))).status).toBe(201);
    const expiry = await runInDurableObject(object, async (instance, state) => {
      const entry = instance.pairingBox.index.get(digest);
      expect(entry.expires_ms).toBeGreaterThanOrEqual(before + PAIRING_TTL_MS);
      expect(await state.storage.getAlarm()).toBe(entry.expires_ms);
      // Ten minutes on: the alarm runs now with the pairing's expiry moved into the past.
      instance.pairingBox.index.set(digest, { ...entry, expires_ms: Date.now() - 1 });
      return entry.expires_ms;
    });
    expect(expiry).toBeGreaterThan(before);
    expect(await runDurableObjectAlarm(object)).toBe(true);
    expect((await objectStats(slug)).pairing).toEqual({ live: 0 });
    await runInDurableObject(object, async (_instance, state) => {
      expect(await state.storage.get(`pair:${digest}:offer`)).toBeUndefined();
      expect(await state.storage.get("pair:index")).toEqual({});
    });
    expect((await getSlot(slug, digest, "offer")).status).toBe(404);
  });
});
