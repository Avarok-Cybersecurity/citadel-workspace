import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JOINS_DIST, buildBeforeItsReaders, buildsDist, withTheBuild } from './dist-output.mjs';

const entry = (name, run, key = `k-${name}`) => ({ name, key, decision: run ? { run: true, why: null } : { run: false } });
const roles = { build: 'build', bundle: 'reader', a11y: 'reader' };
const role = (e) => roles[e.name] ?? null;
const shape = (plan) => plan.map((e) => `${e.name}:${e.decision.run ? 'run' : 'skip'}${e.key === null ? ':unkeyed' : ''}`);

test('the build is the one gate that writes dist', () => {
  assert.equal(buildsDist({ cmd: 'npm', args: ['run', 'build'] }, 'citadel-workspaces'), true);
  assert.equal(buildsDist({ cmd: 'npm', args: ['run', 'build'] }, 'citadel-workspace-client-ts'), false);
  assert.equal(buildsDist({ cmd: 'npm', args: ['run', 'check:bundle'] }, 'citadel-workspaces'), false);
});

test('a gate source that reads the bundle is recognised, and a walker that skips it is not', () => {
  assert.match("const dist = join(root, 'dist');", JOINS_DIST);
  assert.match("const ASSETS = resolve(__dirname, '..', 'dist', 'assets');", JOINS_DIST);
  assert.doesNotMatch("const SKIP = new Set(['node_modules', 'dist', '__tests__']);", JOINS_DIST);
  assert.doesNotMatch("if (['node_modules', 'target', 'dist'].includes(e.name)) continue;", JOINS_DIST);
});

test('a stamped build re-runs when a reader of its dist runs', () => {
  assert.deepEqual(shape(buildBeforeItsReaders([entry('build', false), entry('bundle', true)], role)), ['build:run', 'bundle:run']);
});

test('a stamped build stays skipped when every reader is skipped too', () => {
  assert.deepEqual(shape(buildBeforeItsReaders([entry('lint', true), entry('build', false), entry('bundle', false)], role)),
    ['lint:run', 'build:skip', 'bundle:skip']);
});

test('the build runs before the first reader, wherever the selection put it', () => {
  assert.deepEqual(shape(buildBeforeItsReaders([entry('a11y', true), entry('lint', true), entry('build', true), entry('bundle', true)], role)),
    ['build:run', 'a11y:run', 'lint:run', 'bundle:run']);
});

test('with no build in the run, the plan is left as selected', () => {
  assert.deepEqual(shape(buildBeforeItsReaders([entry('lint', true), entry('a11y', true)], role)), ['lint:run', 'a11y:run']);
});

const build = { name: 'run build', cmd: 'npm', args: ['run', 'build'], cwd: 'citadel-workspaces' };
const bundle = { name: 'run check:bundle', cmd: 'npm', args: ['run', 'check:bundle'], cwd: 'citadel-workspaces', readsDist: true };
const lint = { name: 'lint', cmd: 'node', args: ['scripts/check-lint.mjs'], cwd: '.' };
const cwdOf = (c) => c.cwd;

test('a selected dist reader brings the build with it', () => {
  assert.deepEqual(withTheBuild([lint, bundle], [lint, build, bundle], cwdOf).map((c) => c.name), ['run build', 'lint', 'run check:bundle']);
});

test('a selection with no dist reader, or with the build already in it, is left alone', () => {
  assert.deepEqual(withTheBuild([lint], [lint, build, bundle], cwdOf), [lint]);
  assert.deepEqual(withTheBuild([build, bundle], [lint, build, bundle], cwdOf), [build, bundle]);
});

test('a dist reader with no gate that builds dist is an error, not a stale verdict', () => {
  assert.throws(() => withTheBuild([bundle], [lint, bundle], cwdOf), /no gate builds it/);
});
