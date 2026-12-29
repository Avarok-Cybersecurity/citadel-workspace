/**
 * The edges' heartbeats (control/wt/status.mjs): only a relay's own signature is taken, only a
 * fresh one, and a late one never overwrites a newer one. Real D1 (Miniflare); nothing mocked.
 */
import { env, SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { receiveEdgeStatus, signHeartbeat, STATUS_SIGNATURE_HEADER, WtEdgeHealthStore } from "../control/wt/status.mjs";

const S1 = "a5".repeat(32);
const S2 = "b6".repeat(32);
const SECRETS = new Map([["edgea", S1], ["edgeb", S2]]);
const NOW = 1_800_000_000;
const store = new WtEdgeHealthStore(env.CONTROL_DB);
const io = { now: () => NOW, wtEdgeHealth: store };

async function post(report, { secret = S1, signature, body } = {}) {
  const text = body ?? JSON.stringify(report);
  const headers = { "content-type": "application/json", [STATUS_SIGNATURE_HEADER]: signature ?? (await signHeartbeat(secret, text)) };
  return receiveEdgeStatus(io, SECRETS, new Request("https://work.avarok.net/api/wt-edge-status", { method: "POST", headers, body: text }));
}
const beat = (extra = {}) => ({ server: "edgea", at: NOW, active: 12, max: 1000, ready: true, ...extra });
const row = async (id) => (await store.readings()).find((r) => r.server_id === id);

describe("a heartbeat", () => {
  it("signed by its relay is kept", async () => {
    expect((await post(beat())).status).toBe(200);
    expect(await row("edgea")).toEqual({ server_id: "edgea", active: 12, max: 1000, ready: 1, reported_at: NOW, pair_active: null, pair_max: null });
  });

  it("keeps how full the pair pool is, when the relay says", async () => {
    expect((await post(beat({ at: NOW + 1, pair_active: 7, pair_max: 400 }))).status).toBe(200);
    expect(await row("edgea")).toMatchObject({ active: 12, pair_active: 7, pair_max: 400 });
    // A relay from before the pair pool says nothing of it: kept as unknown, never as empty.
    expect((await post(beat({ at: NOW + 2 }))).status).toBe(200);
    expect(await row("edgea")).toMatchObject({ pair_active: null, pair_max: null });
  });

  it("naming only half the pair pool, or not as counts, is refused", async () => {
    for (const extra of [{ pair_active: 1 }, { pair_max: 400 }, { pair_active: -1, pair_max: 400 }, { pair_active: 1, pair_max: "400" }]) {
      expect((await post(beat({ at: NOW + 3, ...extra }))).status).toBe(400);
    }
  });

  it("is refused, with one answer, from an unknown relay or under another relay's secret", async () => {
    const answers = [await post(beat({ server: "edgez" })), await post(beat({ server: "edgea", at: NOW - 1 }), { secret: S2 }), await post(beat(), { signature: "0".repeat(64) })];
    for (const r of answers) {
      expect(r.status).toBe(401);
      expect(await r.json()).toEqual({ error: "unauthorized", detail: "not signed by an edge relay" });
    }
    // The control: the same relay under its own secret is taken.
    expect((await post(beat({ server: "edgeb", at: NOW - 1 }), { secret: S2 })).status).toBe(200);
  });

  it("whose signature covers another body is refused", async () => {
    const signature = await signHeartbeat(S1, JSON.stringify(beat({ active: 1 })));
    expect((await post(beat({ active: 999 }), { signature })).status).toBe(401);
  });

  it("too far from now is refused, either way", async () => {
    expect((await post(beat({ at: NOW - 301 }))).status).toBe(400);
    expect((await post(beat({ at: NOW + 301 }))).status).toBe(400);
    expect((await post(beat({ server: "edgea", at: NOW - 300 }))).status).toBe(200);
  });

  it("that is malformed is refused before its signature is looked at", async () => {
    for (const body of ["not json", JSON.stringify({ ...beat(), ready: "yes" }), JSON.stringify({ ...beat(), active: -1 })]) {
      expect((await post(null, { body })).status).toBe(400);
    }
  });

  it("older than the one held does not replace it", async () => {
    expect((await post(beat({ server: "edgeb", at: NOW, active: 50 }), { secret: S2 })).status).toBe(200);
    expect((await post(beat({ server: "edgeb", at: NOW - 10, active: 5 }), { secret: S2 })).status).toBe(200);
    expect((await row("edgeb")).active).toBe(50);
  });
});

describe("the route", () => {
  it("is the control plane's, and refuses a relay this deployment holds no secret for", async () => {
    const text = JSON.stringify(beat({ at: Math.floor(Date.now() / 1000) }));
    const r = await SELF.fetch("https://work.avarok.net/api/wt-edge-status", {
      method: "POST",
      headers: { "content-type": "application/json", [STATUS_SIGNATURE_HEADER]: await signHeartbeat(S1, text) },
      body: text,
    });
    expect(r.status).toBe(401);
  });
});
