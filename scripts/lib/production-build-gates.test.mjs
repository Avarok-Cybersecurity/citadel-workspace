/**
 * The production build's gates, read from the real validate.yml: the build and what judges its
 * dist/ (the bundle budget among them) run at pre-push when the UI or the root lockfile changes,
 * never at pre-commit and never for a docs-only push. #352 went red in CI on a 0.8 KB budget
 * overrun because the Production Docker Build job's Docker step made all of them heavy, and a
 * heavy gate ran in no hook. CI's tier-0 job now runs the build and the budget; whichever job
 * holds them, they are hook gates.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { selectChecks } from './change-tiers.mjs';
import { derivedHookChecks } from './preflight-derived.mjs';
import { CI_ONLY } from './preflight-ci-only.mjs';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
const plan = derivedHookChecks(ROOT);
// A gate left to CI (lib/preflight-ci-only.mjs: Lighthouse drives a browser) is in no hook by design.
const production = plan.checks.filter((c) => (c.buildsDist || c.readsBuild) && !c.tiers.has(CI_ONLY));
const names = (hook, paths) => new Set(selectChecks(plan.checks, hook, paths, []).map((c) => c.name));

test('the production build and the bundle budget are hook gates', () => {
  assert.ok(production.some((c) => c.name === 'run check:bundle'), 'check:bundle is not a hook gate: #352 again');
  assert.ok(production.some((c) => c.buildsDist), 'the build before it is not a hook gate');
  assert.ok(!plan.skipped.some(([name]) => name === 'run check:bundle'), 'check:bundle is listed as skipped');
});

test('the gates that judge dist/ on later steps of the production job read the build too', () => {
  for (const name of ['run check:pwa', 'run check:sourcemaps']) {
    assert.ok(production.some((c) => c.name === name), `${name} judges the dist/ a bare build step wrote, so a tier must build first`);
  }
});

test('only the UI bundle is dist/: a build elsewhere makes no gate a build reader', () => {
  // fast-gates builds client-ts on a bare step before its `npm test`; that test reads no bundle.
  const clientTest = plan.checks.find((c) => c.name === 'test' && c.area === 'citadel-workspace-client-ts');
  assert.ok(clientTest, 'the client package test is a hook gate');
  assert.equal(clientTest.readsBuild, false);
  assert.equal(clientTest.tiers.has('not-pre-commit'), false, 'it still runs at pre-commit');
  assert.deepEqual(plan.checks.filter((c) => (c.buildsDist || c.readsBuild) && c.area !== 'citadel-workspaces').map((c) => c.name), []);
});

test('a UI source change selects every one of them at pre-push and none at pre-commit', () => {
  const src = ['citadel-workspaces/src/App.tsx'];
  assert.deepEqual(production.filter((c) => !names('pre-push', src).has(c.name)).map((c) => c.name), []);
  assert.deepEqual(production.filter((c) => names('pre-commit', src).has(c.name)).map((c) => c.name), []);
});

test('a dependency bump selects them; a push with no UI input pays for no build', () => {
  // A pointer bump arrives with the files it changed inside the agent (lib/changed-paths.mjs): the
  // landing bundle imports typescript-client through the client package, so a change there can move it.
  for (const lock of ['package-lock.json', 'package.json', 'citadel-workspaces/vite.config.ts', 'citadel-internal-service/typescript-client/src/index.ts']) {
    assert.deepEqual(production.filter((c) => !names('pre-push', [lock]).has(c.name)).map((c) => c.name), [], lock);
  }
  // WASM sources reach the bundle only through the committed citadel-workspace-client-ts/pkg, which
  // `wasm matches its source` requires a WASM source change to regenerate: that change is a UI input.
  for (const other of ['docs/TESTING.md', 'citadel-workspace-types/src/lib.rs', 'Cargo.lock', 'citadel-internal-service',
    'citadel-internal-service/citadel-internal-service/src/lib.rs', 'citadel-internal-service/citadel-internal-service-wasm-client/src/lib.rs']) {
    assert.deepEqual(production.filter((c) => names('pre-push', [other]).has(c.name)).map((c) => c.name), [], other);
  }
});
