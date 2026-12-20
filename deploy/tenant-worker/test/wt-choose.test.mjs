/**
 * Which relay's WebTransport edge a member is given (control/wt/choose.mjs): a pure function of the
 * inventory, the TURN checks, the edges' heartbeats and a key. Nothing is mocked: there is no I/O.
 */
import { describe, expect, it } from "vitest";
import { chooseWebTransportRoute, EDGE_FRESH_SECONDS, loadDecile } from "../control/wt/choose.mjs";
import { FAILURES_TO_DROP } from "../control/turn/health.mjs";

const NOW = 1_800_000_000;
const relay = (id, extra = {}) => ({ id, webtransport: true, hasSecret: true, ...extra });
const beat = (id, extra = {}) => ({ server_id: id, active: 10, max: 1000, ready: 1, reported_at: NOW - 30, ...extra });
const failing = (id, failures = FAILURES_TO_DROP) => ({ server_id: id, failures, checked_at: NOW - 30 });
const choose = (over = {}) =>
  chooseWebTransportRoute({ servers: [relay("turn1")], turnReadings: [], edgeReadings: [beat("turn1")], nowS: NOW, key: "k", ...over });
const id = async (over) => (await choose(over))?.id ?? null;

describe("an eligible relay", () => {
  it("is chosen when it runs the edge, holds a secret, passes TURN and beats ready and fresh", async () => {
    expect(await id({})).toBe("turn1");
  });

  it("is chosen when its TURN check has failed once, or is unknown", async () => {
    expect(await id({ turnReadings: [failing("turn1", FAILURES_TO_DROP - 1)] })).toBe("turn1");
    expect(await id({ turnReadings: [] })).toBe("turn1");
  });
});

describe("a relay that is never chosen", () => {
  // Each pair: the case, then the same case with only the guarded fact changed back (the control).
  const cases = {
    "it does not run the edge": [{ servers: [relay("turn1", { webtransport: false })] }, { servers: [relay("turn1")] }],
    "this Worker lacks its secret": [{ servers: [relay("turn1", { hasSecret: false })] }, { servers: [relay("turn1")] }],
    "its TURN checks are failing": [{ turnReadings: [failing("turn1")] }, { turnReadings: [failing("turn1", 0)] }],
    "it has sent no heartbeat": [{ edgeReadings: [] }, { edgeReadings: [beat("turn1")] }],
    "its heartbeat is stale": [
      { edgeReadings: [beat("turn1", { reported_at: NOW - EDGE_FRESH_SECONDS - 1 })] },
      { edgeReadings: [beat("turn1", { reported_at: NOW - EDGE_FRESH_SECONDS })] },
    ],
    "it says it is not ready": [{ edgeReadings: [beat("turn1", { ready: 0 })] }, { edgeReadings: [beat("turn1", { ready: 1 })] }],
    "it is 90% full": [{ edgeReadings: [beat("turn1", { active: 900 })] }, { edgeReadings: [beat("turn1", { active: 899 })] }],
    "it reports no capacity": [{ edgeReadings: [beat("turn1", { max: 0, active: 0 })] }, { edgeReadings: [beat("turn1", { max: 1 , active: 0 })] }],
    "its heartbeat is from the future": [
      { edgeReadings: [beat("turn1", { reported_at: NOW + EDGE_FRESH_SECONDS + 1 })] },
      { edgeReadings: [beat("turn1", { reported_at: NOW + 60 })] },
    ],
  };
  for (const [name, [refused, control]] of Object.entries(cases)) {
    it(`when ${name}`, async () => {
      expect(await id(refused)).toBeNull();
      expect(await id(control)).toBe("turn1");
    });
  }

  it("so an empty or all-ineligible pool gives no route, never a fallback", async () => {
    expect(await id({ servers: [] })).toBeNull();
    expect(await id({ servers: [relay("turn1"), relay("turn2")], turnReadings: [failing("turn1"), failing("turn2")], edgeReadings: [beat("turn1"), beat("turn2")] })).toBeNull();
  });
});

describe("between eligible relays", () => {
  const two = { servers: [relay("turn1"), relay("turn2")] };

  it("the less loaded, by decile, wins", async () => {
    expect(await id({ ...two, edgeReadings: [beat("turn1", { active: 500 }), beat("turn2", { active: 100 })] })).toBe("turn2");
    expect(await id({ ...two, edgeReadings: [beat("turn1", { active: 100 }), beat("turn2", { active: 500 })] })).toBe("turn1");
  });

  it("within a decile, each key keeps its relay and keys spread over both", async () => {
    const readings = { ...two, edgeReadings: [beat("turn1", { active: 100 }), beat("turn2", { active: 150 })] };
    const picks = await Promise.all(Array.from({ length: 64 }, (_, i) => id({ ...readings, key: `member-${i}` })));
    expect(new Set(picks)).toEqual(new Set(["turn1", "turn2"]));
    for (let i = 0; i < 64; i += 1) expect(await id({ ...readings, key: `member-${i}` })).toBe(picks[i]);
  });

  it("an unhealthy one is skipped even when it is the less loaded", async () => {
    const readings = { ...two, edgeReadings: [beat("turn1", { active: 500 }), beat("turn2", { active: 0 })] };
    expect(await id({ ...readings, turnReadings: [failing("turn2")] })).toBe("turn1");
    expect(await id(readings)).toBe("turn2");
  });
});

describe("loadDecile", () => {
  it("is the tenth of capacity in use", () => {
    expect(loadDecile({ active: 0, max: 1000 })).toBe(0);
    expect(loadDecile({ active: 99, max: 1000 })).toBe(0);
    expect(loadDecile({ active: 100, max: 1000 })).toBe(1);
    expect(loadDecile({ active: 899, max: 1000 })).toBe(8);
  });
});
