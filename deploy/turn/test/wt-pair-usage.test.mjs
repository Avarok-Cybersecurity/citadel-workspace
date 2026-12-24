/**
 * The relay's pair usage report (server/wt-edge-ops.py): what each report adds, from the edge's
 * totals since it started, so the Worker counts every byte a pair relayed exactly once.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const script = new URL("../server/wt-edge-ops.py", import.meta.url).pathname;
const growth = (last, now) => JSON.parse(execFileSync("python3", [script, "growth"], { input: JSON.stringify({ last, now }), encoding: "utf8" }));
const A = "a".repeat(24);
const B = "b".repeat(24);

test("the first report carries everything the edge has counted", () => {
  assert.deepEqual(growth(null, { started: 100, tags: { [A]: 1200, [B]: 0 } }), { [A]: 1200 });
});

test("later reports carry only the growth, and nothing when there is none", () => {
  const last = { started: 100, tags: { [A]: 1200 } };
  assert.deepEqual(growth(last, { started: 100, tags: { [A]: 2000, [B]: 7 } }), { [A]: 800, [B]: 7 });
  assert.deepEqual(growth(last, { started: 100, tags: { [A]: 1200 } }), {});
});

test("an edge that started again is counted from zero, even below the last totals", () => {
  const last = { started: 100, tags: { [A]: 5000 } };
  assert.deepEqual(growth(last, { started: 200, tags: { [A]: 300 } }), { [A]: 300 });
});

test("the timer that runs the report keeps its state where the script looks for it", () => {
  const unit = readFileSync(new URL("../server/wt-status.service", import.meta.url), "utf8");
  assert.match(unit, /^StateDirectory=wt-edge-ops$/m);
  assert.match(readFileSync(script, "utf8"), /os\.environ\["STATE_DIRECTORY"\]|env\["STATE_DIRECTORY"\]/);
});
