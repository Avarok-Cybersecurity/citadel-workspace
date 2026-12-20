/**
 * The gate's reading of a portolan report, on reports written by hand: which gate a finding
 * belongs to, what the baseline still accepts, and that a summary it cannot read fails loudly.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { gateOf, judge } from "./portolan-gates.mjs";

const SUMMARY = "7 .ports files, 20 ports, 43 adapters, 25 operations, 4 profiles, 6576 sources checked";
const finding = (code, file) => ({ code, message: "m", hint: null, primary: { file, line: 1 }, related: [], severity: "error" });

test("each code and file belongs to exactly the gate that owns it", () => {
  assert.equal(gateOf("P0401", "citadel-workspace-server-kernel/src/kernel/sign_in/admission.rs"), "G1");
  assert.equal(gateOf("P0401", "deploy/tenant-worker/worker.mjs"), "G2");
  assert.equal(gateOf("P0401", "citadel-workspaces/src/lib/x.tsx"), "G2");
  assert.equal(gateOf("P0402", "citadel-workspaces/src/lib/passkey/rp-id.ts"), "G3");
  for (const code of ["P0311", "P0501", "P0404", "P0101"]) assert.equal(gateOf(code, "portolan.toml"), "G5");
});

test("failures are counted per gate and baselined findings per gate, and any failure fails the run", () => {
  const report = { summary: SUMMARY, errors: 2, diagnostics: [finding("P0402", "a.ts"), finding("P0501", "portolan.toml")] };
  const baseline = { version: 1, entries: [{ code: "P0401", file: "k.rs", value: "v", count: 3 }, { code: "P0401", file: "u.ts", value: "v", count: 2 }] };
  const v = judge(report, baseline);
  assert.equal(v.ok, false);
  assert.deepEqual(v.gates.map((g) => [g.id, g.failures.length, g.baselined]), [["G1", 0, 3], ["G2", 0, 2], ["G3", 1, 0], ["G5", 1, 0]]);
  assert.equal(v.sources, 6576);
  assert.equal(judge({ ...report, diagnostics: [] }, baseline).ok, true);
});

test("a summary the gate cannot read fails instead of reporting zero", () => {
  assert.throws(() => judge({ summary: "nothing checked", errors: 0, diagnostics: [] }, { entries: [] }), /not one this gate reads/);
});
