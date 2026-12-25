/** The record: what is believed, which environment is up, and when the unattended delete is due. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { D1, DUE_HOURS, hostOf, labelOf, LIMIT_HOURS } from "../names.mjs";
import { githubRecord, isDue, liveEnvironment } from "../record.mjs";

const env = "0123456789ab", at = "2026-12-28T04:00:00Z";
const up = { env, kind: "environment", name: hostOf(labelOf(env)), id: null, state: "made", at };
const db = (state, id) => ({ env, kind: "d1", name: D1, id, state, at });

test("an environment is up until it is noted gone, and each thing is at its last note", () => {
  assert.equal(liveEnvironment([]), null);
  assert.deepEqual(liveEnvironment([up, db("intended", null), db("made", "a")]).items, [{ kind: "d1", name: D1, id: "a", state: "made" }]);
  assert.equal(liveEnvironment([up, db("made", "a"), { ...up, state: "gone" }]), null);
  const second = "ba9876543210";
  const other = { ...up, env: second, name: hostOf(labelOf(second)) };
  assert.equal(liveEnvironment([up, { ...up, state: "gone" }, other]).env, second);
  assert.throws(() => liveEnvironment([up, other]), /2 proof environments are up at once/);
});

test("nothing is due without a record; one is due at its age, or when its age cannot be read", () => {
  const live = liveEnvironment([up]);
  const after = (h) => Date.parse(at) + h * 3600_000;
  assert.equal(isDue(null, after(1000), DUE_HOURS), false);
  assert.equal(isDue(live, after(DUE_HOURS) - 1, DUE_HOURS), false);
  assert.equal(isDue(live, after(DUE_HOURS), DUE_HOURS), true);
  assert.equal(isDue({ ...live, since: "?" }, after(0), DUE_HOURS), true);
  assert.ok(DUE_HOURS < LIMIT_HOURS);
});

test("only what a workflow's own token wrote is believed, oldest first, over every page", async () => {
  const row = (id, payload, login = "github-actions[bot]") => ({ id, environment: "vpn-proof-record", creator: { login }, payload, created_at: at });
  const { at: _, ...upEntry } = up;
  const many = Array.from({ length: 100 }, (_, i) => row(200 + i, { env, kind: "d1", name: D1, id: "a", state: "made" }));
  const pages = [many, [row(3, upEntry), row(4, { ...upEntry, env: "f".repeat(12) }, "someone"), { ...row(5, upEntry), environment: "staging" }]];
  const read = await githubRecord(async (method, path) => pages[Number(/&page=(\d+)/.exec(path)[1]) - 1], "sha").read();
  assert.equal(read.length, 101, "neither another writer's nor another environment's");
  assert.equal(read[0].kind, "environment");
});

const workflow = readFileSync(new URL("../../../.github/workflows/vpn-proof-env.yml", import.meta.url), "utf8");
const job = (name) => new RegExp(`^  ${name}:\\n(?:(?:    .*)?\\n)+`, "m").exec(workflow)[0];

test("the workflow loads Cloudflare's token only where something is sent, and only when it should be", () => {
  const holders = [...workflow.matchAll(/^  ([a-z]+):\n(?=    )/gm)].map((m) => m[1]).filter((n) => n !== "inputs" && workflow.includes(`  ${n}:\n`) && job(n).includes("CITADEL_CF_DEPLOY_TOKEN"));
  assert.deepEqual(holders, ["dispatched", "overdue"]);
  assert.match(job("overdue"), /if: needs\.due\.outputs\.due == 'yes'/);
  assert.match(job("due"), /if: github\.event_name == 'schedule'/);
  assert.doesNotMatch(job("due"), /secrets\./);
  assert.match(job("dispatched"), /if: github\.event_name == 'workflow_dispatch' && github\.ref == 'refs\/heads\/feat\/vpn'/);
  assert.match(workflow, /^      send:\n(?:        .*\n)*        default: false\n/m);
  assert.doesNotMatch(workflow, /^  (push|pull_request|workflow_run|pull_request_target):/m);
  assert.match(workflow, /^permissions: \{\}$/m);
});

test("the unattended delete runs, really deletes, only if still due, and waits for nobody's approval", () => {
  assert.match(workflow, /^  schedule:\n    - cron: '\d+ \* \* \* \*'$/m);
  assert.match(job("overdue"), /cli\.mjs delete --target vpn-proof --send --if-due$/m);
  assert.doesNotMatch(job("overdue"), /^    environment:/m);
  assert.match(job("overdue"), /tests\n(?: +#.*\n)* +continue-on-error: true\n +run: node --test/);
  assert.doesNotMatch(job("dispatched"), /continue-on-error/);
  assert.match(workflow, new RegExp(`up for ${DUE_HOURS} hours`));
  assert.match(workflow, new RegExp(`deletes it from ${DUE_HOURS} hours on`));
});

test("a create and a delete never run at once, and neither is cancelled halfway", () => {
  for (const name of ["dispatched", "overdue"]) assert.match(job(name), /^    concurrency:\n      group: vpn-proof-env\n      cancel-in-progress: false$/m, name);
  assert.equal(workflow.match(/concurrency:/g).length, 2);
});

test("a failure of either unattended job opens an issue, and only jobs that need it may write one", () => {
  for (const name of ["due", "overdue"]) {
    assert.match(job(name), /if: \$\{\{ failure\(\) \|\| cancelled\(\) \}\}\n(?: +.*\n){2} +run: deploy\/turn\/alert\.sh failing /, name);
    assert.match(job(name), /^      issues: write$/m);
  }
  assert.match(job("dispatched"), /^      issues: write$/m, "create opens the tracking issue and delete closes it");
  assert.doesNotMatch(job("refused"), /permissions/);
});
