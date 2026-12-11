/**
 * The bounds of the drop box every workspace shares (control/pairing-shard.mjs): it is split by the
 * digest's first byte, one client network holds few of a shard's places, what it keeps is gone in
 * ten minutes by its own alarm, and a tenant's box neither counts nor keeps addresses.
 */
import { env, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { dispatch } from "../control/dispatch.mjs";
import { networkOf } from "../control/pairing-routes.mjs";
import { PairingDropBox, PAIRING_TTL_MS, SHARD_BOX, TENANT_BOX } from "../control/pairing-dropbox.mjs";
import { production, productionEnv } from "./helpers.mjs";
import { randomBytes, randomDigest } from "./pairing-helpers.mjs";

const UI = production().vars.PUBLIC_ORIGIN;
const digestIn = (shard) => shard + randomDigest().slice(2);
const shardObject = (name) => env.PAIRING_SHARD.get(env.PAIRING_SHARD.idFromName(name));
const put = (digest, address, slot = "offer") => dispatch(new Request(`${UI}/pair/v1/${digest}/${slot}`, {
  method: "PUT", body: randomBytes(64), headers: { origin: UI, "cf-connecting-ip": address },
}), productionEnv());

describe("the shared drop box", () => {
  it("is split by the digest's first byte", async () => {
    const [a, b] = [digestIn("a1"), digestIn("a2")];
    expect((await put(a, "192.0.2.1")).status).toBe(201);
    expect((await put(b, "192.0.2.1")).status).toBe(201);
    for (const [shard, digest] of [["a1", a], ["a2", b]]) {
      await runInDurableObject(shardObject(shard), (shardInstance) => expect([...shardInstance.box.index.keys()]).toEqual([digest]));
    }
  });

  it("gives one client network few places in a shard, whatever address in it is used, and leaves the rest to others", async () => {
    for (let i = 0; i < SHARD_BOX.perAddress; i += 1) {
      expect((await put(digestIn("b1"), `2001:db8:7:${i}::${i}`)).status, `pairing ${i}`).toBe(201);
    }
    const refused = await put(digestIn("b1"), "2001:db8:7:ffff::1");
    expect(refused.status).toBe(429);
    expect((await refused.json()).error).toBe("pairing-busy");
    expect((await put(digestIn("b2"), "2001:db8:7:ffff::1")).status).toBe(201); // another shard
    expect((await put(digestIn("b1"), "2001:db8:8::1")).status).toBe(201); // another network
  });

  it("serves a thousand people behind one carrier address in the same ten minutes, each device polling", async () => {
    // Digests spread as hashes do: fixed here, so the spread is the same at every run.
    const shards = new Map();
    for (let i = 0; i < 1000; i += 1) {
      const digest = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`person ${i}`)))].map((b) => b.toString(16).padStart(2, "0")).join("");
      shards.set(digest.slice(0, 2), [...(shards.get(digest.slice(0, 2)) ?? []), digest]);
    }
    const [busiest] = [...shards.values()].sort((a, b) => b.length - a.length);
    expect(busiest.length).toBeGreaterThan(8);
    await runInDurableObject(shardObject("b5"), async (_shard, state) => {
      const box = new PairingDropBox(state.storage, SHARD_BOX);
      const ask = (method, digest, slot) => box.serve({ method, digest, slot, body: randomBytes(8), address: "carrier" }, 1000);
      for (const digest of busiest) expect((await ask("PUT", digest, "offer")).status).toBe(201);
      // Half of them compare their codes in the same minute, both devices looking every two seconds.
      for (let look = 0; look < 30; look += 1) {
        for (const digest of busiest.slice(0, Math.ceil(busiest.length / 2))) expect((await ask("GET", digest, "hello")).status, `look ${look}`).toBe(404);
      }
    });
  });

  it("lets both devices finish a pairing begun before its network's places ran out", async () => {
    const digest = digestIn("b3");
    expect((await put(digest, "192.0.2.9")).status).toBe(201);
    for (let i = 1; i < SHARD_BOX.perAddress; i += 1) await put(digestIn("b3"), "192.0.2.9");
    expect((await put(digestIn("b3"), "192.0.2.9")).status).toBe(429);
    for (const slot of ["hello", "grant", "done"]) expect((await put(digest, "192.0.2.9", slot)).status, slot).toBe(201);
  });

  it("refuses a new pairing past the shard's own cap, and takes one again once they expire", async () => {
    await runInDurableObject(shardObject("b4"), async (_shard, state) => {
      const box = new PairingDropBox(state.storage, SHARD_BOX);
      const ask = (address, now) => box.serve({ method: "PUT", digest: randomDigest(), slot: "offer", body: randomBytes(8), address }, now);
      for (let i = 0; i < SHARD_BOX.live; i += 1) expect((await ask(`n${i}`, 1000)).status).toBe(201);
      expect(await ask("another", 1000)).toMatchObject({ status: 429, error: "pairing-busy" });
      await box.purgeIfDue(1000 + PAIRING_TTL_MS);
      expect((await ask("another", 1000 + PAIRING_TTL_MS)).status).toBe(201);
    });
  });

  it("forgets everything, the address with it, at its own alarm ten minutes on, and logs neither", async () => {
    const logged = vi.spyOn(console, "log");
    const digest = digestIn("c1");
    const before = Date.now();
    expect((await put(digest, "192.0.2.77")).status).toBe(201);
    await runInDurableObject(shardObject("c1"), async (shard, state) => {
      const entry = shard.box.index.get(digest);
      expect(entry.from).toBe("192.0.2.77");
      expect(await state.storage.getAlarm()).toBe(entry.expires_ms);
      expect(entry.expires_ms - before).toBeLessThanOrEqual(PAIRING_TTL_MS + 5000);
      shard.box.index.set(digest, { ...entry, expires_ms: Date.now() - 1 });
    });
    expect(await runDurableObjectAlarm(shardObject("c1"))).toBe(true);
    await runInDurableObject(shardObject("c1"), async (_shard, state) => {
      expect(Object.fromEntries(await state.storage.list())).toEqual({ "pair:index": {} });
      expect(await state.storage.getAlarm()).toBeNull();
    });
    const said = logged.mock.calls.flat().join("\n");
    expect(said).toContain("expired pairing");
    expect(said).not.toContain(digest);
    expect(said).not.toContain("192.0.2.77");
    logged.mockRestore();
  });

  it("keeps a pairing across an eviction: the shard reads it back from storage", async () => {
    const digest = digestIn("c2");
    expect((await put(digest, "192.0.2.5")).status).toBe(201);
    await runInDurableObject(shardObject("c2"), async (_shard, state) => {
      const reloaded = new PairingDropBox(state.storage, SHARD_BOX);
      await reloaded.load();
      expect((await reloaded.serve({ method: "GET", digest, slot: "offer", address: "x" }, Date.now())).status).toBe(200);
    });
  });
});

describe("a tenant's own drop box", () => {
  it("keeps no address: an office pairs many devices behind one", async () => {
    await runInDurableObject(shardObject("d1"), async (_shard, state) => {
      const box = new PairingDropBox(state.storage, TENANT_BOX);
      for (let i = 0; i < 20; i += 1) {
        expect((await box.serve({ method: "PUT", digest: randomDigest(), slot: "offer", body: randomBytes(8), address: "office" }, 1000)).status).toBe(201);
      }
      expect(JSON.stringify(await state.storage.get("pair:index"))).not.toContain("office");
    });
  });
});

describe("a client's network", () => {
  it("is an IPv4 address, or an IPv6 /48 however it is written", () => {
    expect(networkOf("203.0.113.7")).toBe("203.0.113.7");
    for (const same of ["2001:db8:7::1", "2001:0db8:0007:ffff:1:2:3:4", "2001:DB8:7:1::"]) expect(networkOf(same), same).toBe("2001:db8:7");
    expect(networkOf("2001:db8::1")).toBe("2001:db8:0");
    expect(networkOf("::1")).toBe("0:0:0");
  });
});
