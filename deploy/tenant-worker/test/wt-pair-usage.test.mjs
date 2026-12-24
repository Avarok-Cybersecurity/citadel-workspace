/**
 * Pair traffic is counted against the relay allowance (control/wt/pair-usage.mjs): an edge's signed
 * report lands in D1, a tenant's object adds up its own tags into its meter, and a Free workspace's
 * pairs use up its included relay. Real D1 (Miniflare); the reports are signed as the relay's
 * script signs them.
 */
import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { relayAllowed } from "../control/ice.mjs";
import { Meter, relayBytes } from "../control/meter.mjs";
import { entitlements, FREE_PLAN, METERING } from "../control/plans.mjs";
import { workspaceTag } from "../control/turn/pool.mjs";
import { pairBytesFor, receiveWtPairUsage, signPairUsage, WtPairUsageStore } from "../control/wt/pair-usage.mjs";
import { WtRoutes } from "../control/wt/routes.mjs";

const S1 = "c7".repeat(32);
const S2 = "d8".repeat(32);
const SECRETS = new Map([["edgea", S1], ["edgeb", S2]]);
const NOW = 1_800_000_000;
const DAY = Math.floor(NOW / 86400);
const PERIOD = { start: NOW - 86400, end: NOW + 30 * 86400 };
const store = new WtPairUsageStore(env.CONTROL_DB);
const io = { now: () => NOW, wtPairUsage: store };

async function post(report, { secret = S1, signature, body } = {}) {
  const text = body ?? JSON.stringify(report);
  const headers = { "content-type": "application/json", "x-citadel-wt-edge-signature": signature ?? (await signPairUsage(secret, text)) };
  return receiveWtPairUsage(io, SECRETS, new Request("https://work.avarok.net/api/wt-pair-usage", { method: "POST", headers, body: text }));
}

describe("a pair usage report", () => {
  it("signed by its edge is counted for the tenant whose tag it names, once however often it is sent", async () => {
    const tag = await workspaceTag(S1, "t-usage", DAY);
    const report = { server: "edgea", at: NOW - 60, tags: { [tag]: 1200 } };
    expect((await post(report)).status).toBe(200);
    expect((await post(report)).status).toBe(200);
    expect((await post({ ...report, at: NOW - 30, tags: { [tag]: 800 } })).status).toBe(200);
    expect(await pairBytesFor(store, SECRETS, "t-usage", PERIOD, NOW)).toBe(2000);
    expect(await pairBytesFor(store, SECRETS, "t-other", PERIOD, NOW)).toBe(0);
  });

  it("is refused, with one answer, from an unknown edge, under another edge's secret, or as a heartbeat", async () => {
    const report = { server: "edgea", at: NOW, tags: {} };
    const heartbeatSigned = await import("../control/wt/status.mjs").then((m) => m.signHeartbeat(S1, JSON.stringify(report)));
    for (const r of [await post({ ...report, server: "edgez" }), await post(report, { secret: S2 }), await post(report, { signature: heartbeatSigned })]) {
      expect(r.status).toBe(401);
    }
  });

  it("that is malformed or too old is refused", async () => {
    for (const body of ["[]", JSON.stringify({ server: "edgea", at: NOW, tags: { short: 1 } }), JSON.stringify({ server: "edgea", at: NOW, tags: { ["a".repeat(24)]: -1 } })]) {
      expect((await post(null, { body })).status).toBe(400);
    }
    expect((await post({ server: "edgea", at: NOW - 15 * 86400, tags: {} })).status).toBe(400);
  });
});

describe("a tenant's pairs", () => {
  it("use up a Free workspace's included relay, through its meter", async () => {
    const limits = entitlements({ ...FREE_PLAN, status: "active", grant_id: null, grant_unlimited: 0, trial_end: null, stripe_status: null });
    const included = limits.relay_gb_included * METERING.gb_bytes;
    const tag = await workspaceTag(S2, "t-free", DAY + 1);
    const routes = new WtRoutes({ wtRoutes: true, edgeSecrets: SECRETS, controlHost: "work.avarok.net" }, { pairUsage: store }, () => ({ tenantId: "t-free" }));
    const meter = new Meter(PERIOD, null, NOW * 1000);
    expect(relayAllowed(limits, relayBytes(await routes.metered(meter, NOW * 1000)))).toBe(true);

    expect((await post({ server: "edgeb", at: NOW - 10, tags: { [tag]: included } }, { secret: S2 })).status).toBe(200);
    const snapshot = await routes.metered(meter, NOW * 1000);
    expect(snapshot.wt_pair_bytes).toBe(included);
    expect(relayAllowed(limits, relayBytes(snapshot))).toBe(false);
  });
});
