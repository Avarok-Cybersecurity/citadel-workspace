// A path-owned suite (the agent's, ILM's) may be skipped only because the path plan says the change
// does not need it, and only that skip gets past the aggregate and Publish. The aggregate's own
// shell is run as validate.yml holds it, so these judge the step CI runs, not a copy of its rule.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PATH_OWNED, skippedAsNotNeeded, suitesNotNeeded } from './path-owned-suites.mjs';
import { runDisqualifier } from './publish-validation-decision.mjs';
import { ROOT } from './remap-paths.mjs';
import { readJobs } from './workflow-steps.mjs';

const VALIDATE = readFileSync(join(ROOT, '.github/workflows/validate.yml'), 'utf8');
const JOBS = new Map(readJobs(VALIDATE).map((job) => [job.id, job]));
const ALL = Object.keys(PATH_OWNED);
const OTHERS = ['sdk-suite', 'docs-engine-suite', 'docs-engine-bench'];
// What the full-tunnel test is built from is held in vpn-full-tunnel-is-required.test.mjs.
const VPN = 'vpn-full-tunnel';

test("each suite runs for what it tests: its own folder, and the folders that one is built from", () => {
  assert.deepEqual(suitesNotNeeded(['citadel-workspaces/src/App.tsx', 'docs/GATES.md']), ALL);
  assert.deepEqual(suitesNotNeeded(['citadel-internal-service/citadel-internal-service/src/lib.rs']), ['ilm-suite', ...OTHERS]);
  assert.deepEqual(suitesNotNeeded(['citadel-internal-service/intersession-layer-messaging/src/lib.rs']), OTHERS);
  assert.deepEqual(suitesNotNeeded(['citadel-internal-service/Cargo.lock']), OTHERS);
  assert.deepEqual(suitesNotNeeded(['citadel-protocol/citadel_wire/src/lib.rs']), ['ilm-suite', 'docs-engine-suite', 'docs-engine-bench']);
  assert.deepEqual(suitesNotNeeded(['citadel-protocol/citadel_io/src/lib.rs']), ['docs-engine-suite', 'docs-engine-bench']);
  assert.deepEqual(suitesNotNeeded(['citadel-docs/crates/cdoc-edit/src/lib.rs']), ['agent-suite', 'ilm-suite', 'sdk-suite', VPN]);
});

test('a change to how a suite runs needs it; a change to the plan, or one that cannot be read, needs all', () => {
  for (const path of ['.github/workflows/validate.yml', '.github/workflows/agent.yml', '.github/workflows/ilm.yml', '.github/actions/rust-toolchain/action.yml']) {
    assert.deepEqual(suitesNotNeeded(['README.md', path]).filter((id) => id !== VPN), OTHERS, path);
  }
  for (const path of ['.github/workflows/citadel-protocol.yml', '.github/workflows/citadel-docs-bench.yml', 'scripts/ci/workspace-is-folder.sh']) {
    assert.deepEqual(suitesNotNeeded([path]).filter((id) => OTHERS.includes(id)), [], path);
  }
  for (const path of ['scripts/fast-tier-plan.mjs', 'scripts/lib/path-owned-suites.mjs']) assert.deepEqual(suitesNotNeeded([path]), [], path);
  assert.deepEqual(suitesNotNeeded(null), []);
});

test("validate.yml's jobs are the ones this module names, gated on its answer and judged by the aggregate", () => {
  const aggregate = /^ {2}all-green:\n[\s\S]*?^ {4}runs-on:/m.exec(VALIDATE)[0];
  for (const [id, { name }] of Object.entries(PATH_OWNED)) {
    assert.equal(JOBS.get(id)?.name, name, id);
    assert.match(VALIDATE, new RegExp(`^  ${id}:\\n(?: {4}.*\\n)*? {4}if: \\$\\{\\{ !contains\\(fromJSON\\(needs\\.tier\\.outputs\\.not_needed\\), '${id}'\\) \\}\\}$`, 'm'));
    assert.match(aggregate, new RegExp(`^ {6}- ${id}$`, 'm'));
  }
});

