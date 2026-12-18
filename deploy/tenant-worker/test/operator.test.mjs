/**
 * The operator dashboard's routes (control/operator.mjs) through the real verifier (server-wasm),
 * the real D1 nonce store and the real tenant objects. The requests are fixtures signed with a
 * test key at one fixed instant (test/fixtures/operator-requests.json, from
 * citadel-support-signature's operator_fixtures example), so the handler is called with that
 * instant as its clock; through the deployed route (SELF) they meet the real clock and are expired.
 *
 * The guard's promise is that every refusal is the answer an unknown `/api/*` path gets, and that
 * a refused request reads nothing: each case below checks both.
 */
import { env, SELF } from "cloudflare:test";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { ioFor } from "../control/dispatch.mjs";
import { config } from "../control/http.mjs";
import { operatorRoute, serveOperator } from "../control/operator.mjs";
import fixtures from "./fixtures/operator-requests.json";
import support from "./fixtures/support-requests.json";
import { freeTenant, ORIGIN } from "./helpers.mjs";

const NOW = fixtures.now_ms;

/** The handler at `at`, with spies on everything a refused request must not reach. */
function harness(at = NOW, cfg = config(env)) {
  const io = { ...ioFor(env), nowMs: () => at };
  const spies = {
    claim: vi.spyOn(io.support, "claimNonce"),
    snapshot: vi.spyOn(io.operator, "snapshotRows"),
    gate: vi.spyOn(io.operator, "claimFetch"),
    tenant: vi.fn(io.tenant),
  };
  io.tenant = spies.tenant;
  const ask = (route, body) =>
    serveOperator(io, cfg, new Request(`${ORIGIN}/api/operator/${route}`, { method: "POST", body }), operatorRoute("POST", ["operator", route]));
  return { ask, spies };
}

let notFound;
beforeAll(async () => {
  const r = await SELF.fetch(`${ORIGIN}/api/no-such-thing`, { method: "POST", body: "{}" });
  notFound = { status: r.status, text: await r.text() };
  expect(notFound.status).toBe(404);
});

async function expectNothingRevealed(response) {
  expect({ status: response.status, text: await response.text() }).toEqual(notFound);
}

function expectNothingRead(spies, { claimed = false } = {}) {
  if (!claimed) expect(spies.claim).not.toHaveBeenCalled();
  expect(spies.snapshot).not.toHaveBeenCalled();
  expect(spies.gate).not.toHaveBeenCalled();
  expect(spies.tenant).not.toHaveBeenCalled();
}

describe("refused exactly as a route that does not exist, reading nothing", () => {
  it.each([
    ["an empty body", ""],
    ["a body that is not a signed request", "{}"],
    ["a payload with no signature", JSON.stringify({ payload: JSON.parse(fixtures.requests.read_snapshot_4).payload })],
    ["a signature that is not hex", JSON.stringify({ ...JSON.parse(fixtures.requests.read_snapshot_4), signature: "zz" })],
  ])("unsigned: %s", async (_name, body) => {
    const { ask, spies } = harness();
    await expectNothingRevealed(await ask("snapshot", body));
    expectNothingRead(spies);
  });

  it.each([
    ["signed by a key that is not the operator's (support's fixture key)", "wrong_key"],
    ["a support request signed by the operator key", "support_domain_same_key"],
    ["an admin request signed by the operator key", "admin_domain_same_key"],
    ["a payload changed after signing", "tampered"],
    ["an action the format does not define", "unknown_action"],
    ["made for another control plane", "other_audience"],
    ["expired", "expired"],
  ])("%s", async (_name, fixture) => {
    const { ask, spies } = harness();
    await expectNothingRevealed(await ask("snapshot", fixtures.requests[fixture]));
    expectNothingRead(spies);
  });

  it("the support key's own valid request", async () => {
    const { ask, spies } = harness(support.now_ms);
    await expectNothingRevealed(await ask("snapshot", support.requests.list_grants));
    expectNothingRead(spies);
  });

  it("at its expiry, and served a millisecond before (the refusal claimed no nonce)", async () => {
    await expectNothingRevealed(await harness(NOW + fixtures.lifetime_ms).ask("snapshot", fixtures.requests.read_snapshot_3));
    expect((await harness(NOW + fixtures.lifetime_ms - 1).ask("snapshot", fixtures.requests.read_snapshot_3)).status).toBe(200);
  });

  it("a replayed nonce: served once, then nothing", async () => {
    expect((await harness().ask("snapshot", fixtures.requests.read_snapshot_2)).status).toBe(200);
    const { ask, spies } = harness();
    await expectNothingRevealed(await ask("snapshot", fixtures.requests.read_snapshot_2));
    expectNothingRead(spies, { claimed: true });
  });

  it("at the other route, without claiming its nonce", async () => {
    const { ask, spies } = harness();
    await expectNothingRevealed(await ask("snapshot", fixtures.requests.fetch_live_4));
    expectNothingRead(spies);
    await expectNothingRevealed(await harness().ask("fetch", fixtures.requests.read_snapshot_4));
  });

  it("a deployment with no operator key, even for a valid request", async () => {
    const { ask, spies } = harness(NOW, { ...config(env), operatorPublicKey: null });
    await expectNothingRevealed(await ask("snapshot", fixtures.requests.read_snapshot_4));
    expectNothingRead(spies);
  });

  it("a body past the limit", async () => {
    const { ask, spies } = harness();
    await expectNothingRevealed(await ask("snapshot", "x".repeat(12289)));
    expectNothingRead(spies);
  });

  it("through the deployed route, where the fixtures meet the real clock", async () => {
    for (const route of ["snapshot", "fetch"]) {
      const r = await SELF.fetch(`${ORIGIN}/api/operator/${route}`, { method: "POST", body: fixtures.requests.read_snapshot_1 });
      await expectNothingRevealed(r);
    }
    await expectNothingRevealed(await SELF.fetch(`${ORIGIN}/api/operator/snapshot`, { method: "GET" }));
  });
});

describe("a verified operator request", () => {
  it("reads the snapshot: counts by section, nothing else at the top", async () => {
    const r = await harness().ask("snapshot", fixtures.requests.read_snapshot_1);
    expect(r.status).toBe(200);
    expect(Object.keys(await r.json()).sort()).toEqual(
      ["accounts", "activity", "as_of_ms", "bug_reports", "generated_at_ms", "growth", "relay", "workspaces"],
    );
  });

  it("fetches live counts from each object, once a minute at most", async () => {
    const { slug } = await freeTenant("op-live");
    const first = await harness().ask("fetch", fixtures.requests.fetch_live_1);
    expect(first.status).toBe(200);
    const { live } = await first.json();
    expect(live.fetched_at_ms).toBe(NOW);
    const mine = live.workspaces.find((w) => w.workspace === slug);
    expect(Object.keys(mine).sort()).toEqual(["accounts", "active_seconds", "connections_now", "peak_connections", "reached", "running", "workspace"]);
    expect(mine).toMatchObject({ reached: true, connections_now: 0, accounts: 0 });

    const { ask, spies } = harness(NOW + 1_000);
    const limited = await ask("fetch", fixtures.requests.fetch_live_2);
    expect(limited.status).toBe(429);
    expect(await limited.json()).toEqual({ error: "rate-limited", retry_after_ms: 59_000 });
    expect(spies.tenant).not.toHaveBeenCalled();
  });
});
