/**
 * The pairing drop box (docs/DEVICE-IDENTITY.md "Approving a new device"): a new device and an
 * existing one pass offer, hello and grant through `/pair/v1/<digest>/<slot>` on the tenant's
 * host. Each slot is written once and read once, a tenant holds only its own, and a browser may
 * call it only from the UI's own origins.
 */
import { env, SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { config } from "../control/http.mjs";
import { freeTenant, objectStats } from "./helpers.mjs";
import { bytesOf, getSlot, pairUrl, putSlot, randomBytes, randomDigest } from "./pairing-helpers.mjs";

const UI_ORIGIN = config(env).allowedOrigins[0];

describe("a pairing exchange", () => {
  it("carries offer, hello and grant between the two devices, byte for byte", async () => {
    const { slug } = await freeTenant("pair");
    const digest = randomDigest();
    const offer = randomBytes(3500);
    const hello = randomBytes(1700);
    const grant = randomBytes(6000);

    expect((await putSlot(slug, digest, "offer", offer)).status).toBe(201); // new device, before showing the QR
    const fetched = await getSlot(slug, digest, "offer"); // existing device, after scanning it
    expect(fetched.status).toBe(200);
    expect(fetched.headers.get("content-type")).toBe("application/octet-stream");
    expect(await bytesOf(fetched)).toEqual(offer);

    expect((await getSlot(slug, digest, "hello")).status).toBe(404); // the new device polls before it is there
    expect((await putSlot(slug, digest, "hello", hello)).status).toBe(201);
    expect(await bytesOf(await getSlot(slug, digest, "hello"))).toEqual(hello);

    expect((await putSlot(slug, digest, "grant", grant)).status).toBe(201);
    expect(await bytesOf(await getSlot(slug, digest, "grant"))).toEqual(grant);
    expect((await objectStats(slug)).pairing).toEqual({ live: 1 });
  });

  it("carries a handover's proof back from the new primary in done, once", async () => {
    const { slug } = await freeTenant("pair");
    const digest = randomDigest();
    const proof = randomBytes(3309); // an ML-DSA-65 signature
    expect((await putSlot(slug, digest, "done", proof)).status).toBe(201);
    expect(await bytesOf(await getSlot(slug, digest, "done"))).toEqual(proof);
    expect((await getSlot(slug, digest, "done")).status).toBe(404);
  });
});

describe("a slot", () => {
  it("is deleted by its first read: a second read, like one of a slot never written, is not found", async () => {
    const { slug } = await freeTenant("pair");
    const digest = randomDigest();
    expect((await putSlot(slug, digest, "offer", randomBytes(64))).status).toBe(201);
    expect((await getSlot(slug, digest, "offer")).status).toBe(200);
    const again = await getSlot(slug, digest, "offer");
    expect(again.status).toBe(404);
    expect((await again.json()).error).toBe("not-found");
    expect((await getSlot(slug, digest, "grant")).status).toBe(404);
    expect((await getSlot(slug, randomDigest(), "offer")).status).toBe(404);
  });

  it("is written once: a second write is refused, before and after the read, and the first body stands", async () => {
    const { slug } = await freeTenant("pair");
    const digest = randomDigest();
    const first = randomBytes(100);
    expect((await putSlot(slug, digest, "hello", first)).status).toBe(201);
    const second = await putSlot(slug, digest, "hello", randomBytes(100));
    expect(second.status).toBe(409);
    expect((await second.json()).error).toBe("already-written");
    expect(await bytesOf(await getSlot(slug, digest, "hello"))).toEqual(first);
    expect((await putSlot(slug, digest, "hello", randomBytes(100))).status).toBe(409);
    expect((await putSlot(slug, digest, "grant", randomBytes(100))).status).toBe(201); // the other slots are their own
  });
});

describe("tenants", () => {
  it("hold only their own pairings: another workspace cannot read or block one", async () => {
    const a = await freeTenant("pair");
    const b = await freeTenant("pair");
    const digest = randomDigest();
    const offer = randomBytes(256);
    expect((await putSlot(a.slug, digest, "offer", offer)).status).toBe(201);
    expect((await getSlot(b.slug, digest, "offer")).status).toBe(404);
    expect((await putSlot(b.slug, digest, "offer", randomBytes(256))).status).toBe(201);
    expect(await bytesOf(await getSlot(a.slug, digest, "offer"))).toEqual(offer);
  });

  it("must exist: an unknown workspace is not found, and nothing is stored", async () => {
    const r = await putSlot("no-such-tenant-x", randomDigest(), "offer", randomBytes(8));
    expect(r.status).toBe(404);
  });
});

describe("a browser", () => {
  it("is answered with CORS from the UI's own origin", async () => {
    const { slug } = await freeTenant("pair");
    const digest = randomDigest();
    const put = await putSlot(slug, digest, "offer", randomBytes(16), { origin: UI_ORIGIN });
    expect(put.status).toBe(201);
    expect(put.headers.get("access-control-allow-origin")).toBe(UI_ORIGIN);
    const got = await getSlot(slug, digest, "offer", { origin: UI_ORIGIN });
    expect(got.status).toBe(200);
    expect(got.headers.get("access-control-allow-origin")).toBe(UI_ORIGIN);
    expect(got.headers.get("vary")).toBe("Origin");
  });

  it("gets a preflight for its PUT from the UI's origin", async () => {
    const { slug } = await freeTenant("pair");
    const r = await putSlot(slug, randomDigest(), "offer", undefined, { origin: UI_ORIGIN });
    expect(r.status).toBe(400); // a PUT with no body
    const pre = await SELF.fetch(pairUrl(slug, randomDigest(), "offer"), {
      method: "OPTIONS", headers: { origin: UI_ORIGIN, "access-control-request-method": "PUT", "access-control-request-headers": "content-type" },
    });
    expect(pre.status).toBe(204);
    expect(pre.headers.get("access-control-allow-origin")).toBe(UI_ORIGIN);
    expect(pre.headers.get("access-control-allow-methods")).toBe("GET, PUT");
  });

  it("is refused from any other page, and is given no CORS header", async () => {
    const { slug } = await freeTenant("pair");
    const digest = randomDigest();
    expect((await putSlot(slug, digest, "offer", randomBytes(16))).status).toBe(201);
    for (const origin of ["https://evil.example", "null", `https://${slug}.${config(env).controlHost}`]) {
      const r = await getSlot(slug, digest, "offer", { origin });
      expect(r.status, origin).toBe(403);
      expect(r.headers.get("access-control-allow-origin"), origin).toBeNull();
    }
    expect((await getSlot(slug, digest, "offer")).status).toBe(200); // the refusals took nothing
  });
});
