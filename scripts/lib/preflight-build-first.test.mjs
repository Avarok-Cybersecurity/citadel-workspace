import { test } from 'node:test';
import assert from 'node:assert/strict';
import { afterFailedBuild, buildFirst } from './preflight-build-first.mjs';

const build = { name: 'run build (for run check:bundle)', cmd: 'npm', args: ['run', 'build'], buildsDist: true };
const bundle = { name: 'run check:bundle', cmd: 'npm', readsBuild: true };
const sweep = { name: 'run check:ui-sweep', cmd: 'npm', relevance: { browser: true } };
const lint = { name: 'file length', cmd: 'node', relevance: { browser: false } };
const ALL = [lint, sweep, build, bundle];

test('a planned build runs first and alone, and every reader shares it', () => {
  const { build: first, rest } = buildFirst({ toRun: [lint, sweep, build, bundle], all: ALL, stale: null });
  assert.equal(first, build);
  assert.deepEqual(rest, [lint, sweep, bundle], 'the build is not run a second time');
});

test('a stale dist/ is rebuilt once before a browser gate, with the derived build', () => {
  const { build: first, rest } = buildFirst({ toRun: [lint, sweep], all: ALL, stale: 'dist is 15.3 h older than src/App.tsx' });
  assert.deepEqual(first.args, ['run', 'build']);
  assert.equal(first.buildsDist, true);
  assert.deepEqual(rest, [lint, sweep]);
});

test('a fresh dist/ is not rebuilt for a browser gate alone', () => {
  assert.equal(buildFirst({ toRun: [lint, sweep], all: ALL, stale: null }).build, null);
});

test('nothing that reads dist/ means no build, however stale', () => {
  assert.deepEqual(buildFirst({ toRun: [lint], all: ALL, stale: 'dist/index.html does not exist' }), { build: null, rest: [lint] });
});

test('a stale dist/ with no derived build to refresh it is an error, never a silent old bundle', () => {
  assert.throws(() => buildFirst({ toRun: [sweep], all: [lint, sweep], stale: 'old' }), /names no build/);
});

test('after a failed build only the checks that do not read dist/ run', () => {
  assert.deepEqual(afterFailedBuild([lint, sweep, bundle]), [lint]);
});
