/**
 * Pairing tokens as the Worker mints them (control/wt/pair-token.mjs): byte for byte the edge's
 * vector (deploy/wt-edge/tests/fixtures/pair-token.json, which the edge's own tests verify), and
 * pair ids byte for byte an independent implementation's (test/fixtures/pair-id.json, Python).
 */
import { describe, expect, it } from "vitest";
import edge from "../../wt-edge/tests/fixtures/pair-token.json" with { type: "json" };
import ids from "./fixtures/pair-id.json" with { type: "json" };
import { mintPairToken, pairId } from "../control/wt/pair-token.mjs";

const bytes = (hex) => Uint8Array.from(hex.match(/../g), (h) => Number.parseInt(h, 16));
const hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
const fromFixture = (over = {}) => ({
  edgeSecret: edge.edge_secret,
  relayId: edge.relay_id,
  pair: bytes(edge.pair),
  side: edge.side,
  expires: edge.expires,
  tag: bytes(edge.tag),
  bytesPerSecond: edge.bytes_per_second,
  ...over,
});

describe("a pairing token", () => {
  it("is the edge's vector, byte for byte", async () => {
    expect(edge.version).toBe(1);
    expect(await mintPairToken(fromFixture())).toBe(edge.token);
  });

  it("changes with every field it covers, the relay's id included", async () => {
    const changed = [
      { relayId: "turn2" },
      { edgeSecret: edge.edge_secret.replace("0", "1") },
      { side: 0 },
      { expires: edge.expires + 1 },
      { bytesPerSecond: edge.bytes_per_second + 1 },
      { pair: bytes(edge.pair.replace("07", "08")) },
      { tag: bytes(edge.tag.replace("a1", "a2")) },
    ];
    const tokens = await Promise.all(changed.map((c) => mintPairToken(fromFixture(c))));
    expect(new Set([edge.token, ...tokens]).size).toBe(changed.length + 1);
  });

  it("refuses what the edge would refuse to read", async () => {
    for (const bad of [{ side: 2 }, { pair: new Uint8Array(15) }, { tag: new Uint8Array(13) }, { bytesPerSecond: 0 }, { bytesPerSecond: 2 ** 32 }, { expires: -1 }, { relayId: "Turn1" }]) {
      await expect(mintPairToken(fromFixture(bad))).rejects.toThrow();
    }
  });
});

describe("a pair id", () => {
  it("is the independent implementation's, non-ASCII member ids included", async () => {
    for (const c of ids.cases) {
      const got = await pairId({ edgeSecret: ids.edge_secret, tenantId: c.tenant_id, first: c.first, second: c.second, nonce: c.nonce });
      expect(hex(got)).toBe(c.pair);
    }
  });

  it("cannot be shifted between fields: a boundary moved is another pair", async () => {
    const base = { edgeSecret: ids.edge_secret, tenantId: "t", nonce: "0".repeat(32) };
    const a = await pairId({ ...base, first: "ab", second: "c" });
    const b = await pairId({ ...base, first: "a", second: "bc" });
    expect(hex(a)).not.toBe(hex(b));
  });
});
