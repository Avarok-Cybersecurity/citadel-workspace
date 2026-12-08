import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { decide, flyTomlFacts } from "./wt-edge-scale-policy.mjs";

const HOUR = 3_600_000;
const NOW = 1_000 * HOUR;
const policy = {
  candidate_regions: ["fra", "sin"],
  max_regions: 3,
  window_hours: 24,
  add_when_rtt_ms_above: 120,
  add_when_samples_at_least: 20,
  remove_when_sessions_below: 1,
  capacity_warn_fraction: 0.8,
};
const run = (machines, load = {}, overrides = {}) =>
  decide({ policy: { ...policy, ...overrides }, primary: "iad", maxSessions: 1000, machines, load, now: NOW });
const old = (id, region) => ({ id, region, createdAt: NOW - 48 * HOUR });
const quiet = { relayed: 0, rttMs: null, samples: 0, peakActive: 0 };

test("a quiet primary alone is left alone", () => {
  assert.deepEqual(run([old("a", "iad")], { iad: quiet }), { actions: [], warnings: [] });
});

test("a second machine in a region is removed, the newer one", () => {
  const { actions } = run([old("a", "iad"), { id: "b", region: "iad", createdAt: NOW - HOUR }]);
  assert.deepEqual(actions.map((a) => [a.kind, a.id]), [["remove", "b"]]);
});

test("a missing primary is added back", () => {
  assert.deepEqual(run([]).actions.map((a) => [a.kind, a.region]), [["add", "iad"]]);
});

test("far clients add the next candidate region, one per run", () => {
  const load = { iad: { relayed: 50, rttMs: 180, samples: 50, peakActive: 10 } };
  assert.deepEqual(run([old("a", "iad")], load).actions.map((a) => [a.kind, a.region]), [["add", "fra"]]);
  const both = run([old("a", "iad"), old("b", "fra")], { ...load, fra: { relayed: 9, rttMs: 30, samples: 9, peakActive: 1 } });
  assert.deepEqual(both.actions.map((a) => [a.kind, a.region]), [["add", "sin"]]);
});

test("too few samples, or near clients, add nothing", () => {
  assert.deepEqual(run([old("a", "iad")], { iad: { relayed: 5, rttMs: 300, samples: 5, peakActive: 1 } }).actions, []);
  assert.deepEqual(run([old("a", "iad")], { iad: { relayed: 50, rttMs: 40, samples: 50, peakActive: 1 } }).actions, []);
});

test("max_regions bounds the spend and says so", () => {
  const load = { iad: { relayed: 50, rttMs: 180, samples: 50, peakActive: 10 } };
  const capped = run([old("a", "iad")], load, { max_regions: 1 });
  assert.deepEqual(capped.actions, []);
  assert.match(capped.warnings[0], /max_regions \(1\)/);
});

test("an unused non-primary region is removed after a whole window, never the primary", () => {
  const unused = run([old("a", "iad"), old("b", "fra")], { iad: quiet, fra: quiet });
  assert.deepEqual(unused.actions.map((a) => [a.kind, a.id]), [["remove", "b"]]);
  const young = run([old("a", "iad"), { id: "b", region: "fra", createdAt: NOW - HOUR }], { iad: quiet, fra: quiet });
  assert.deepEqual(young.actions, []);
});

test("a region near its session cap is warned about, not resized", () => {
  const { actions, warnings } = run([old("a", "iad")], { iad: { relayed: 900, rttMs: 30, samples: 900, peakActive: 850 } });
  assert.deepEqual(actions, []);
  assert.match(warnings[0], /iad peaked at 850 of 1000/);
});

test("fly.toml is read for the app, primary region and session cap", () => {
  const facts = flyTomlFacts(readFileSync(new URL("../../deploy/wt-edge/fly.toml", import.meta.url), "utf8"));
  assert.deepEqual(facts, { app: "citadel-wt-edge", primary: "iad", maxSessions: 1000 });
  assert.throws(() => flyTomlFacts("app = \"x\""), /primary_region/);
});
