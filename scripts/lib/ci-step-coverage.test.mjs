import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { underivedChecks } from './ci-step-coverage.mjs';
import { NOT_DERIVED, PARENT_WORKFLOW } from './preflight-plan.mjs';

const ROOT = join(import.meta.dirname, '..', '..');

test('every CI step that runs a check is derived, or NOT_DERIVED says why', () => {
  const missed = underivedChecks(readFileSync(join(ROOT, PARENT_WORKFLOW), 'utf8'));
  const unexplained = [...missed].filter(([name]) => !NOT_DERIVED.has(name)).map(([name, line]) => `${name}: ${line}`);
  assert.deepEqual(unexplained, [], 'derive these (lib/ci-gates.mjs) or list them in NOT_DERIVED with a reason');
  const stale = [...NOT_DERIVED.keys()].filter((name) => !missed.has(name));
  assert.deepEqual(stale, [], 'NOT_DERIVED names steps that are derived now, or are gone');
});

test('an inline check nothing derives is caught; a build or a derived gate is not', () => {
  const workflow = (run) => `jobs:\n  j:\n    runs-on: x\n    steps:\n      - name: s\n        run: ${run}\n`;
  assert.deepEqual([...underivedChecks(workflow('npx eslint src --max-warnings 0')).keys()], ['s']);
  assert.deepEqual([...underivedChecks(workflow('./node_modules/.bin/tsc --noEmit')).keys()], ['s']);
  assert.deepEqual([...underivedChecks(workflow('npm run build')).keys()], []);
  assert.deepEqual([...underivedChecks(workflow('npm run lint')).keys()], []);
  assert.deepEqual([...underivedChecks(workflow('${{ github.workspace }}/node_modules/.bin/eslint . --max-warnings 0')).keys()], []);
});

test('the checks CI ran inline are hook gates, each in the area it reads', async () => {
  const { derivedHookChecks } = await import('./preflight-derived.mjs');
  const { checks } = derivedHookChecks(ROOT);
  const at = (cmd, dir) => checks.find((c) => `${c.cmd} ${c.args.join(' ')}` === cmd && c.cwd === join(ROOT, dir));
  for (const dir of ['citadel-workspaces', 'citadel-workspace-client-ts', 'citadel-workspaces/integration-tests']) {
    assert.ok(at('npx --no-install eslint . --max-warnings 0', dir), `eslint in ${dir}`);
    assert.ok(at('npx --no-install eslint . --max-warnings 0', dir).tiers.has('ui'), `eslint in ${dir} is a UI gate`);
  }
  for (const dir of ['citadel-workspace-client-ts', 'citadel-workspaces/integration-tests']) assert.ok(at('npm run typecheck', dir), `typecheck in ${dir}`);
  assert.ok(at('npm run check:ux-score', 'citadel-workspaces'));
  assert.ok(at('bash scripts/test-load-dotenv.sh', '.'));
  const emitters = at('node citadel-workspaces/scripts/check-event-listeners-have-emitters.mjs', '.');
  assert.equal(emitters.area, 'citadel-workspaces', 'a package script run from the root reads that package');
  assert.equal(checks.filter((c) => c.name === 'eslint').length, 0, 'the hand-listed UI eslint is gone: CI\'s is derived');
});
