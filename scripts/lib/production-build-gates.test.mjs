/**
 * The Production Docker Build job's gates, read from the real validate.yml: the ones whose own
 * step needs no Docker (the bundle budget and what judges the same dist/) run at pre-push when the
 * UI or the root lockfile changes, never at pre-commit and never for a docs-only push. #352 went
 * red in CI on a 0.8 KB budget overrun because the job's Docker step made all of them heavy, and
 * a heavy gate ran in no hook.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { selectChecks } from './change-tiers.mjs';
import { derivedHookChecks } from './preflight-derived.mjs';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
const plan = derivedHookChecks(ROOT);
const production = plan.checks.filter((c) => c.sources.includes('parent:production-build'));
const names = (hook, paths) => new Set(selectChecks(plan.checks, hook, paths, []).map((c) => c.name));

test('the production build job contributes its Docker-free gates, the bundle budget among them', () => {
  assert.ok(production.some((c) => c.name === 'run check:bundle'), 'check:bundle is not a hook gate: #352 again');
  assert.ok(production.some((c) => c.buildsDist), 'the build before it is not a hook gate');
  assert.ok(production.every((c) => c.buildsDist || c.readsBuild), 'a production gate is either the build or judges it');
  assert.ok(!plan.skipped.some(([name]) => name === 'run check:bundle'), 'check:bundle is listed as skipped');
});

test('a UI source change selects every one of them at pre-push and none at pre-commit', () => {
  const src = ['citadel-workspaces/src/App.tsx'];
  assert.deepEqual(production.filter((c) => !names('pre-push', src).has(c.name)).map((c) => c.name), []);
  assert.deepEqual(production.filter((c) => names('pre-commit', src).has(c.name)).map((c) => c.name), []);
});

test('a dependency bump selects them; a push with no UI input pays for no build', () => {
  for (const lock of ['package-lock.json', 'package.json', 'citadel-workspaces/vite.config.ts']) {
    assert.deepEqual(production.filter((c) => !names('pre-push', [lock]).has(c.name)).map((c) => c.name), [], lock);
  }
  for (const other of ['docs/TESTING.md', 'citadel-workspace-types/src/lib.rs', 'Cargo.lock', 'citadel-internal-service']) {
    assert.deepEqual(production.filter((c) => names('pre-push', [other]).has(c.name)).map((c) => c.name), [], other);
  }
});
