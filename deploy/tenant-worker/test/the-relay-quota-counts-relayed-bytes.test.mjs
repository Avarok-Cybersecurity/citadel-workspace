/**
 * The relay quota counts what was relayed, never a tenant's own traffic with its server. Found on
 * production 2026-12-23: both tenants were Free; the busy one had sent 19.6 GB into its object in
 * December, of which the node relayed 0.24 GB between peers. The quota added up `bytes_in`, so
 * every `GetIceServers` was refused as "this workspace's plan has used its included relay": no
 * member was ever given turn1, turn2 or Cloudflare's relay, while the every-minute check (its own
 * credentials, not a mint) stayed green.
 *
 * Production-shaped: the minter is built by `turnConfig` from production's wrangler.toml vars
 * (TURN_POOL lists turn1 and turn2), and the tenant's answer is the object's own
 * (worker.mjs: the plan's entitlements, `relayBytes` of the meter's snapshot). Nothing is
 * doubled: with two servers known to work, Cloudflare is never asked.
 */
import { describe, expect, it } from "vitest";
import { turnConfig } from "../control/http.mjs";
import { IceMinter, UNAVAILABLE } from "../control/ice.mjs";
import { Meter, relayBytes } from "../control/meter.mjs";
import { entitlements, FREE_PLAN, METERING } from "../control/plans.mjs";
import { productionEnv } from "./helpers.mjs";

const NOW_MS = Date.UTC(2026, 11, 23, 22, 0, 0);
const DECEMBER = { start: Date.UTC(2026, 11, 1) / 1000, end: Date.UTC(2027, 0, 1) / 1000, fallback: true };
const FREE = entitlements({ ...FREE_PLAN, status: "active", grant_id: null, grant_unlimited: 0, trial_end: null, stripe_status: null });
/** Production's busy tenant, as D1's tenant_usage held its December period on 2026-12-23. */
const MEASURED = { bytes_in: 19_640_096_945, frames_in: 13_417_926, relayed_p2p_bytes: 240_757_756, group_fanout_bytes: 392_326, turn_bytes: 0, app_egress_bytes: 0, app_relay_ihttp_bytes: 0, wt_pair_bytes: 0 };

function minterFor(saved) {
  const env = productionEnv({ TURN_SECRET_TURN1: "a".repeat(64), TURN_SECRET_TURN2: "b".repeat(64), TURN_KEY_ID: "key", TURN_KEY_API_TOKEN: "token" });
  const meter = new Meter(DECEMBER, saved, NOW_MS);
  const readings = async () => ["turn1", "turn2"].map((server_id) => ({ server_id, failures: 0, checked_at: NOW_MS / 1000 }));
  const refuseFetch = async () => { throw new Error("Cloudflare must not be asked while two of our servers work"); };
  return new IceMinter(turnConfig(env), { fetch: refuseFetch, nowMs: () => NOW_MS, readings }, () => ({ tenantId: "tenant-busy", limits: FREE, bytesIn: relayBytes(meter.snapshot(NOW_MS)) }));
}

describe("the relay quota", () => {
  it("production's busy Free workspace, which relayed 0.24 GB, is given turn1 and turn2", async () => {
    const answer = await minterFor(MEASURED).mint("owner");
    expect(answer.unavailable).toBeUndefined();
    const hosts = new Set(answer.ice_servers.flatMap((s) => s.urls).map((u) => u.split(":")[1]));
    expect(hosts).toEqual(new Set(["turn1.avarok.net", "turn2.avarok.net"]));
  });

  it("a Free workspace that relayed its included 2 GB through its server is still refused", async () => {
    const used = FREE.relay_gb_included * METERING.gb_bytes;
    expect(await minterFor({ ...MEASURED, relayed_p2p_bytes: used }).mint("owner")).toEqual({ unavailable: UNAVAILABLE.relayUsed });
  });

  it("counts relayed, fanned-out, app-relayed, TURN, app-egress and datagram-pair bytes, and not the tenant's own inbound bytes", () => {
    const period = { bytes_in: 50e9, relayed_p2p_bytes: 1, group_fanout_bytes: 2, app_relay_ihttp_bytes: 4, turn_bytes: 8, app_egress_bytes: 16, wt_pair_bytes: 32 };
    expect(relayBytes(period)).toBe(63);
  });
});