/** The aggregate's verdict on these job results, from the step as validate.yml writes it. */
function verdict(results, env) {
  const step = JOBS.get('all-green').steps.find((s) => s.name === 'Every validation job succeeded');
  const needs = Object.fromEntries(Object.entries(results).map(([id, result]) => [id, { result }]));
  const run = spawnSync('bash', ['-c', step.run], { encoding: 'utf8', env: { PATH: process.env.PATH, RESULTS: JSON.stringify(needs), SKIPPABLE: '[]', FULL: 'true', ...env } });
  return { ok: run.status === 0, out: run.stdout + run.stderr };
}

test('the aggregate accepts a skip the plan recorded, in the queue as on a pull request', () => {
  const results = { 'unit-tests': 'success', ...Object.fromEntries(ALL.map((id) => [id, 'skipped'])) };
  for (const EVENT of ['merge_group', 'pull_request']) {
    const { ok, out } = verdict(results, { EVENT, NOT_NEEDED: JSON.stringify(ALL) });
    assert.ok(ok, out);
    assert.ok(out.includes(`not needed, decided by the path plan: ${JSON.stringify(ALL)}`), out);
  }
});

test('the aggregate refuses the same skip unrecorded, a failure the plan called unneeded, and any other skipped job', () => {
  const env = { EVENT: 'merge_group', NOT_NEEDED: '["ilm-suite"]' };
  assert.match(verdict({ 'agent-suite': 'skipped', 'ilm-suite': 'skipped' }, env).out, /did not pass::agent-suite=skipped/);
  assert.equal(verdict({ 'ilm-suite': 'failure' }, env).ok, false);
  assert.equal(verdict({ 'ilm-suite': 'cancelled' }, env).ok, false);
  assert.equal(verdict({ clippy: 'skipped', 'ilm-suite': 'skipped' }, env).ok, false);
});

const TREE = 'a'.repeat(40);
const SHA = 'b'.repeat(40);
const CANDIDATE = { id: 7, event: 'merge_group' };
const record = (not_needed) => ({ run_id: '7', event: 'merge_group', sha: SHA, tree: TREE, not_needed });
const jobs = (...extra) => [{ name: 'Validation passed', conclusion: 'success' }, ...extra];
const why = (rec, list) => runDisqualifier(CANDIDATE, rec, list, TREE, SHA);

test('Publish accepts the recorded skip of a path-owned suite', () => {
  assert.equal(why(record(['agent-suite']), jobs({ name: 'Agent suite', conclusion: 'skipped' })), null);
});

test('Publish refuses every other skip: unrecorded, recorded for another suite, or recorded for a job no path plan owns', () => {
  const skipped = jobs({ name: 'Agent suite', conclusion: 'skipped' });
  for (const rec of [record([]), record(undefined), record(['ilm-suite']), record(['Agent suite'])]) {
    assert.match(why(rec, skipped), /Agent suite=skipped/, JSON.stringify(rec.not_needed));
  }
  assert.match(why(record(['unit-tests', 'toString']), jobs({ name: 'unit-tests', conclusion: 'skipped' })), /unit-tests=skipped/);
});

test('Publish refuses a recorded suite that ran and did not pass', () => {
  assert.equal(skippedAsNotNeeded({ name: 'Agent suite', conclusion: 'failure' }, record(['agent-suite'])), false);
  assert.match(why(record(['agent-suite']), jobs({ name: 'Agent suite / Tests (windows-latest)', conclusion: 'cancelled' })), /cancelled/);
});

test('the run writes its record as JSON the gate reads back', () => {
  const step = JOBS.get('all-green').steps.find((s) => s.name === 'Record the tree this run validated');
  const dir = mkdtempSync(join(tmpdir(), 'validated-tree-'));
  try {
    const env = { PATH: process.env.PATH, RUNNER_TEMP: dir, GITHUB_REPOSITORY: 'o/r', GITHUB_SHA: SHA, GITHUB_EVENT_NAME: 'merge_group', GITHUB_RUN_ID: '7', NOT_NEEDED: '["agent-suite"]' };
    const run = spawnSync('bash', ['-c', `gh() { echo ${TREE}; }\n${step.run}`], { encoding: 'utf8', env });
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(JSON.parse(readFileSync(join(dir, 'validated/validated-tree.json'), 'utf8')), record(['agent-suite']));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
