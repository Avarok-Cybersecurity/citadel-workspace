/**
 * Gates G1, G2, G3 and G5 (scripts/lib/portolan-gates.mjs): no new vendor code outside its
 * adapters, no deployment value written in code, and every port, profile and rendered file valid
 * and current, with deploy/contract assembled from the renders. Today's leaks are recorded in
 * deploy/ports/baseline.json, which may only shrink.
 *
 *   node scripts/check-ports-and-profiles.mjs
 *
 * To fix a G1-G3 finding, move the code into the adapter or read the value from the profile.
 * After removing a leak, shrink the baseline: `portolan baseline` (it refuses to grow it).
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { portolanBinary, runPortolan } from "./lib/portolan-binary.mjs";
import { describe, judge } from "./lib/portolan-gates.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const bin = portolanBinary(ROOT);
const run = runPortolan(bin, ["check", "--root", ROOT, "--format", "json"], ROOT);
let report;
try {
  report = JSON.parse(run.stdout);
} catch {
  console.error(`FAIL: portolan check did not report (exit ${run.status}):\n${run.stdout}${run.stderr}`);
  process.exit(1);
}
const baseline = JSON.parse(readFileSync(join(ROOT, "deploy/ports/baseline.json"), "utf8"));
const verdict = judge(report, baseline);
if (verdict.ok !== (run.status === 0)) {
  console.error(`FAIL: portolan exited ${run.status} but reported ${report.errors} errors`);
  process.exit(1);
}
const { CONTRACT } = await import("../deploy/contract/contract.mjs");
const environments = Object.keys(CONTRACT.environments);

for (const g of verdict.gates) {
  const state = g.failures.length ? `FAIL, ${g.failures.length} new` : "ok";
  console.log(`${g.id} ${g.what}: ${state} (${g.baselined} baselined)`);
  for (const d of g.failures) console.log(`  ${describe(d)}`);
}
if (!verdict.ok) process.exit(1);
console.log(`ports and profiles: ${verdict.ports} ports, ${verdict.adapters} adapters, ${verdict.profiles} profiles, ${verdict.sources} sources scanned; deploy/contract environments ${environments.join(", ")} derived from their profiles`);
