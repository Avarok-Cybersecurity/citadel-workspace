// The agent release check ("The agent's version moves with the agent") has a tier: it was skipped
// as "needs the run's token" in one quiet line, and #352 changed the agent under agent-v0.15.9
// without a bump, red only in CI (job 145515141881). It needs nothing but the pusher's `gh`
// sign-in, so pre-push runs it, behind the wrapper, whenever the agent or its workspace changes.
// Read from the real validate.yml.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { derivedHookChecks } from './preflight-derived.mjs';
import { selectChecks } from './change-tiers.mjs';
import { ROOT } from './remap-paths.mjs';

const { checks, skipped } = derivedHookChecks(ROOT);
const isAgentRelease = (c) => c.key === 'scripts/agent-release-state.mjs';
const selects = (tier, paths) => selectChecks(checks, tier, paths, []).some(isAgentRelease);

test('the agent release check is derived, run behind the sign-in wrapper, and not skipped', () => {
  const found = checks.filter(isAgentRelease);
  assert.equal(found.length, 1);
  assert.deepEqual([found[0].cmd, ...found[0].args], ['node', 'scripts/with-github-sign-in.mjs', 'node', 'scripts/agent-release-state.mjs', '--pr']);
  assert.equal(found[0].env.GH_TOKEN, undefined, "the run's token expression is not copied as a value");
  assert.deepEqual(skipped.filter(([name]) => name.includes('agent release') || name.includes('agent-release-state')), []);
});

test("pre-push runs it when the agent's workspace, ILM, the SDK or the agent crate changes", () => {
  assert.ok(selects('pre-push', ['citadel-internal-service/citadel-internal-service/src/lib.rs']), 'the agent workspace');
  assert.ok(selects('pre-push', ['citadel-internal-service/intersession-layer-messaging/src/lib.rs']), 'ILM');
  assert.ok(selects('pre-push', ['citadel-protocol/citadel_wire/src/lib.rs']), 'the SDK');
  assert.ok(selects('pre-push', ['citadel-workspace-internal-service/src/run.rs']), 'the agent crate');
  assert.ok(selects('pre-push', ['citadel-workspace-internal-service/Cargo.toml']), 'its version');
});

test('it waits for pre-push (it asks the network), and a UI-only push does not pay for it', () => {
  assert.equal(selects('pre-commit', ['citadel-workspace-internal-service/src/run.rs']), false);
  assert.equal(selects('pre-push', ['citadel-workspaces/src/App.tsx']), false);
});
