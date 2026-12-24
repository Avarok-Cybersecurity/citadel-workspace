/**
 * Datagram pairs as a member's agent is given one (control/wt/pairs.mjs): which relay, behind the
 * relay allowance, limited per member, with a token the edge reads (pair-token.mjs). The readings
 * are rows handed in (the class's I/O boundary); the inventory is the committed one, every edge on.
 */
import { describe, expect, it } from "vitest";
import { WT } from "../../turn/limits.mjs";
import { inventory } from "../control/wt/inventory.mjs";
import { pairId } from "../control/wt/pair-token.mjs";
import { WtPairs } from "../control/wt/pairs.mjs";
import { workspaceTag } from "../control/turn/pool.mjs";

const NOW_S = 1_800_000_000;
const SECRETS = new Map([["turn1", "a5".repeat(32)], ["turn2", "b6".repeat(32)]]);
const INV = { ...inventory, servers: inventory.servers.map((s) => ({ ...s, webtransport: true })) };
const beat = (id, extra = {}) => ({ server_id: id, active: 10, max: 1000, ready: 1, reported_at: NOW_S - 20, pair_active: 10, pair_max: 400, ...extra });
const NONCE = "0123456789abcdef0123456789abcdef";
const ask = (extra = {}) => ({ member_id: "alice", first: "alice", second: "bob", seat: 0, nonce: NONCE, relay_id: null, ...extra });

function pairs({ enabled = true, allowed = true, edge = [beat("turn1"), beat("turn2", { pair_active: 300 })], secrets = SECRETS } = {}) {
  const io = { nowMs: () => NOW_S * 1000, turnReadings: async () => [], edgeReadings: async () => edge, relayAllowed: async () => allowed };
  return new WtPairs({ wtRoutes: enabled, edgeSecrets: secrets }, io, () => ({ tenantId: "t-1" }), INV);
}

/** The token's fields, as the edge reads them (deploy/wt-edge/src/pair_token.rs). */
function fields(url) {
  const token = url.split("/p/")[1];
  const b = Uint8Array.from(token.match(/../g), (h) => Number.parseInt(h, 16));
  const view = new DataView(b.buffer);
  const hex = (x) => Array.from(x, (y) => y.toString(16).padStart(2, "0")).join("");
  return { pair: hex(b.slice(1, 17)), side: b[17], expires: Number(view.getBigUint64(18)), tag: hex(b.slice(26, 38)), rate: view.getUint32(38) };
}

describe("a pair", () => {
  it("opens on the relay with the most room in its pair pool, with a short token for this seat", async () => {
    const got = await pairs().mint(ask());
    expect(got).toEqual({ relay_id: "turn1", url: expect.stringMatching(/^https:\/\/turn1\.wt\.avarok\.net\/p\/[0-9a-f]{148}$/), expires_at: NOW_S + WT.pairTokenSeconds, renew_by: NOW_S + WT.pairTokenSeconds - WT.pairRenewBeforeSeconds });
    const f = fields(got.url);
    const pair = await pairId({ edgeSecret: SECRETS.get("turn1"), tenantId: "t-1", first: "alice", second: "bob", nonce: NONCE });
    expect(f.pair).toBe(Array.from(pair, (y) => y.toString(16).padStart(2, "0")).join(""));
    expect(f).toMatchObject({ side: 0, expires: NOW_S + WT.pairTokenSeconds, rate: WT.pairBytesPerSecond });
    expect(f.tag).toBe(await workspaceTag(SECRETS.get("turn1"), "t-1", Math.floor((NOW_S + WT.pairTokenSeconds) / 86400)));
  });

  it("is the same pair for the other member, who names the opener's relay, in the other seat", async () => {
    const opened = fields((await pairs().mint(ask())).url);
    const joined = await pairs({ edge: [beat("turn1", { pair_active: 399 }), beat("turn2", { pair_active: 0 })] }).mint(ask({ member_id: "bob", seat: 1, relay_id: "turn1" }));
    expect(joined.relay_id).toBe("turn1");
    expect(fields(joined.url)).toMatchObject({ pair: opened.pair, side: 1 });
  });

  it("asked again is renewed: the same pair and seat, a fresh expiry", async () => {
    const first = fields((await pairs().mint(ask())).url);
    const again = await pairs({ edge: [beat("turn1", { pair_active: 400 })] }).mint(ask({ relay_id: "turn1" }));
    expect(fields(again.url)).toMatchObject({ pair: first.pair, side: 0 });
  });

  it("is never opened on a relay whose pair pool is nearly full or unknown, nor on a stale one", async () => {
    expect((await pairs({ edge: [beat("turn1", { pair_active: 360 }), beat("turn2", { pair_active: 359 })] }).mint(ask())).relay_id).toBe("turn2");
    for (const edge of [[beat("turn1", { pair_active: 360 })], [beat("turn1", { pair_active: null, pair_max: null })], [beat("turn1", { reported_at: NOW_S - 3600 })], [beat("turn1", { ready: 0 })]]) {
      expect(await pairs({ edge }).mint(ask())).toEqual({ unavailable: "no relay can hold a pair now" });
    }
  });

  it("names no relay it was not given, nor one without a fresh heartbeat or a secret", async () => {
    for (const [relay, opts] of [["turn9", {}], ["turn2", { edge: [beat("turn1")] }], ["turn2", { secrets: new Map([["turn1", SECRETS.get("turn1")]]) }]]) {
      expect(await pairs(opts).mint(ask({ relay_id: relay }))).toEqual({ unavailable: "no relay can hold a pair now" });
    }
  });

  it("is refused when the plan's relay is used up, or while pairs are off", async () => {
    expect(await pairs({ allowed: false }).mint(ask())).toEqual({ unavailable: expect.stringMatching(/relay/) });
    expect(await pairs({ enabled: false }).mint(ask())).toEqual({ unavailable: "this workspace offers no relay pairs" });
  });

  it("is limited per member, not per workspace", async () => {
    const p = pairs();
    for (let i = 0; i < 30; i += 1) expect((await p.mint(ask())).relay_id).toBe("turn1");
    expect(await p.mint(ask())).toEqual({ unavailable: "too many pair requests; try again in a minute" });
    expect((await p.mint(ask({ member_id: "bob", seat: 1 }))).relay_id).toBe("turn1");
  });

  it("refuses what the kernel never sends: a member out of its seat, itself, or a malformed nonce", async () => {
    for (const bad of [ask({ seat: 1 }), ask({ first: "alice", second: "alice" }), ask({ nonce: NONCE.toUpperCase() }), ask({ nonce: "00" }), ask({ seat: 2 })]) {
      await expect(pairs().mint(bad)).rejects.toThrow();
    }
  });
});
