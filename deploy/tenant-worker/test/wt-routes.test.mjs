/**
 * The route a member's agent is told (control/wt/routes.mjs). The readings are the store's rows
 * handed in (the class's I/O boundary); the inventory is the committed one with every edge turned
 * on, so these tests do not change as the rollout turns relays on one at a time.
 */
import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { config } from "../control/http.mjs";
import { routeJson, WtRoutes } from "../control/wt/routes.mjs";
import { inventory } from "../control/wt/inventory.mjs";

const NOW_S = 1_800_000_000;
const SECRETS = new Map([["turn1", "a5".repeat(32)], ["turn2", "b6".repeat(32)]]);
const INV = { ...inventory, servers: inventory.servers.map((s) => ({ ...s, webtransport: true })) };
const beat = (id, extra = {}) => ({ server_id: id, active: 10, max: 1000, ready: 1, reported_at: NOW_S - 20, ...extra });

function routes({ wtRoutes = true, secrets = SECRETS, controlHost = "work.avarok.net", slug = "acme", edge = [beat("turn1"), beat("turn2", { active: 600 })], inv = INV } = {}) {
  const io = { nowMs: () => NOW_S * 1000, turnReadings: async () => [], edgeReadings: async () => edge };
  return new WtRoutes({ wtRoutes, edgeSecrets: secrets, controlHost }, io, () => ({ tenantId: "t-1", slug }), inv);
}

describe("wtRoute", () => {
  it("names the chosen relay's edge, its session and probe URLs, and WebPKI trust", async () => {
    expect(await routes().route("alice")).toEqual({
      relay_id: "turn1",
      relay_host: "turn1.avarok.net",
      url: "https://turn1.wt.avarok.net/t/acme",
      probe_url: "https://turn1.wt.avarok.net/probe",
      trust: { kind: "webpki" },
      label: "Avarok relay 1",
      region: "US East",
      country: "US",
    });
  });

  it("is null while WT_ROUTES is off", async () => {
    expect(await routes({ wtRoutes: false }).route("alice")).toBeNull();
  });

  it("never names a relay whose inventory entry leaves the edge off, however lightly loaded", async () => {
    const only = (id) => ({ ...inventory, servers: inventory.servers.map((s) => ({ ...s, webtransport: s.id === id })) });
    const edge = [beat("turn1"), beat("turn2", { active: 600 })];
    expect((await routes({ inv: only("turn2"), edge }).route("alice"))?.relay_id).toBe("turn2");
    expect(await routes({ inv: only("none"), edge }).route("alice")).toBeNull();
  });

  it("is null for a tenant the edges do not relay to, or before its slug is known", async () => {
    expect(await routes({ controlHost: "staging.avarok.net" }).route("alice")).toBeNull();
    expect(await routes({ slug: null }).route("alice")).toBeNull();
  });

  it("is null when no edge relay's secret is held, or no heartbeat is fresh", async () => {
    expect(await routes({ secrets: new Map() }).route("alice")).toBeNull();
    expect(await routes({ edge: [beat("turn1", { reported_at: NOW_S - 3600 })] }).route("alice")).toBeNull();
  });

  it("moves to the other relay when the first stops beating", async () => {
    expect((await routes({ edge: [beat("turn2", { active: 600 })] }).route("alice")).relay_id).toBe("turn2");
  });
});

describe("routeJson", () => {
  it("carries exactly the fields the kernel's WebTransportRoute reads", () => {
    expect(Object.keys(routeJson(INV.servers[0], "acme", INV)).sort()).toEqual(["country", "label", "probe_url", "region", "relay_host", "relay_id", "trust", "url"]);
  });
});

describe("WT_ROUTES", () => {
  it("is on in the test configuration and required", () => {
    expect(config(env).wtRoutes).toBe(true);
    expect(() => config({ ...env, WT_ROUTES: undefined })).toThrow(/WT_ROUTES/);
    expect(() => config({ ...env, WT_ROUTES: "yes" })).toThrow(/WT_ROUTES/);
  });
});

describe("a deploy", () => {
  it("never requires or forbids an edge relay's secret: WebTransport is an upgrade, not a dependency", async () => {
    const { targetOf } = await import("../deploy-targets.mjs");
    for (const name of ["production", "staging"]) {
      const { requiredSecrets, forbiddenSecrets } = targetOf(name);
      expect([...requiredSecrets, ...forbiddenSecrets].filter((s) => s.startsWith("WT_"))).toEqual([]);
    }
  });
});
