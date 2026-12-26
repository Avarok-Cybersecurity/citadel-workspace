// The fast tier's path-aware plan. Owners are derived from the real validate.yml and checkout (no
// fixture): what is under test is that the workflow as it stands selects the right heavy jobs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ALL_GROUPS, GROUPS, namedPaths, planFastTier } from './fast-tier-plan.mjs';
import { derivedOwners } from '../fast-tier-plan.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const owners = derivedOwners();
const groupsFor = (...paths) => planFastTier(paths, owners).groups;
const HEAVY = Object.values(GROUPS).flat();

test('a PR touching the service worker runs Production bundle in Chromium', () => {
  assert.deepEqual(groupsFor('citadel-workspaces/public/push-sw.js'), ['bundle']);
  assert.deepEqual(groupsFor('citadel-workspaces/src/lib/push/seal.ts'), ['bundle']);
  assert.deepEqual(groupsFor('citadel-workspaces/src/registerSW.ts'), ['bundle']);
  assert.deepEqual(groupsFor('citadel-workspaces/src/lib/pwa/update.ts'), ['bundle']);
});

test('a docs-only PR runs no heavy job, and every heavy job may skip', () => {
  const plan = planFastTier(['docs/GATES.md', 'README.md', 'docs/plans/x.md'], owners);
  assert.deepEqual(plan.groups, []);
  assert.deepEqual([...plan.skippable].sort(), [...HEAVY].sort());
});

test('`sw` is a whole word: a switcher or a swipe is not service-worker code', () => {
  assert.deepEqual(groupsFor('citadel-workspaces/src/components/AccountSwitcher.tsx', 'citadel-workspaces/src/hooks/useSwipe.ts'), []);
});

test('the gate script a heavy job runs selects that job (derived, not listed by hand)', () => {
  assert.deepEqual(groupsFor('citadel-workspaces/scripts/check-pwa-push.mjs'), ['bundle']);
  assert.deepEqual(groupsFor('citadel-workspaces/scripts/check-chat-ux.mjs'), ['browser']);
  assert.ok(groupsFor('citadel-workspaces/integration-tests/src/tests/file-transfer.test.ts').includes('stack'));
});

test("the agent's source runs the agents and the integration stack", () => {
  const groups = groupsFor('citadel-internal-service/citadel-internal-service/src/lib.rs');
  assert.ok(groups.includes('agents') && groups.includes('stack'), groups.join());
});

test("the SDK's source runs the agents and the stack, which are compiled from it; the docs engine's, the browser gates", () => {
  const groups = groupsFor('citadel-protocol/citadel_wire/src/lib.rs');
  assert.ok(groups.includes('agents') && groups.includes('stack'), groups.join());
  assert.ok(groupsFor('citadel-docs/crates/cdoc-edit/src/lib.rs').includes('browser'));
});

test('a parent crate runs the agents and the stack', () => {
  const groups = groupsFor('citadel-workspace-server-kernel/src/lib.rs');
  assert.ok(groups.includes('agents') && groups.includes('stack'), groups.join());
});

test('a change to the workflow or to this plan runs every heavy group', () => {
  for (const path of ['.github/workflows/validate.yml', 'scripts/lib/fast-tier-plan.mjs', 'scripts/fast-tier-plan.mjs']) {
    const plan = planFastTier([path, 'README.md'], owners);
    assert.deepEqual(plan.groups, ALL_GROUPS, path);
    assert.deepEqual(plan.skippable, [], path);
  }
});

test('a plan without owners for every group refuses rather than skipping silently', () => {
  assert.throws(() => planFastTier(['README.md'], { agents: new Set() }), /no derived owners for group 'browser'/);
});

test('namedPaths keeps tracked files and deep directories, not top-level working directories', () => {
  const files = new Set(['a/b/c.mjs', 'top.yml']);
  const dirs = new Set(['a', 'a/b']);
  const steps = [{ text: 'run: node b/c.mjs && cat top.yml a/b/ a missing/x.mjs', wd: 'a' }];
  assert.deepEqual([...namedPaths(steps, null, files, dirs)].sort(), ['a/b', 'a/b/c.mjs', 'top.yml']);
});

test("validate.yml gates each group's jobs on that group, and the aggregate skips only what tier allows", () => {
  const text = readFileSync(join(ROOT, '.github/workflows/validate.yml'), 'utf8');
  const block = (id) => {
    const at = text.search(new RegExp(`^  ${id}:\\s*$`, 'm'));
    assert.ok(at >= 0, `no job ${id}`);
    const rest = text.slice(at + 1);
    const end = rest.search(/^  [a-z][a-z0-9-]*:\s*$/m);
    return end < 0 ? rest : rest.slice(0, end);
  };
  for (const [group, ids] of Object.entries(GROUPS)) {
    for (const id of ids) {
      const body = block(id);
      const gated = body.includes(`contains(fromJSON(needs.tier.outputs.groups), '${group}')`);
      const through = ids.some((other) => other !== id && new RegExp(`needs:.*\\b${other}\\b`).test(body));
      assert.ok(gated || through, `${id} is neither gated on '${group}' nor needs a job of that group`);
    }
  }
  assert.doesNotMatch(text, /if: needs\.tier\.outputs\.full == 'true'/, 'a heavy job still keys on `full` alone');
  assert.match(block('all-green'), /SKIPPABLE: \$\{\{ needs\.tier\.outputs\.skippable \}\}/);
});
